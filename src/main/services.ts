import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { stripAnsi } from '@shared/text'
import { levelMatcher } from '@shared/log-level'
import type { Project, ServiceDef, ServiceState, ServiceStatus } from '@shared/types'
import { killTree, OutputLog } from './output'
import { killPid, portOwner } from './port-owner'
import type { ProjectStore } from './store'

// 서비스 = 늘 켜 두는 프로세스 하나 (개발 서버·감시 스크립트·DB). 셸 탭과 달리 앱이 생명 주기를 맡는다.
// - 파이프로 띄운다(stdout·stderr를 합쳐서). pty로 띄웠더니 Windows ConPTY가 화면 크기가 바뀔 때마다 보이는 화면을
//   통째로 다시 보내 로그에 같은 줄이 쌓였다(MCP service_logs가 실제 출력과 달라진다). 색은 FORCE_COLOR=1로 대부분 그대로 나오고,
//   입력은 stdin으로 넘긴다. 화면(xterm)은 convertEol로 \n을 줄바꿈으로 그린다
// - 포트가 있으면 열릴 때 RUNNING, 없으면 띄우자마자 RUNNING
// - restart: on-crash면 사람이 끄지 않았는데 끝났을 때 1·5·15초 간격으로 세 번까지 다시 띄우고, 그래도 끝나면 CRASHED.
//   60초 넘게 잘 돌면 횟수를 0으로 되돌린다
// - 오류 패턴(smart case: 대문자가 있으면 대소문자를 가린다)이 출력 줄에 나오면 alert. 보면(clearAlert) 지운다. 알림은 alert가 없을 때 처음 걸린 한 번만
//   (경고에서 오류로 올라가면 한 번 더). 판정은 @shared/log-level: 'WARN … error'처럼 경고 표시가 오류 표시보다 앞에 오는 줄은
//   경고라 설정 serviceAlertWarnings가 켜져 있을 때만 alert
// - 순서(after): 켤 때 앞 서비스가 RUNNING이 아니면 그것부터 켜고 WAITING(status starting + waiting)으로 기다렸다가 모두 RUNNING이면 띄운다.
//   앞 서비스가 멈추거나 죽으면 기다리기를 그만둔다. 서로 기다리면(순환) 그 순서는 무시한다
// - 포트: 띄우기 전에 포트가 이미 열려 있으면(막 끈 자기 프로세스가 놓는 중일 수 있어 잠깐 다시 본다) 잡은 프로세스를 찾아 PORT BUSY.
//   사람이 끝내고 켤 수 있다(freePort). 죽어서 다시 띄울 때도 본다 (EADDRINUSE로 세 번 헛돌지 않게)
// - 사람·에이전트가 켜면(start·restart) 지난 실행의 로그를 비운다. 죽어서 저절로 다시 띄울 때는 원인을 볼 수 있게 잇는다
// - 앱을 끄면 모두 끈다

