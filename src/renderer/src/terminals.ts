import { useSyncExternalStore } from 'react'
import { Terminal, type ILink, type IMarker, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { DEFAULT_KEYMAP, type Keymap } from '@shared/keymap'
import type { PtyInfo } from '@shared/types'
import { PROMPT_END } from '@shared/text'
import { isNote, levelMatcher, passes, plainLine, type LogFilter, type LogLevel } from '@shared/log-level'
import { applyMark, enterPressed, failed, guessing, initialCmdState, parseMark, quietSettled, type CmdState, type Done } from '@shared/osc133'
import { actionFor, IS_MAC } from './keys'
import { onWindowShown } from './window-shown'

// 셸 탭마다 xterm 화면 하나. 화면은 탭·프로젝트를 옮겨도 버리지 않고 다시 붙여 스크롤·선택이 그대로 남는다.
// 셸(node-pty)은 메인이 들고 있고 tabId로 오간다. 이전 앱의 terminal.tsx에서 서랍·대화 부분을 빼고 가져왔다.
// 서비스 로그 화면도 같은 xterm이다: id가 `svc:서비스 ID`(serviceTermId)면 셸 대신 서비스로 오간다
// (띄우기·끝남은 서비스 관리자가 맡으므로 여기서는 출력을 받고 입력을 넘기기만 한다)

const SVC = 'svc:'
const isService = (id: string): boolean => id.startsWith(SVC)

export interface TabMeta {
  info?: PtyInfo
  /** 셸이 끝났으면 종료 코드 */
  exited?: number
  /** 오래 돈 명령이 끝났는데 아직 보지 않았다 */
  done?: boolean
  /** 그 명령이 실패했다 (셸 통합으로 받은 종료 코드가 0이 아님) */
  failed?: boolean
  /** 셸 통합 표시를 받은 셸 (명령 위치·종료 코드를 안다) */
  integrated?: boolean
  /** 셸을 띄우지 못했다 */
  error?: string
  /** 서비스 로그 거르기 (서비스 화면만) */
  logFilter?: LogFilter
}

interface Entry {
  tabId: string
  term: Terminal
  fit: FitAddon
  search: SearchAddon
  el: HTMLDivElement
  opened: boolean
  started: boolean
  /** 명령 끝남 판정 상태 (셸 통합 표시 + 표시 없는 셸의 추측, @shared/osc133) */
  cmd: CmdState
  /** 셸 통합으로 안 명령들: 시작(C) 줄·끝(D) 줄·글자·종료 코드. 최근 200개 */
  commands: { start: IMarker; end?: IMarker; text: string; code?: number }[]
  /** 지난 출력을 다시 그리는 중 (그 안의 표시로는 끝남을 알리지 않는다) */
  replaying?: boolean
  /** 마지막 프롬프트 끝(B 표시) 자리: 명령 글자는 여기부터 C까지 화면에서 읽는다 */
  promptEnd?: { marker: IMarker; x: number }
  /** 지난 Enter 뒤로 친 글자 (화면에 아직 안 찍혔을 때 명령 이름 대신) */
  typed: string
  quiet?: ReturnType<typeof setTimeout>
  /** 서비스 로그를 받아 오는 중: 그동안 온 출력은 받아 올 로그에 이미 들어 있다 (메인→렌더러 메시지는 순서대로 온다) */
  loading?: boolean
  /** 서비스 로그: 오류·경고 줄 색과 거르기 */
  log?: LogView
}

interface LogView {
  pattern?: string
  match: (line: string) => LogLevel | null
  filter: LogFilter
  /** 수준을 다 본 곳 (다음 논리 줄의 시작) */
  scan?: IMarker
  scanTimer?: ReturnType<typeof setTimeout>
  /** 거르는 중 아직 줄바꿈이 안 온 끝 조각 */
  partial: string
  /** 다시 그리기 차례: 빠르게 두 번 바꾸면 마지막 것만 그린다 */
  gen: number
}

const entries = new Map<string, Entry>()
let metas: Record<string, TabMeta> = {}
const listeners = new Set<() => void>()
// 키 처리(xterm 안)는 React 밖이라 지금 키맵·보고 있는 탭·이름을 여기에 둔다
let keymap: Keymap = DEFAULT_KEYMAP
let activeTab: string | null = null
let nameOf: (tabId: string) => string = (id) => id

export function setKeymap(k: Keymap): void {
  keymap = k
}
export function setActiveTab(tabId: string | null): void {
  activeTab = tabId
  if (tabId && metas[tabId]?.done) setMeta(tabId, { done: false })
}
export function setNamer(fn: (tabId: string) => string): void {
  nameOf = fn
}

function setMeta(tabId: string, patch: Partial<TabMeta>): void {
  metas = { ...metas, [tabId]: { ...metas[tabId], ...patch } }
  listeners.forEach((l) => l())
}

export function useTabMetas(): Record<string, TabMeta> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => metas,
  )
}

