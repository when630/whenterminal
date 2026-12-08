import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { stripAnsi } from '@shared/text'
import { levelMatcher } from '@shared/log-level'
import type { ServiceDef, ServiceState } from '@shared/types'
import { killTree, OutputLog } from './output'
import type { ProjectStore } from './store'

// 서비스 = 늘 켜 두는 프로세스 하나 (개발 서버·감시 스크립트·DB). 셸 탭과 달리 앱이 생명 주기를 맡는다.
// - 파이프로 띄운다(stdout·stderr를 합쳐서). pty로 띄웠더니 Windows ConPTY가 화면 크기가 바뀔 때마다 보이는 화면을
//   통째로 다시 보내 로그에 같은 줄이 쌓였다(MCP service_logs가 실제 출력과 달라진다). 색은 FORCE_COLOR=1로 대부분 그대로 나오고,
//   입력은 stdin으로 넘긴다. 화면(xterm)은 convertEol로 \n을 줄바꿈으로 그린다
// - 포트가 있으면 열릴 때 RUNNING, 없으면 띄우자마자 RUNNING
// - restart: on-crash면 사람이 끄지 않았는데 끝났을 때 1·5·15초 간격으로 세 번까지 다시 띄우고, 그래도 끝나면 CRASHED.
//   60초 넘게 잘 돌면 횟수를 0으로 되돌린다
// - 오류 패턴(대소문자 무시)이 출력 줄에 나오면 alert. 보면(clearAlert) 지운다. 알림은 alert가 없을 때 처음 걸린 한 번만
//   (경고에서 오류로 올라가면 한 번 더). 판정은 @shared/log-level: 'WARN … error'처럼 경고 표시가 오류 표시보다 앞에 오는 줄은
//   경고라 설정 serviceAlertWarnings가 켜져 있을 때만 alert
// - 앱을 끄면 모두 끈다

const LOG_LIMIT = 1_000_000
const BACKOFF_MS = [1_000, 5_000, 15_000]
const STABLE_MS = 60_000
const PORT_POLL_MS = 1_000

interface Run {
  proc: ChildProcess
  /** 사람이(또는 앱 종료가) 끈 것: 다시 띄우지 않는다 */
  stopping: boolean
  portTimer?: ReturnType<typeof setInterval>
  stableTimer?: ReturnType<typeof setTimeout>
  /** 아직 줄바꿈이 오지 않은 출력 (오류 패턴은 줄 단위로 본다) */
  partial: string
}

