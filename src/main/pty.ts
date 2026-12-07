import { spawn as spawnPty, type IPty } from 'node-pty'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PtyInfo, ShellOption, TerminalShell } from '@shared/types'
import { killTree, OutputLog } from './output'
import { withShellIntegration } from './shell-integration'

// 셸 탭 하나 = node-pty 셸 하나 (tabId로 구분). 진짜 셸이라 색·커서·대화형 입력(로그인·비밀번호·vim)이 그대로 된다.
// 셸은 탭을 닫거나 프로젝트를 빼거나 앱을 끝낼 때까지 산다. 숨기거나 다른 탭·프로젝트로 옮겨도 그대로 돈다

const isWin = process.platform === 'win32'

// 셸 찾기 결과 (실행 파일 경로·WSL 배포판 유무). 처음 한 번만 찾는다
const lookups = new Map<string, string | null>()
type Probe = [file: string, args: string[], parse: (out: string) => string | null]

const firstLine = (out: string): string | null => out.split(/\r?\n/).find(Boolean)?.trim() ?? null
const pathProbe = (exe: string): Probe => [isWin ? 'where' : 'which', [exe], firstLine]
// 배포판은 HKCU\…\Lxss 아래 하위 키로 있다 (wsl.exe -l은 서비스를 깨우느라 느릴 수 있고, 배포판이 없으면 설치 안내를 띄운다)
const WSL_PROBE: Probe = ['reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss'], (out) => (/\\Lxss\\\{/i.test(out) ? 'wsl.exe' : null)]

function lookupSync(key: string, [file, args, parse]: Probe): string | null {
  if (!lookups.has(key)) {
    try {
      lookups.set(key, parse(execFileSync(file, args, { encoding: 'utf8', timeout: 3000, windowsHide: true })))
    } catch {
      lookups.set(key, null)
    }
  }
  return lookups.get(key)!
}

function lookup(key: string, [file, args, parse]: Probe): Promise<void> {
  if (lookups.has(key)) return Promise.resolve()
  return new Promise((resolve) =>
    execFile(file, args, { encoding: 'utf8', timeout: 3000, windowsHide: true }, (err, out) => {
      lookups.set(key, err ? null : parse(out))
      resolve()
    }),
  )
}

const onPath = (exe: string): string | null => lookupSync(exe, pathProbe(exe))
const hasWslDistro = (): boolean => isWin && !!lookupSync('wsl', WSL_PROBE)

function gitBash(): string | null {
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) {
    const p = base && join(base, 'Git', 'bin', 'bash.exe')
    if (p && existsSync(p)) return p
  }
  return null
}

interface ShellSpec {
  id: TerminalShell
  file: string
  args: string[]
  label: string
}

/** 고른 셸의 실행 파일. 없으면 null */
function find(choice: TerminalShell): ShellSpec | null {
  if (isWin) {
    switch (choice) {
      case 'pwsh': {
        const pwsh = onPath('pwsh.exe')
        return pwsh ? { id: 'pwsh', file: pwsh, args: ['-NoLogo'], label: 'pwsh' } : null
      }
      case 'powershell':
        return { id: 'powershell', file: 'powershell.exe', args: ['-NoLogo'], label: 'PowerShell' }
      case 'gitbash': {
        const bash = gitBash()
        return bash ? { id: 'gitbash', file: bash, args: ['--login', '-i'], label: 'Git Bash' } : null
      }
      case 'cmd':
        return { id: 'cmd', file: 'cmd.exe', args: [], label: 'cmd' }
      case 'wsl':
        // 인자 없이 띄우면 지금 폴더(/mnt/c/…)에서 시작한다
        return hasWslDistro() ? { id: 'wsl', file: 'wsl.exe', args: [], label: 'WSL' } : null
      default:
        return null
    }
  }
  if (choice === 'zsh' || choice === 'bash' || choice === 'fish') {
    const file = onPath(choice)
    return file ? { id: choice, file, args: ['-l'], label: choice } : null
  }
  return null
}