// ── 색·글꼴: 앱 테마(FOG 토큰)를 따른다 ──

const PALETTE: Record<'fog' | 'fog-dark', Partial<ITheme>> = {
  fog: {
    black: '#151a21', red: '#a02a22', green: '#1d6b4f', yellow: '#7c4a00', blue: '#1f5f99', magenta: '#6b3fa0', cyan: '#11697a', white: '#8a939e',
    brightBlack: '#4f5865', brightRed: '#c2362c', brightGreen: '#23845f', brightYellow: '#946000', brightBlue: '#2a74b8', brightMagenta: '#8150c0', brightCyan: '#16829a', brightWhite: '#3f4752',
    selectionBackground: 'rgba(71, 96, 0, 0.22)',
  },
  'fog-dark': {
    black: '#29303a', red: '#ff8a7a', green: '#5fd3a0', yellow: '#e8b04a', blue: '#7cc4ff', magenta: '#c9a6ff', cyan: '#6fd6e0', white: '#b8c1cc',
    brightBlack: '#5b6573', brightRed: '#ffa89b', brightGreen: '#86e3b9', brightYellow: '#f2c676', brightBlue: '#a3d6ff', brightMagenta: '#dcc3ff', brightCyan: '#97e4eb', brightWhite: '#e4e9ef',
    selectionBackground: 'rgba(198, 238, 58, 0.22)',
  },
}

function themeFromCss(): { theme: ITheme; font: string } {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string): string => css.getPropertyValue(name).trim() || fallback
  const key = document.documentElement.dataset.theme === 'fog-dark' ? 'fog-dark' : 'fog'
  const bg = v('--surface', '#f7f9fa')
  const fg = v('--text', '#151a21')
  return { theme: { background: bg, foreground: fg, cursor: fg, cursorAccent: bg, ...PALETTE[key] }, font: v('--mono', 'monospace') }
}

/** 찾기 강조: 신호색(빨강)은 쓰지 않는다 */
function searchOptions(incremental = false): ISearchOptions {
  const dark = document.documentElement.dataset.theme === 'fog-dark'
  return {
    incremental,
    decorations: dark
      ? { matchBackground: '#3a4250', matchOverviewRuler: '#98a2af', activeMatchBackground: '#4d5e1f', activeMatchColorOverviewRuler: '#c6ee3a' }
      : { matchBackground: '#d6dde4', matchOverviewRuler: '#4f5865', activeMatchBackground: '#c6ee3a', activeMatchColorOverviewRuler: '#476000' },
  }
}

/**
 * 글꼴을 받은 뒤에 xterm에 준다. xterm은 글꼴을 바꿀 때만 글자 폭을 재므로, 덜 받은 채 주면 대신 쓴 글꼴 폭으로 굳는다.
 * 받은 뒤 같은 이름을 다시 주면 재지 않으므로 빈 값으로 한 번 바꿨다가 돌린다
 */
function applyFont(e: Entry, font: string): void {
  e.term.options.fontFamily = font
  void document.fonts.load(`13px ${font}`).then(() => {
    if (e.term.options.fontFamily !== font) return
    e.term.options.fontFamily = 'monospace'
    e.term.options.fontFamily = font
    if (e.opened) e.fit.fit()
  })
}