export class ServiceManager {
  private runs = new Map<string, Run>()
  private states = new Map<string, ServiceState>()
  private logs = new Map<string, OutputLog>()
  private restartTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly store: ProjectStore,
    private readonly emitState: (state: ServiceState) => void,
    /** 화면으로 보낼 출력 (렌더러 xterm) */
    private readonly emitData: (serviceId: string, data: string) => void,
    /** 오류 패턴에 처음 걸렸거나 CRASHED가 됐을 때 (알림) */
    private readonly onTrouble: (serviceId: string, title: string, body: string) => void,
    /** 경고 줄도 alert로 올릴지 (설정) */
    private readonly alertWarnings: () => boolean = () => false,
  ) {}

  /** 앱을 켤 때: autostart인 서비스를 띄운다 */
  autostart(): void {
    for (const p of this.store.get().projects) for (const s of p.services) if (s.autostart) this.start(s.id)
  }

  list(): ServiceState[] {
    const out: ServiceState[] = []
    for (const p of this.store.get().projects) for (const s of p.services) out.push(this.state(s.id, p.id))
    return out
  }

  state(serviceId: string, projectId = this.store.projectOfService(serviceId)?.id ?? ''): ServiceState {
    return this.states.get(serviceId) ?? { id: serviceId, projectId, status: 'stopped', restarts: 0 }
  }

  private set(serviceId: string, patch: Partial<ServiceState>): void {
    const next = { ...this.state(serviceId), ...patch }
    this.states.set(serviceId, next)
    this.emitState(next)
  }

  private log(serviceId: string): OutputLog {
    let l = this.logs.get(serviceId)
    if (!l) this.logs.set(serviceId, (l = new OutputLog(LOG_LIMIT)))
    return l
  }

  private out(serviceId: string, data: string): void {
    this.log(serviceId).push(data)
    this.emitData(serviceId, data)
  }

  /** 앱이 끼워 넣는 안내 줄 (흐리게) */
  private note(serviceId: string, text: string): void {
    this.out(serviceId, `\r\n\x1b[2m── ${text}\x1b[0m\r\n`)
  }

  buffer(serviceId: string): string {
    return this.logs.get(serviceId)?.text ?? ''
  }

  /** 끝 n줄 (MCP service_logs). grep이 있으면 그 글이 든 줄만 (대소문자 무시) */
  read(serviceId: string, lines: number, since?: number, grep?: string): ReturnType<OutputLog['read']> {
    const l = this.log(serviceId)
    if (!grep) return l.read(lines, since)
    const all = l.read(Number.MAX_SAFE_INTEGER, since)
    const q = grep.toLowerCase()
    const hit = all.lines.filter((x) => x.toLowerCase().includes(q))
    return { lines: hit.slice(-lines), cursor: all.cursor, truncated: all.truncated || hit.length > lines }
  }

  start(serviceId: string): void {
    if (this.runs.has(serviceId)) return
    const t = this.restartTimers.get(serviceId)
    if (t) {
      clearTimeout(t)
      this.restartTimers.delete(serviceId)
    }
    // 사람이 켠 것은 다시 띄운 횟수를 새로 센다
    this.set(serviceId, { restarts: 0, alert: undefined, exitCode: undefined })
    this.spawn(serviceId)
  }

  private spawn(serviceId: string): void {
    const project = this.store.projectOfService(serviceId)
    const def = project?.services.find((s) => s.id === serviceId)
    if (!project || !def) return
    const cwd = def.cwd ? (isAbsolute(def.cwd) ? def.cwd : join(project.path, def.cwd)) : project.path
    if (!existsSync(cwd)) {
      this.note(serviceId, `폴더가 없어요: ${cwd}`)
      this.set(serviceId, { status: 'crashed', pid: undefined })
      return
    }
    const env = { ...process.env, ...(def.env ?? {}), TERM_PROGRAM: 'WHENTERMINAL', COLORTERM: 'truecolor', FORCE_COLOR: '1', PYTHONUNBUFFERED: '1' } as Record<string, string>
    let proc: ChildProcess
    try {
      proc =
        process.platform === 'win32'
          ? // /s /c "…": cmd가 바깥 따옴표만 벗기고 나머지를 그대로 돌린다 (npm 같은 .cmd도 된다)
            spawn('cmd.exe', ['/d', '/s', '/c', `"${def.cmd}"`], { cwd, env, windowsHide: true, windowsVerbatimArguments: true })
          : // 프로세스 묶음째 끝낼 수 있게 새 묶음으로 (stop의 kill(-pid))
            spawn(process.env.SHELL || '/bin/zsh', ['-l', '-c', def.cmd], { cwd, env, detached: true })
    } catch (err) {
      this.note(serviceId, `띄우지 못했어요: ${err instanceof Error ? err.message : String(err)}`)
      this.set(serviceId, { status: 'crashed', pid: undefined })
      return
    }
    const run: Run = { proc, stopping: false, partial: '' }
    this.runs.set(serviceId, run)
    this.note(serviceId, `${def.cmd}  (${cwd})`)
    this.set(serviceId, { status: def.port ? 'starting' : 'running', pid: proc.pid, since: def.port ? undefined : Date.now(), exitCode: undefined })
    if (def.port) this.watchPort(serviceId, run, def.port)
    else this.armStable(serviceId, run)

    const onData = (chunk: Buffer): void => {
      if (this.runs.get(serviceId) !== run) return
      const d = chunk.toString('utf8')
      this.out(serviceId, d)
      this.scan(serviceId, run, def, d)
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
    let ended = false
    const end = (code: number): void => {
      if (ended) return
      ended = true
      this.exited(serviceId, run, def, code)
    }
    proc.on('error', (err) => {
      this.note(serviceId, `띄우지 못했어요: ${err.message}`)
      end(-1)
    })
    proc.on('close', (code, signal) => end(code ?? (signal ? 128 : -1)))
  }

  private watchPort(serviceId: string, run: Run, port: number): void {
    run.portTimer = setInterval(() => {
      void portOpen(port).then((open) => {
        if (!open || this.runs.get(serviceId) !== run || this.state(serviceId).status === 'running') return
        clearInterval(run.portTimer)
        this.set(serviceId, { status: 'running', since: Date.now() })
        this.armStable(serviceId, run)
      })
    }, PORT_POLL_MS)
  }

  private armStable(serviceId: string, run: Run): void {
    run.stableTimer = setTimeout(() => {
      if (this.runs.get(serviceId) === run && this.state(serviceId).restarts > 0) this.set(serviceId, { restarts: 0 })
    }, STABLE_MS)
  }

  private scan(serviceId: string, run: Run, def: ServiceDef, d: string): void {
    if (!def.errorPattern) return
    const text = run.partial + d
    const lines = text.split(/\r?\n/)
    run.partial = (lines.pop() ?? '').slice(-2000)
    const levelOf = levelMatcher(def.errorPattern)
    const warnings = this.alertWarnings()
    for (const raw of lines) {
      const line = stripAnsi(raw).replace(/\r/g, '').trim()
      const level = line ? levelOf(line) : null
      if (!level || (level === 'warn' && !warnings)) continue
      const prev = this.state(serviceId).alert
      // 오류가 떠 있으면 경고로 덮지 않는다
      if (prev?.level !== 'warn' && prev && level === 'warn') continue
      this.set(serviceId, { alert: { line: line.slice(0, 500), at: Date.now(), level } })
      // 알림은 처음 한 번, 그리고 경고에서 오류로 올라갈 때 한 번 더
      if (!prev || (prev.level === 'warn' && level === 'error')) this.onTrouble(serviceId, `${level === 'error' ? 'SERVICE ERROR' : 'SERVICE WARNING'} · ${def.name}`, line.slice(0, 200))
    }
  }

  private exited(serviceId: string, run: Run, def: ServiceDef, code: number): void {
    if (run.portTimer) clearInterval(run.portTimer)
    if (run.stableTimer) clearTimeout(run.stableTimer)
    if (this.runs.get(serviceId) !== run) return
    this.runs.delete(serviceId)
    if (run.stopping) {
      this.note(serviceId, 'stopped')
      this.set(serviceId, { status: 'stopped', pid: undefined, since: undefined, exitCode: code })
      return
    }
    const restarts = this.state(serviceId).restarts
    if (def.restart === 'on-crash' && restarts < BACKOFF_MS.length) {
      const wait = BACKOFF_MS[restarts]
      this.note(serviceId, `exited with code ${code} · restarting in ${wait / 1000}s (${restarts + 1}/${BACKOFF_MS.length})`)
      this.set(serviceId, { status: 'restarting', pid: undefined, since: undefined, exitCode: code, restarts: restarts + 1 })
      this.restartTimers.set(
        serviceId,
        setTimeout(() => {
          this.restartTimers.delete(serviceId)
          if (this.state(serviceId).status === 'restarting') this.spawn(serviceId)
        }, wait),
      )
      return
    }
    // 다시 띄우지 않는 서비스가 0으로 끝났으면 할 일을 마친 것
    const crashed = def.restart === 'on-crash' || code !== 0
    this.note(serviceId, crashed ? `exited with code ${code} · CRASHED` : `exited with code ${code}`)
    this.set(serviceId, { status: crashed ? 'crashed' : 'stopped', pid: undefined, since: undefined, exitCode: code })
    if (crashed) this.onTrouble(serviceId, `SERVICE CRASHED · ${def.name}`, def.restart === 'on-crash' ? `세 번 다시 띄웠는데 모두 끝났어요 (코드 ${code})` : `코드 ${code}로 끝났어요`)
  }

  stop(serviceId: string): void {
    const t = this.restartTimers.get(serviceId)
    if (t) {
      clearTimeout(t)
      this.restartTimers.delete(serviceId)
      this.note(serviceId, 'stopped')
      this.set(serviceId, { status: 'stopped', pid: undefined, since: undefined })
    }
    const run = this.runs.get(serviceId)
    if (!run) return
    run.stopping = true
    const pid = run.proc.pid
    if (pid === undefined) return
    if (process.platform === 'win32') killTree(pid)
    else {
      try {
        process.kill(-pid, 'SIGTERM')
      } catch {
        run.proc.kill('SIGTERM')
      }
    }
  }

  /** 끄고 끝나면 다시 띄운다 */
  restart(serviceId: string): void {
    const run = this.runs.get(serviceId)
    if (!run) return this.start(serviceId)
    // exited()가 상태를 정리한 다음에
    run.proc.once('close', () => setTimeout(() => this.start(serviceId), 0))
    this.stop(serviceId)
  }

  /** 화면에서 친 글자를 stdin으로 (Enter는 줄바꿈으로) */
  input(serviceId: string, data: string): void {
    const stdin = this.runs.get(serviceId)?.proc.stdin
    if (!stdin || stdin.destroyed) return
    stdin.write(data.replace(/\r/g, process.platform === 'win32' ? '\r\n' : '\n'))
  }

  clearAlert(serviceId: string): void {
    if (this.state(serviceId).alert) this.set(serviceId, { alert: undefined })
  }

  /** 서비스를 지웠다: 끄고 기록을 버린다 */
  forget(serviceId: string): void {
    this.stop(serviceId)
    this.runs.delete(serviceId)
    this.states.delete(serviceId)
    this.logs.delete(serviceId)
  }

  stopAll(): void {
    for (const id of [...this.restartTimers.keys()]) clearTimeout(this.restartTimers.get(id))
    this.restartTimers.clear()
    for (const id of [...this.runs.keys()]) this.stop(id)
  }
}

/** 그 포트에 붙을 수 있는지 (IPv4·IPv6 localhost 둘 다: vite는 ::1에만 열기도 한다) */
function portOpen(port: number): Promise<boolean> {
  const tryHost = (host: string): Promise<boolean> =>
    new Promise((resolve) => {
      const sock = connect({ host, port })
      const done = (ok: boolean): void => {
        sock.destroy()
        resolve(ok)
      }
      sock.setTimeout(500, () => done(false))
      sock.once('connect', () => done(true))
      sock.once('error', () => done(false))
    })
  return tryHost('127.0.0.1').then((ok) => ok || tryHost('::1'))
}