function loginShell(): ShellSpec {
  if (isWin) return find('pwsh') ?? find('powershell')!
  const sh = process.env.SHELL || '/bin/zsh'
  const name = sh.split('/').pop() ?? sh
  const id: TerminalShell = name === 'bash' || name === 'zsh' || name === 'fish' ? name : 'auto'
  return { id, file: sh, args: ['-l'], label: name }
}

/** 설정의 셸 → 실행 파일·인자·표시 이름. 고른 셸이 없으면 기본 셸로 */
export function resolveShell(choice: TerminalShell): ShellSpec {
  return (choice !== 'auto' && find(choice)) || loginShell()
}

const CANDIDATES: TerminalShell[] = isWin ? ['pwsh', 'powershell', 'gitbash', 'cmd', 'wsl'] : ['zsh', 'bash', 'fish']
const LABELS: Record<TerminalShell, string> = { auto: 'Auto', pwsh: 'pwsh', powershell: 'PowerShell', gitbash: 'Git Bash', cmd: 'cmd', wsl: 'WSL', zsh: 'zsh', bash: 'bash', fish: 'fish' }

/** 이 컴퓨터에 있는 셸. 찾기는 메인 스레드를 막지 않게 한꺼번에 돌려 둔다 */
export async function availableShells(): Promise<ShellOption[]> {
  await Promise.all(isWin ? [lookup('pwsh.exe', pathProbe('pwsh.exe')), lookup('wsl', WSL_PROBE)] : ['zsh', 'bash', 'fish'].map((exe) => lookup(exe, pathProbe(exe))))
  const auto = loginShell()
  const found = CANDIDATES.map(find).filter((s): s is ShellSpec => !!s)
  return [
    { id: 'auto', kind: auto.id, label: LABELS.auto, note: isWin ? `pwsh가 있으면 pwsh, 없으면 Windows PowerShell (지금은 ${auto.label})` : `로그인 셸 ($SHELL: ${auto.file})` },
    ...found.map((s) => ({ id: s.id, kind: s.id, label: LABELS[s.id], note: s.file })),
  ]
}

/** 다시 붙였을 때 보여 줄 출력 (렌더러를 새로 고친 경우). MCP read_tab도 여기서 읽는다 */
const SCROLLBACK = 200_000

interface Term {
  pty: IPty
  info: PtyInfo
  log: OutputLog
  /** 셸 통합 표시(OSC 133)를 받은 적이 있다 */
  integrated: boolean
  /** 받은 표시와 그 끝 위치(log.total 기준). 최근 400개 */
  marks: ShellMark[]
  /** 끝나지 않은 표시가 걸친 출력 조각 */
  scan: string
  /** 앱이 끝낸 셸 (셸을 바꿀 때 등): 남은 출력·종료를 렌더러에 보내지 않는다 */
  closed?: boolean
}

/** 셸 통합 표시 하나 (A 프롬프트 시작 · B 입력 시작 · C 명령 시작 · D 명령 끝 + 종료 코드) */
export interface ShellMark {
  kind: 'A' | 'B' | 'C' | 'D'
  code?: number
  /** 표시가 끝난 위치 (log.total 기준) */
  pos: number
}

const MARK_RE = /\x1b\]133;([^\x07\x1b]*)(?:\x07|\x1b\\)/g

/** xterm이 스스로 보내는 답 (PSReadLine 등이 커서 위치를 묻는다). 이것만으로 된 입력은 사람이 친 것이 아니다 */
// eslint-disable-next-line no-control-regex
const AUTO_REPLY = /^(?:\x1b\[[0-9;?>]*[cRnIOt]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))+$/

export class PtyManager {
  private terms = new Map<string, Term>()
  /** 사람이 마지막으로 친 시각 (MCP가 사람이 쓰는 탭에 끼어들지 않게) */
  private human = new Map<string, number>()
  /** 출력이 올 때마다 부를 곳 (MCP run_command가 끝남을 기다린다) */
  private watchers = new Map<string, Set<() => void>>()

  constructor(
    private readonly onData: (tabId: string, data: string) => void,
    private readonly onExit: (tabId: string, code: number) => void,
    /** 셸 통합을 붙일지와 스크립트를 둘 폴더 (설정 shellIntegration, userData/shell-integration) */
    private readonly integration: () => { enabled: boolean; dir: string } = () => ({ enabled: false, dir: '' }),
  ) {}