const LOG_LIMIT = 1_000_000
/** 포트가 열려 있으면 이만큼 간격으로 몇 번 더 보고 PORT BUSY로 본다 (막 끈 프로세스가 포트를 놓는 시간) */
const PORT_RECHECK_MS = 400
const PORT_RECHECKS = 4
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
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
  /** 앞 서비스를 기다리는 서비스 → 앞 서비스 id들 */
  private pending = new Map<string, string[]>()
  /** 포트를 보는 중 (끄면 지워서 늦게 온 결과를 버린다) */
  private launching = new Map<string, object>()
  /** 상태·출력이 바뀔 때 (MCP wait_for_service·wait_for_log) */
  private stateListeners = new Set<(s: ServiceState) => void>()
  private dataListeners = new Set<(serviceId: string) => void>()

  constructor(
    private readonly store: ProjectStore,
    private readonly emitState: (state: ServiceState) => void,
    /** 화면으로 보낼 출력 (렌더러 xterm) */
    private readonly emitData: (serviceId: string, data: string) => void,
    /** 오류 패턴에 처음 걸렸거나 CRASHED·PORT BUSY가 됐을 때 (알림) */
    private readonly onTrouble: (serviceId: string, title: string, body: string) => void,
    /** 경고 줄도 alert로 올릴지 (설정) */
    private readonly alertWarnings: () => boolean = () => false,
    /** 켜면서 로그를 비웠다 (렌더러가 화면도 비운다) */
    private readonly emitCleared: (serviceId: string) => void = () => {},
  ) {}

  private defOf(serviceId: string): { def: ServiceDef; project: Project } | null {
    const project = this.store.projectOfService(serviceId)
    const def = project?.services.find((s) => s.id === serviceId)
    return project && def ? { def, project } : null
  }

  private nameOf(serviceId: string): string {
    return this.defOf(serviceId)?.def.name ?? serviceId
  }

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
    const before = this.state(serviceId).status
    const next = { ...this.state(serviceId), ...patch }
    this.states.set(serviceId, next)
    this.emitState(next)
    for (const l of this.stateListeners) l(next)
    if (next.status !== before) this.depChanged(serviceId, next.status)
  }

  /** 앞 서비스의 상태가 바뀌었다: 기다리던 서비스를 띄우거나(모두 RUNNING) 그만둔다(멈춤·죽음) */
  private depChanged(serviceId: string, status: ServiceStatus): void {
    for (const [id, deps] of [...this.pending]) {
      if (!deps.includes(serviceId) || this.pending.get(id) !== deps) continue
      if (status === 'running') this.waitDeps(id, deps)
      else if (status === 'stopped' || status === 'crashed') {
        this.pending.delete(id)
        this.note(id, `${this.nameOf(serviceId)}이(가) ${status === 'crashed' ? '죽어서' : '멈춰서'} 띄우지 않았어요`)
        this.set(id, { status: 'stopped', waiting: undefined })
      }
    }
  }

  private log(serviceId: string): OutputLog {
    let l = this.logs.get(serviceId)
    if (!l) this.logs.set(serviceId, (l = new OutputLog(LOG_LIMIT)))
    return l
  }

  private out(serviceId: string, data: string): void {
    this.log(serviceId).push(data)
    this.emitData(serviceId, data)
    for (const l of this.dataListeners) l(serviceId)
  }

  /** 지난 실행의 로그를 비운다 (MCP cursor는 이어진다) */
  private clearLog(serviceId: string): void {
    const l = this.logs.get(serviceId)
    if (!l?.text) return
    l.clear()
    this.emitCleared(serviceId)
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

  /**
   * 사람·에이전트·앱 시작이 켠다: 다시 띄운 횟수를 새로 세고 지난 실행의 로그를 비운 뒤, 앞 서비스(after)를 먼저 켜고 기다린다.
   * chain은 앞 서비스를 따라 켜는 중인 서비스들 (서로 기다리면 그 순서를 무시한다)
   */
  start(serviceId: string, chain: Set<string> = new Set()): void {
    if (this.runs.has(serviceId) || this.pending.has(serviceId) || this.launching.has(serviceId)) return
    const found = this.defOf(serviceId)
    if (!found) return
    const t = this.restartTimers.get(serviceId)
    if (t) {
      clearTimeout(t)
      this.restartTimers.delete(serviceId)
    }
    this.clearLog(serviceId)
    this.set(serviceId, { restarts: 0, alert: undefined, exitCode: undefined, portBusy: undefined, waiting: undefined })
    chain.add(serviceId)
    const known = new Set(found.project.services.map((s) => s.id))
    const deps = (found.def.after ?? []).filter((id) => {
      if (!known.has(id) || id === serviceId) return false
      if (!chain.has(id)) return true
      this.note(serviceId, `${this.nameOf(id)}와(과) 서로 기다려서 그 순서는 건너뛰어요`)
      return false
    })
    for (const id of deps) if (this.state(id).status !== 'running') this.start(id, chain)
    this.waitDeps(serviceId, deps)
  }

  /** 앞 서비스가 모두 RUNNING이면 띄우고, 아니면 기다린다 (WAITING) */
  private waitDeps(serviceId: string, deps: string[]): void {
    const waiting = deps.filter((id) => this.state(id).status !== 'running')
    if (!waiting.length) {
      this.pending.delete(serviceId)
      return this.launch(serviceId)
    }
    if (!this.pending.has(serviceId)) this.note(serviceId, `waiting for ${waiting.map((id) => this.nameOf(id)).join(', ')}`)
    this.pending.set(serviceId, deps)
    this.set(serviceId, { status: 'starting', waiting, pid: undefined, since: undefined })
  }

  /** 포트가 비어 있는지 보고 띄운다. 다른 프로세스가 쓰고 있으면 PORT BUSY (그 프로세스를 찾아 알린다) */
  private launch(serviceId: string): void {
    const found = this.defOf(serviceId)
    if (!found) return
    const port = found.def.port
    if (!port) return this.spawn(serviceId)
    const token = {}
    this.launching.set(serviceId, token)
    this.set(serviceId, { status: 'starting', waiting: undefined, pid: undefined, since: undefined })
    void (async () => {
      let open = await portOpen(port)
      for (let i = 0; open && i < PORT_RECHECKS; i++) {
        await sleep(PORT_RECHECK_MS)
        open = await portOpen(port)
      }
      if (this.launching.get(serviceId) !== token) return
      if (!open) {
        this.launching.delete(serviceId)
        return this.spawn(serviceId)
      }
      const owner = await portOwner(port).catch(() => null)
      if (this.launching.get(serviceId) !== token) return
      this.launching.delete(serviceId)
      const who = owner ? `${owner.name ?? '프로세스'} (PID ${owner.pid})` : '다른 프로세스'
      this.note(serviceId, `${port} 포트를 ${who}가 쓰고 있어서 띄우지 않았어요`)
      this.set(serviceId, { status: 'stopped', pid: undefined, since: undefined, portBusy: { port, pid: owner?.pid ?? null, name: owner?.name ?? null } })
      this.onTrouble(serviceId, `PORT BUSY · ${found.def.name}`, `${port} 포트를 ${who}가 쓰고 있어요`)
    })()
  }

  /** PORT BUSY: 포트를 쓰는 프로세스를 끝내고 켠다 */
  freePort(serviceId: string): void {
    const busy = this.state(serviceId).portBusy
    if (!busy) return
    if (busy.pid) killPid(busy.pid)
    this.set(serviceId, { portBusy: undefined })
    this.start(serviceId)
    this.note(serviceId, `${busy.name ?? '프로세스'} (PID ${busy.pid ?? '?'})를 끝냈어요`)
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
    this.set(serviceId, { status: def.port ? 'starting' : 'running', pid: proc.pid, since: def.port ? undefined : Date.now(), exitCode: undefined, waiting: undefined, portBusy: undefined })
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
          // 포트를 다른 프로세스가 잡아 죽었으면(EADDRINUSE) 헛돌지 않게 포트부터 본다
          if (this.state(serviceId).status === 'restarting') this.launch(serviceId)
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
    if (t) clearTimeout(t)
    // 아직 띄우지 않은 것(다시 띄우기를 기다리는 중·앞 서비스를 기다리는 중·포트를 보는 중)은 그 자리에서 멈춘다
    const waits = [this.restartTimers.delete(serviceId), this.pending.delete(serviceId), this.launching.delete(serviceId)]
    if (waits.some(Boolean)) {
      this.note(serviceId, 'stopped')
      this.set(serviceId, { status: 'stopped', pid: undefined, since: undefined, waiting: undefined })
    }
    if (this.state(serviceId).portBusy) this.set(serviceId, { portBusy: undefined })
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
    if (!run) {
      this.stop(serviceId)
      return this.start(serviceId)
    }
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

  /** 켜지는 중(앞 서비스 기다림·포트 보기·다시 띄우기 기다림 포함)인지 */
  private coming(serviceId: string): boolean {
    return this.runs.has(serviceId) || this.pending.has(serviceId) || this.launching.has(serviceId) || this.restartTimers.has(serviceId)
  }

  /**
   * 상태가 target이 될 때까지 기다린다 (MCP wait_for_service). running을 기다리는데 CRASHED·PORT BUSY가 되거나
   * 꺼진 채 아무도 켜지 않으면 바로 돌려준다 (reached=false)
   */
  waitStatus(serviceId: string, target: ServiceStatus, timeoutMs: number): Promise<{ reached: boolean; state: ServiceState; waitedMs: number; reason?: string }> {
    const started = Date.now()
    const verdict = (s: ServiceState): { done: boolean; reached: boolean; reason?: string } => {
      if (s.status === target) return { done: true, reached: true }
      if (target === 'running') {
        if (s.portBusy) return { done: true, reached: false, reason: 'PORT BUSY' }
        if (s.status === 'crashed') return { done: true, reached: false, reason: 'CRASHED' }
        if (s.status === 'stopped' && !this.coming(serviceId)) return { done: true, reached: false, reason: '꺼져 있어요 (start_service로 켜세요)' }
      }
      return { done: false, reached: false }
    }
    return new Promise((resolve) => {
      const finish = (reached: boolean, reason?: string): void => {
        clearTimeout(timer)
        this.stateListeners.delete(listen)
        resolve({ reached, state: this.state(serviceId), waitedMs: Date.now() - started, ...(reason ? { reason } : {}) })
      }
      const listen = (s: ServiceState): void => {
        if (s.id !== serviceId) return
        const v = verdict(s)
        if (v.done) finish(v.reached, v.reason)
      }
      const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs)
      this.stateListeners.add(listen)
      listen(this.state(serviceId))
    })
  }

  /**
   * 로그에 pattern(대소문자 무시 정규식)이 든 줄이 나올 때까지 기다린다 (MCP wait_for_log). since가 없으면 지금 남은 로그부터
   * (켤 때 비우므로 이번 실행의 로그). CRASHED·꺼짐이면 바로 돌려준다
   */
  waitLog(serviceId: string, pattern: RegExp, since: number | undefined, timeoutMs: number): Promise<{ matched: boolean; line?: string; cursor: number; status: ServiceStatus; waitedMs: number; reason?: string }> {
    const started = Date.now()
    return new Promise((resolve) => {
      let debounce: ReturnType<typeof setTimeout> | null = null
      const finish = (matched: boolean, line?: string, reason?: string): void => {
        clearTimeout(timer)
        if (debounce) clearTimeout(debounce)
        this.dataListeners.delete(onData)
        this.stateListeners.delete(onState)
        resolve({ matched, ...(line !== undefined ? { line } : {}), cursor: this.log(serviceId).total, status: this.state(serviceId).status, waitedMs: Date.now() - started, ...(reason ? { reason } : {}) })
      }
      const check = (): boolean => {
        const line = this.log(serviceId)
          .read(Number.MAX_SAFE_INTEGER, since)
          .lines.find((l) => pattern.test(l))
        if (line === undefined) return false
        finish(true, line.slice(0, 2000))
        return true
      }
      // 출력이 몰려 올 때 매번 훑지 않게 잠깐 모아서
      const onData = (id: string): void => {
        if (id !== serviceId || debounce) return
        debounce = setTimeout(() => {
          debounce = null
          check()
        }, 100)
      }
      const onState = (s: ServiceState): void => {
        if (s.id !== serviceId) return
        if (s.status === 'crashed' || (s.status === 'stopped' && !this.coming(serviceId))) {
          if (!check()) finish(false, undefined, s.portBusy ? 'PORT BUSY' : s.status === 'crashed' ? 'CRASHED' : '꺼졌어요')
        }
      }
      const timer = setTimeout(() => {
        if (!check()) finish(false, undefined, 'timeout')
      }, timeoutMs)
      if (check()) return
      this.dataListeners.add(onData)
      this.stateListeners.add(onState)
      onState(this.state(serviceId))
    })
  }

  /** 알림 칸 Dismiss: 오류 줄·PORT BUSY를 지운다 */
  clearAlert(serviceId: string): void {
    const st = this.state(serviceId)
    if (st.alert || st.portBusy) this.set(serviceId, { alert: undefined, portBusy: undefined })
  }

  /** 서비스를 지웠다: 끄고 기록을 버린다 */
  forget(serviceId: string): void {
    this.stop(serviceId)
    this.pending.delete(serviceId)
    this.launching.delete(serviceId)
    this.runs.delete(serviceId)
    this.states.delete(serviceId)
    this.logs.delete(serviceId)
  }

  stopAll(): void {
    for (const id of [...this.restartTimers.keys()]) clearTimeout(this.restartTimers.get(id))
    this.restartTimers.clear()
    this.pending.clear()
    this.launching.clear()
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