// 메인에서 오는 출력·종료는 한 곳에서 받아 탭별 화면으로 나눈다
let wired = false
function wire(): void {
  if (wired) return
  wired = true
  window.api.onPtyData((tabId, data) => {
    const e = entries.get(tabId)
    if (!e || e.loading) return
    if (e.log) return writeLog(e, data)
    e.term.write(data)
    if (guessing(e.cmd)) watchQuiet(e)
  })
  // 서비스를 사람·에이전트가 켜서 로그를 비웠다: 화면도 처음부터 (거르는 중이면 그 표시부터)
  window.api.onServiceCleared((serviceId) => {
    const e = entries.get(SVC + serviceId)
    if (e?.started) void loadLog(e)
  })
  window.api.onPtyExit((tabId, code) => {
    const e = entries.get(tabId)
    if (!e) return
    e.started = false
    e.cmd = initialCmdState()
    e.term.write(`\r\n\x1b[2m[${metas[tabId]?.info?.kind === 'ssh' ? '연결이 끊겼어요' : '셸이 끝났어요'} · 코드 ${code}]\x1b[0m\r\n`)
    setMeta(tabId, { exited: code })
  })
  // 테마를 바꾸면 터미널 색도 따라간다
  new MutationObserver(() => {
    const { theme, font } = themeFromCss()
    entries.forEach((e) => {
      e.term.options.theme = theme
      if (e.term.options.fontFamily !== font) applyFont(e, font)
    })
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
  // 창이 숨은 동안 커서 깜빡임을 멈춘다 (숨어도 그리기는 계속하므로)
  onWindowShown((shown) => entries.forEach((e) => (e.term.options.cursorBlink = shown)))
}

// ── 명령 끝남: 셸 통합(OSC 133)이 있으면 셸이 알려 주는 C(시작)·D(끝, 종료 코드)를, 없으면 추측 ──
// 추측: Enter로 시작하고, 출력이 잠잠해졌을 때 커서 줄이 프롬프트처럼 보이면 끝. 서버처럼 계속 도는 명령은 알리지 않는다.
// 오래(10초 넘게) 돈 명령이 끝났는데 그 탭을 보고 있지 않으면 탭 점·알림. 실패(종료 코드 ≠ 0)면 경고색·COMMAND FAILED

const LONG_MS = 10_000
const longMs = (): number => (window as { __termLongMs?: number }).__termLongMs ?? LONG_MS
const QUIET_MS = 800
/** 프롬프트 뒤의 명령 글자 */
const AFTER_PROMPT = /^(?:PS [^>]*>|[A-Za-z]:\\[^>]*>|.*?[$#%❯➜λ»])\s?(.*)$/

function cursorLine(term: Terminal): string {
  const buf = term.buffer.active
  return buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? ''
}

function onInput(e: Entry, d: string): void {
  const enter = d.indexOf('\r')
  if (enter < 0) {
    if (d === '\x7f' || d === '\b') e.typed = e.typed.slice(0, -1)
    else if (!d.startsWith('\x1b')) e.typed += d.replace(/[\x00-\x1f]/g, '')
    return
  }
  const typed = (e.typed + d.slice(0, enter)).trim()
  e.typed = ''
  // 전체 화면 프로그램(vim·less …) 안의 Enter는 명령이 아니다
  if (e.term.buffer.active.type !== 'normal') return
  // 화면의 프롬프트 뒤 글자가 정확하다(방향키·기록으로 고친 것까지). 다만 빨리 치면 Enter 순간 아직 다 안 그려졌으니,
  // 친 글자가 화면 글자로 시작하면서 더 길면 친 글자를 쓴다
  const screen = AFTER_PROMPT.exec(cursorLine(e.term))?.[1]?.trim() ?? ''
  const text = typed && typed.length > screen.length && typed.startsWith(screen) ? typed : screen || typed
  e.cmd = enterPressed(e.cmd, text, Date.now())
}

function watchQuiet(e: Entry): void {
  if (e.quiet) clearTimeout(e.quiet)
  e.quiet = setTimeout(() => {
    e.quiet = undefined
    const promptLike = e.term.buffer.active.type === 'normal' && PROMPT_END.test(cursorLine(e.term).trimEnd())
    const r = quietSettled(e.cmd, promptLike, Date.now(), QUIET_MS)
    e.cmd = r.state
    if (r.done) finished(e, r.done)
  }, QUIET_MS)
}

/** 셸 통합 표시 하나 */
function onMark(e: Entry, data: string): void {
  const m = parseMark(data)
  if (!m) return
  const r = applyMark(e.cmd, m, Date.now(), e.replaying)
  e.cmd = r.state
  if (!metas[e.tabId]?.integrated) setMeta(e.tabId, { integrated: true })
  if (e.replaying) return
  if (m.kind === 'B') {
    e.promptEnd?.marker.dispose()
    const marker = e.term.registerMarker(0)
    e.promptEnd = marker ? { marker, x: e.term.buffer.active.cursorX } : undefined
  } else if (m.kind === 'C') {
    // 명령 글자: 프롬프트 끝(B)부터 지금(C) 줄까지 화면에 그려진 것 (Enter 순간 읽은 것보다 정확하다)
    const screen = commandText(e)
    if (screen && r.state.cmd) r.state.cmd.text = screen
    const start = e.term.registerMarker(0)
    if (start) {
      e.commands.push({ start, text: r.state.cmd?.text ?? '' })
      if (e.commands.length > 200) e.commands.shift()?.start.dispose()
    }
  } else if (m.kind === 'D') {
    const last = e.commands[e.commands.length - 1]
    if (last && !last.end) {
      last.end = e.term.registerMarker(0)
      last.code = m.code
      // 스크롤 막대 옆에 명령마다 점: 성공 초록 · 실패 빨강 (명령을 찾아가기 쉽게)
      const css = getComputedStyle(document.documentElement)
      const color = css.getPropertyValue(m.code !== undefined && m.code !== 0 ? '--danger' : '--success').trim() || '#888888'
      e.term.registerDecoration({ marker: last.start, overviewRulerOptions: { color, position: 'left' } })
    }
  }
  if (r.done) finished(e, r.done)
}

/** 프롬프트 끝(B)부터 커서 줄까지의 글자. 긴 명령이 여러 줄로 접혔으면 이어 붙인다 */
function commandText(e: Entry): string {
  const pe = e.promptEnd
  if (!pe || pe.marker.line < 0) return ''
  const buf = e.term.buffer.active
  const end = buf.baseY + buf.cursorY
  let text = ''
  for (let y = pe.marker.line; y <= end; y++) {
    const line = buf.getLine(y)
    if (!line) break
    if (y > pe.marker.line && !line.isWrapped) {
      // 접힌 줄이 아니면 명령은 앞 줄에서 끝났다 (C가 줄바꿈 뒤에 오는 셸)
      break
    }
    text += line.translateToString(true, y === pe.marker.line ? pe.x : 0)
  }
  return text.trim()
}

const duration = (ms: number): string => {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`
}

function finished(e: Entry, d: Done): void {
  if (d.ms < longMs()) return
  if (document.hasFocus() && activeTab === e.tabId) return
  const bad = failed(d)
  setMeta(e.tabId, { done: true, failed: bad })
  void window.api.notifyDone(e.tabId, `${bad ? 'COMMAND FAILED' : 'COMMAND DONE'} · ${nameOf(e.tabId)}`, `${d.text.slice(0, 120)} · ${duration(d.ms)}${bad ? ` · exit ${d.code}` : ''}`)
}

// ── 명령 단위 동작 (셸 통합이 있는 셸에서만) ──

/** 화면을 앞·뒤 명령의 시작 줄로 옮긴다. 셸 통합이 없거나 더 없으면 false */
export function jumpCommand(tabId: string, dir: -1 | 1): boolean {
  const e = entries.get(tabId)
  if (!e || !e.commands.length) return false
  const top = e.term.buffer.active.viewportY
  const lines = e.commands.map((c) => c.start.line).filter((l) => l >= 0)
  const target = dir < 0 ? [...lines].reverse().find((l) => l < top) : lines.find((l) => l > top)
  if (target === undefined) return false
  e.term.scrollToLine(target)
  return true
}

/** 끝난 마지막 명령의 출력(시작 C 줄부터 끝 D 줄 앞까지) */
export function lastOutput(tabId: string): { text: string; command: string; code?: number } | null {
  const e = entries.get(tabId)
  const c = e && [...e.commands].reverse().find((x) => x.end && x.start.line >= 0 && x.end.line >= 0)
  if (!e || !c || !c.end) return null
  const buf = e.term.buffer.active
  const lines: string[] = []
  for (let y = c.start.line; y < c.end.line; y++) lines.push(buf.getLine(y)?.translateToString(true) ?? '')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return { text: lines.join('\n'), command: c.text, code: c.code }
}

/** 마지막 명령을 다시 넣는다 (돌고 있는 명령이 있으면 false) */
export function rerunLast(tabId: string): string | null {
  const e = entries.get(tabId)
  const c = e?.commands[e.commands.length - 1]
  if (!e || !c?.text || e.cmd.cmd?.running) return null
  window.api.ptyWrite(tabId, `${c.text}\r`)
  onInput(e, '\r')
  return c.text
}

// ── 링크: URL과 파일 경로는 Ctrl(macOS는 ⌘)+클릭만. 그냥 누르면 터미널을 누르는 것과 같다 ──

/** 경로처럼 보이는 것: 드라이브·./·../·/로 시작하거나 폴더 구분이 있고, 확장자가 있다. :줄(:칸)이 붙을 수 있다 */
const PATH_RE = /(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/]|[\w@.-]+[\\/])[\w@.\-\\/]*\.[A-Za-z0-9]+(?::\d+(?::\d+)?)?/g
const withMod = (ev: MouseEvent): boolean => ev.ctrlKey || ev.metaKey

/** 경로를 누르면 그 경로를 입력줄 커서 자리에 넣는다 (파일 보기는 이 앱에 없다) */
function pathLinks(e: Entry, y: number): ILink[] {
  const line = e.term.buffer.active.getLine(y - 1)?.translateToString(true) ?? ''
  const links: ILink[] = []
  for (const m of line.matchAll(PATH_RE)) {
    const text = m[0]
    if (/[a-z]+:\/\/\S*$/i.test(line.slice(0, m.index))) continue
    links.push({
      text,
      range: { start: { x: m.index + 1, y }, end: { x: m.index + text.length, y } },
      decorations: { underline: true, pointerCursor: true },
      activate: (ev) => {
        if (!withMod(ev)) return
        const quoted = /\s/.test(text) ? `"${text}"` : text
        window.api.ptyWrite(e.tabId, `${quoted} `)
        e.term.focus()
      },
    })
  }
  return links
}

// ── 화면 ──

function entryOf(tabId: string): Entry {
  wire()
  const found = entries.get(tabId)
  if (found) return found
  const { theme, font } = themeFromCss()
  // allowProposedApi: 찾기 결과 강조(decorations)에 필요
  // 서비스 로그는 파이프 출력이라 \n만 온다: convertEol로 줄 처음으로 돌려 그린다. 커서도 깜빡이지 않게
  const svc = isService(tabId)
  const term = new Terminal({ fontFamily: font, fontSize: 13, lineHeight: 1.25, cursorBlink: !svc, convertEol: svc, scrollback: svc ? 20000 : 10000, theme, allowProposedApi: true, overviewRulerWidth: 8 })
  const fit = new FitAddon()
  const search = new SearchAddon()
  term.loadAddon(fit)
  term.loadAddon(search)
  term.loadAddon(new WebLinksAddon((ev, uri) => withMod(ev) && void window.api.openExternal(uri)))
  const el = document.createElement('div')
  el.className = 'term-xterm'
  el.dataset.terminal = tabId
  const entry: Entry = { tabId, term, fit, search, el, opened: false, started: false, typed: '', cmd: initialCmdState(), commands: [] }
  if (svc) {
    const pref = logPrefs.get(tabId) ?? { filter: 'all' }
    entry.log = { pattern: pref.pattern, match: levelMatcher(pref.pattern), filter: pref.filter, partial: '', gen: 0 }
  }
  if (!document.fonts.check(`13px ${font}`)) applyFont(entry, font)
  term.registerLinkProvider({ provideLinks: (y, cb) => cb(pathLinks(entry, y)) })
  // 셸 통합 표시 (OSC 133). 화면에는 아무것도 그리지 않는다
  term.parser.registerOscHandler(133, (data) => {
    onMark(entry, data)
    return true
  })
  term.onData((d) => {
    if (isService(tabId)) return window.api.serviceInput(tabId.slice(SVC.length), d)
    // 셸이 끝난 탭: Enter로 다시 띄운다
    if (metas[tabId]?.exited !== undefined) {
      if (d.includes('\r')) restart(tabId)
      return
    }
    onInput(entry, d)
    window.api.ptyWrite(tabId, d)
  })
  term.onResize(({ cols, rows }) => !isService(tabId) && window.api.ptyResize(tabId, cols, rows))
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== 'keydown') return true
    // 앱 단축키는 셸로 보내지 않는다 (App의 키 처리가 받는다)
    if (actionFor(ev, keymap)) return false
    // 복사: 선택이 있을 때 Ctrl+C, 그리고 Ctrl+Shift+C. 직접 처리한 키는 기본 동작도 막는다 (안 막으면 Chromium이 붙여넣기를 또 낸다)
    const copy = (ev.ctrlKey && ev.shiftKey && !ev.altKey && ev.code === 'KeyC') || (ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.code === 'KeyC' && term.hasSelection())
    if (copy) {
      ev.preventDefault()
      void navigator.clipboard.writeText(term.getSelection()).catch(() => {})
      term.clearSelection()
      return false
    }
    // 붙여넣기: Ctrl+Shift+V, 그리고 Windows·Linux는 Ctrl+V도. macOS의 Ctrl+V는 셸의 ^V로 두고 ⌘V는 편집 메뉴가 붙여넣는다
    const paste = ev.ctrlKey && !ev.altKey && !ev.metaKey && ev.code === 'KeyV' && (ev.shiftKey || !IS_MAC)
    if (paste) {
      ev.preventDefault()
      void navigator.clipboard.readText().then((t) => t && term.paste(t)).catch(() => {})
      return false
    }
    return true
  })
  entries.set(tabId, entry)
  return entry
}

/** 셸을 띄운다 (이미 떠 있으면 그대로). 앱을 새로 고친 뒤라면 지금까지의 출력을 다시 그린다 */
async function start(e: Entry): Promise<void> {
  if (e.started) return
  e.started = true
  if (isService(e.tabId)) {
    // 지금까지의 로그를 그리고 이어서 받는다 (서비스는 꺼져 있어도 기록이 남는다)
    await loadLog(e)
    return
  }
  try {
    const info = await window.api.ptyOpen(e.tabId, e.term.cols, e.term.rows)
    if (info.buffer) {
      e.replaying = true
      e.term.write(info.buffer, () => (e.replaying = false))
    }
    setMeta(e.tabId, { info: { shell: info.shell, kind: info.kind, cwd: info.cwd, pid: info.pid }, exited: undefined, error: undefined })
  } catch (err) {
    e.started = false
    const msg = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
    e.term.write(`\x1b[31m셸을 띄우지 못했어요: ${msg}\x1b[0m\r\n`)
    setMeta(e.tabId, { error: msg })
  }
}

/**
 * 탭의 화면을 host에 붙인다. 처음이면 xterm을 열고 셸을 띄운다. 떼는 함수를 돌려준다 (화면은 버리지 않는다)
 */
export function attach(tabId: string, host: HTMLElement, focus: boolean): () => void {
  const e = entryOf(tabId)
  host.appendChild(e.el)
  if (!e.opened) {
    e.term.open(e.el)
    e.opened = true
  }
  let frame = 0
  const refit = (): void => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (e.el.isConnected && e.el.clientWidth > 0 && e.el.clientHeight > 0) e.fit.fit()
    })
  }
  e.fit.fit()
  const ro = new ResizeObserver(refit)
  ro.observe(host)
  // 끝난 셸·SSH는 다시 붙일 때 저절로 띄우지 않는다 (사람이 Enter·Restart로)
  if (metas[tabId]?.exited === undefined) void start(e)
  if (focus) requestAnimationFrame(() => focusTab(tabId))
  return () => {
    cancelAnimationFrame(frame)
    ro.disconnect()
    if (e.el.parentElement === host) host.removeChild(e.el)
  }
}

/** 팔레트·설정 같은 떠 있는 창이 열려 있으면 터미널이 포커스를 가져가지 않는다 (늦게 온 포커스 요청이 칸을 빼앗지 않게) */
const overlayOpen = (): boolean => !!document.querySelector('[role="dialog"]:not(.leaving)')

export function focusTab(tabId: string): void {
  if (overlayOpen()) return
  entries.get(tabId)?.term.focus()
}

/** 셸이 끝난 탭을 다시 띄운다 */
export function restart(tabId: string): void {
  const e = entries.get(tabId)
  if (!e) return
  e.term.reset()
  e.started = false
  e.cmd = initialCmdState()
  setMeta(tabId, { exited: undefined })
  void start(e).then(() => focusTab(tabId))
}

/** 다른 셸로 바꾼다: 메인이 지금 셸을 끝내고 탭의 셸을 바꾼 뒤 화면을 비우고 새로 띄운다 */
export async function switchShell(tabId: string, shell: Parameters<typeof window.api.setTabShell>[1]): Promise<void> {
  const e = entries.get(tabId)
  await window.api.setTabShell(tabId, shell)
  if (!e) return
  e.term.reset()
  e.started = false
  e.cmd = initialCmdState()
  setMeta(tabId, { exited: undefined, info: undefined })
  await start(e)
  focusTab(tabId)
}

/** 탭을 닫았다: 메인이 셸을 끝냈으므로 화면만 버린다 */
export function disposeTab(tabId: string): void {
  const e = entries.get(tabId)
  if (!e) return
  if (e.quiet) clearTimeout(e.quiet)
  if (e.log?.scanTimer) clearTimeout(e.log.scanTimer)
  e.term.dispose()
  e.el.remove()
  entries.delete(tabId)
  const { [tabId]: _gone, ...rest } = metas
  metas = rest
  listeners.forEach((l) => l())
}

// ── 찾기 ──

export function findIn(tabId: string, q: string, dir: 1 | -1, incremental = false): void {
  const e = entries.get(tabId)
  if (!e || !q) return
  if (dir === 1) e.search.findNext(q, searchOptions(incremental))
  else e.search.findPrevious(q, searchOptions())
}

export function onFindResults(tabId: string, cb: (r: { index: number; count: number }) => void): () => void {
  const e = entries.get(tabId)
  if (!e) return () => {}
  const d = e.search.onDidChangeResults(({ resultIndex, resultCount }) => cb({ index: resultIndex, count: resultCount }))
  return () => {
    d.dispose()
    e.search.clearDecorations()
  }
}

export function clearFind(tabId: string): void {
  entries.get(tabId)?.search.clearDecorations()
}

// ── 서비스 로그: 오류·경고 줄 색과 거르기 ──
// 색은 로그 글자를 바꾸지 않고 xterm decoration으로 얹는다 (MCP service_logs는 원문 그대로).
// 다 그려진 줄(커서 줄 앞)만 논리 줄(접힌 줄을 이어 붙임) 단위로 읽어 판정한다.
// 거르기는 xterm이 줄을 숨기지 못하므로, 메인의 출력 기록을 받아 맞는 줄만 다시 그리고 이어서 오는 줄도 맞는 것만 붙인다

const logPrefs = new Map<string, { pattern?: string; filter: LogFilter }>()
const FILTER_NOTE: Record<Exclude<LogFilter, 'all'>, string> = { warn: '오류·경고 줄만 보여요', error: '오류 줄만 보여요' }
/** 거르는 중 줄바꿈 없이 쌓이는 조각(진행 막대 등)의 한도 */
const PARTIAL_MAX = 10_000

/** 서비스의 오류 패턴을 알려 준다. 바뀌었으면 로그를 다시 그려 색을 새로 붙인다 */
export function setServiceLog(serviceId: string, errorPattern: string | undefined): void {
  const tabId = SVC + serviceId
  const pref = logPrefs.get(tabId) ?? { filter: 'all' as LogFilter }
  if (pref.pattern === errorPattern && logPrefs.has(tabId)) return
  logPrefs.set(tabId, { ...pref, pattern: errorPattern })
  const e = entries.get(tabId)
  if (!e?.log || e.log.pattern === errorPattern) return
  e.log.pattern = errorPattern
  e.log.match = levelMatcher(errorPattern)
  if (e.started) void loadLog(e)
}

/** 서비스 로그 거르기를 바꾼다 */
export function setLogFilter(serviceId: string, filter: LogFilter): void {
  const tabId = SVC + serviceId
  logPrefs.set(tabId, { ...(logPrefs.get(tabId) ?? {}), filter })
  setMeta(tabId, { logFilter: filter })
  const e = entries.get(tabId)
  if (!e?.log || e.log.filter === filter) return
  e.log.filter = filter
  if (e.started) void loadLog(e)
}

/** 지금까지의 로그를 받아 처음부터 그린다 (서비스는 꺼져 있어도 기록이 남는다) */
async function loadLog(e: Entry): Promise<void> {
  const v = e.log
  if (!v) return
  const gen = ++v.gen
  e.loading = true
  let text = ''
  try {
    text = await window.api.serviceBuffer(e.tabId.slice(SVC.length))
  } catch {
    // 기록을 못 받아도 이어서 오는 출력은 그린다
  }
  if (v.gen !== gen) return
  e.loading = false
  e.term.reset()
  v.scan?.dispose()
  v.scan = undefined
  v.partial = ''
  if (v.filter !== 'all') e.term.write(`\x1b[2m[${FILTER_NOTE[v.filter]}]\x1b[0m\n`)
  writeLog(e, text)
}

function writeLog(e: Entry, data: string): void {
  const v = e.log
  if (!v) return
  if (v.filter === 'all') {
    e.term.write(data, () => queueScan(e))
    return
  }
  const parts = (v.partial + data).split('\n')
  v.partial = (parts.pop() ?? '').slice(-PARTIAL_MAX)
  // 앞 줄의 색이 다음 남은 줄로 번지지 않게 줄마다 색을 끝낸다
  const keep = parts
    .filter((raw) => {
      const line = plainLine(raw)
      return isNote(line) || passes(v.match(line), v.filter)
    }).map((raw) => `${raw}\x1b[0m\n`)
  if (keep.length) e.term.write(keep.join(''), () => queueScan(e))
}

function queueScan(e: Entry): void {
  const v = e.log
  if (!v || v.scanTimer) return
  v.scanTimer = setTimeout(() => {
    v.scanTimer = undefined
    if (entries.get(e.tabId) === e) scanLevels(e)
  }, 60)
}

function scanLevels(e: Entry): void {
  const v = e.log
  if (!v) return
  const buf = e.term.buffer.active
  if (buf.type !== 'normal') return
  const cursor = buf.baseY + buf.cursorY
  // 표시가 지워졌으면(스크롤백 끝에서 잘림) 남은 줄은 모두 그 뒤에 온 것이다
  let y = v.scan && !v.scan.isDisposed && v.scan.line >= 0 ? v.scan.line : 0
  const css = getComputedStyle(document.documentElement)
  const ruler = { error: css.getPropertyValue('--danger').trim() || '#c2362c', warn: css.getPropertyValue('--warning').trim() || '#946000' }
  while (y < cursor) {
    let end = y + 1
    while (end <= cursor && buf.getLine(end)?.isWrapped) end++
    // 커서 줄까지 접혀 이어진 줄은 아직 덜 왔다
    if (end > cursor) break
    let text = ''
    for (let r = y; r < end; r++) text += buf.getLine(r)?.translateToString(r === end - 1) ?? ''
    const level = v.match(text)
    if (level) decorate(e.term, y - cursor, end - y, level, ruler[level])
    y = end
  }
  v.scan?.dispose()
  v.scan = e.term.registerMarker(y - cursor)
}

function decorate(term: Terminal, offset: number, rows: number, level: LogLevel, color: string): void {
  const marker = term.registerMarker(offset)
  if (!marker) return
  const d = term.registerDecoration({ marker, height: rows, overviewRulerOptions: { color, position: 'left' } })
  if (!d) return marker.dispose()
  d.onDispose(() => marker.dispose())
  // 폭·높이는 만들 때 한 번만 정해진다: 폭은 화면 폭을 따르게 덮고, 높이는 창 폭이 바뀌어 접힌 줄 수가 달라지면 고친다.
  // 색은 CSS 역할 토큰으로
  let cur = rows
  d.onRender((el) => {
    el.style.width = '100%'
    el.classList.add('log-line', level)
    const buf = term.buffer.active
    let n = 1
    while (buf.getLine(marker.line + n)?.isWrapped) n++
    if (n !== cur) {
      el.style.height = `${(parseFloat(el.style.height) / cur) * n}px`
      cur = n
    }
  })
}