  /** 살아 있으면 그대로, 없으면 새로 띄운다. 지금까지의 출력을 함께 돌려준다. 떠 있는 셸이 고른 셸과 다르면 끝내고 새로 */
  open(tabId: string, cwd: string, cols: number, rows: number, shell: TerminalShell): PtyInfo & { buffer: string } {
    const sh = resolveShell(shell)
    const live = this.terms.get(tabId)
    if (live && live.info.kind !== 'ssh' && (shell === 'auto' || live.info.kind === sh.id)) {
      this.resize(tabId, cols, rows)
      return { ...live.info, buffer: live.log.text }
    }
    if (live) this.close(tabId)
    const env = { ...process.env, TERM_PROGRAM: 'WHENTERMINAL', COLORTERM: 'truecolor' } as Record<string, string>
    const { enabled, dir } = this.integration()
    const spec = withShellIntegration({ id: sh.id, file: sh.file, args: sh.args, env }, enabled, dir)
    return this.spawn(tabId, spec.file, spec.args, cwd, cols, rows, { shell: sh.label, kind: sh.id }, spec.env)
  }

  /** SSH 탭: 시스템 ssh를 띄운다. 떠 있으면 그대로 */
  openSsh(tabId: string, alias: string, file: string, args: string[], cols: number, rows: number): PtyInfo & { buffer: string } {
    const live = this.terms.get(tabId)
    if (live) {
      this.resize(tabId, cols, rows)
      return { ...live.info, buffer: live.log.text }
    }
    return this.spawn(tabId, file, args, homedir(), cols, rows, { shell: `ssh ${alias}`, kind: 'ssh' })
  }

  private spawn(tabId: string, file: string, args: string[], cwd: string, cols: number, rows: number, info: Pick<PtyInfo, 'shell' | 'kind'>, envIn?: Record<string, string>): PtyInfo & { buffer: string } {
    // 사용자의 평소 셸이라 환경 변수는 그대로 넘긴다
    const env = envIn ?? ({ ...process.env, TERM_PROGRAM: 'WHENTERMINAL', COLORTERM: 'truecolor' } as Record<string, string>)
    const p = spawnPty(file, args, { name: 'xterm-256color', cols: Math.max(cols, 20), rows: Math.max(rows, 4), cwd: existsSync(cwd) ? cwd : process.cwd(), env, useConpty: true })
    const term: Term = { pty: p, info: { ...info, cwd, pid: p.pid }, log: new OutputLog(SCROLLBACK), integrated: false, marks: [], scan: '' }
    this.terms.set(tabId, term)
    p.onData((d) => {
      if (term.closed) return
      term.log.push(d)
      this.scanMarks(term, d)
      this.onData(tabId, d)
      this.watchers.get(tabId)?.forEach((fn) => fn())
    })
    p.onExit(({ exitCode }) => {
      if (this.terms.get(tabId) === term) this.terms.delete(tabId)
      if (!term.closed) this.onExit(tabId, exitCode)
      this.watchers.get(tabId)?.forEach((fn) => fn())
    })
    return { ...term.info, buffer: '' }
  }

  /** 출력에서 셸 통합 표시를 찾아 위치와 함께 적는다. 표시가 출력 조각 경계에 걸치면 다음 조각과 이어 본다 */
  private scanMarks(term: Term, d: string): void {
    const text = term.scan + d
    const base = term.log.total - text.length
    let end = 0
    for (const m of text.matchAll(MARK_RE)) {
      const [kind, arg] = m[1].split(';')
      if (kind !== 'A' && kind !== 'B' && kind !== 'C' && kind !== 'D') continue
      const code = kind === 'D' && arg !== undefined && /^-?\d+$/.test(arg.trim()) ? Number(arg.trim()) : undefined
      term.marks.push({ kind, ...(code === undefined ? {} : { code }), pos: base + m.index + m[0].length })
      term.integrated = true
      end = m.index + m[0].length
    }
    if (term.marks.length > 400) term.marks.splice(0, term.marks.length - 400)
    const open = text.lastIndexOf('\x1b]133;')
    term.scan = open >= end && text.length - open < 200 ? text.slice(open) : ''
  }

  /** 셸 통합 표시를 받은 셸인지 */
  integrated(tabId: string): boolean {
    return this.terms.get(tabId)?.integrated ?? false
  }

  /** pos 뒤에 끝난 표시들 */
  marksSince(tabId: string, pos: number): ShellMark[] {
    return (this.terms.get(tabId)?.marks ?? []).filter((m) => m.pos > pos)
  }

  /** from~to 사이의 원문 (log.total 기준, 남아 있는 것만) */
  rawRange(tabId: string, from: number, to: number): string {
    const log = this.terms.get(tabId)?.log
    if (!log) return ''
    const start = log.total - log.text.length
    return log.text.slice(Math.max(0, from - start), Math.max(0, to - start))
  }

  /** 화면에서 친 글자 (사람). 터미널이 셸의 물음에 스스로 하는 답(커서 위치 ESC[…R, 장치 속성 ESC[…c, 포커스 ESC[I·O, OSC 답)은 사람으로 세지 않는다 */
  write(termId: string, data: string): void {
    const t = this.terms.get(termId)
    if (!t) return
    if (!AUTO_REPLY.test(data)) this.human.set(termId, Date.now())
    t.pty.write(data)
  }

  /** MCP가 보내는 글자 (사람이 친 시각을 바꾸지 않는다) */
  writeAgent(termId: string, data: string): boolean {
    const t = this.terms.get(termId)
    if (!t) return false
    t.pty.write(data)
    return true
  }

  /** 사람이 마지막으로 친 뒤로 지난 ms (친 적이 없으면 Infinity) */
  sinceHuman(termId: string): number {
    const at = this.human.get(termId)
    return at === undefined ? Infinity : Date.now() - at
  }

  /** 출력이 오거나 셸이 끝날 때마다 fn. 떼는 함수를 돌려준다 */
  watch(termId: string, fn: () => void): () => void {
    let set = this.watchers.get(termId)
    if (!set) this.watchers.set(termId, (set = new Set()))
    set.add(fn)
    return () => {
      set!.delete(fn)
      if (set!.size === 0) this.watchers.delete(termId)
    }
  }

  /** 지금까지 나온 글자 수 (OutputLog.total) */
  total(termId: string): number {
    return this.terms.get(termId)?.log.total ?? 0
  }

  /** since 뒤의 원문 */
  rawSince(termId: string, since: number): string {
    const log = this.terms.get(termId)?.log
    if (!log) return ''
    const start = log.total - log.text.length
    return log.text.slice(Math.max(0, since - start))
  }

  resize(termId: string, cols: number, rows: number): void {
    const t = this.terms.get(termId)
    if (!t || cols < 2 || rows < 2) return
    try {
      t.pty.resize(cols, rows)
    } catch {
      // 막 끝난 셸
    }
  }

  isAlive(tabId: string): boolean {
    return this.terms.has(tabId)
  }

  /** 떠 있는 셸의 정보 (MCP list_tabs) */
  info(tabId: string): PtyInfo | undefined {
    return this.terms.get(tabId)?.info
  }

  /** 끝 n줄 (MCP read_tab). 떠 있지 않으면 null */
  read(tabId: string, lines: number, since?: number): ReturnType<OutputLog['read']> | null {
    return this.terms.get(tabId)?.log.read(lines, since) ?? null
  }

  /** 셸을 끝낸다 (탭 닫기·프로젝트 빼기·셸 바꾸기·앱 종료) */
  close(termId: string): void {
    const t = this.terms.get(termId)
    if (!t) return
    this.terms.delete(termId)
    t.closed = true
    // Windows: node-pty kill만 하면 앱 종료 중에 셸·conhost가 남아 앱이 끝나지 않는다 (killTree)
    killTree(t.pty.pid)
    try {
      t.pty.kill()
    } catch {
      // 이미 끝났다
    }
  }

  closeAll(): void {
    for (const id of [...this.terms.keys()]) this.close(id)
  }
}
