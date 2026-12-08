import type { TerminalShell, WindowMode } from './types'

// 단축키 맵: 동작 ID → 키 조합. 메인(전역 호출 키)과 렌더러(앱 안 단축키)가 함께 쓴다.
// 키 조합 문자열: 'Ctrl+Shift+T', 'Ctrl+Alt+Enter', 'Ctrl+,' 처럼 수정 키 + 키 하나를 +로 잇는다. 빈 문자열이면 키 없음(팔레트로만).
// 글자 키는 물리 키(e.code) 기준이라 한글 입력 상태에서도 같은 키로 동작한다.
// 터미널 앱이라 Ctrl+글자는 셸에 양보한다: 앱 키는 Ctrl+Shift / Ctrl+Alt / Ctrl+Tab 으로만 잡는다

export type ActionId =
  | 'summon'
  | 'palette'
  | 'projectPicker'
  | 'nextProject'
  | 'prevProject'
  | 'newTab'
  | 'closeTab'
  | 'nextTab'
  | 'prevTab'
  | 'renameTab'
  | 'find'
  | 'toggleMode'
  | 'toggleSidebar'
  | 'addProject'
  | 'openSettings'
  | 'services'
  | 'sshHosts'
  | 'splitToggle'
  | 'paneLeft'
  | 'paneRight'
  | 'prevCommand'
  | 'nextCommand'
  | 'copyOutput'
  | 'rerunCommand'
  | 'shortcuts'

export type ActionScope = 'system' | 'app'

export interface ActionDef {
  id: ActionId
  label: string
  scope: ActionScope
  default: string
}

export const ACTIONS: ActionDef[] = [
  { id: 'summon', label: 'Show / hide WHENTERMINAL', scope: 'system', default: 'Ctrl+Alt+T' },
  { id: 'palette', label: 'Command palette', scope: 'app', default: 'Ctrl+Shift+P' },
  { id: 'projectPicker', label: 'Switch project', scope: 'app', default: 'Ctrl+Alt+P' },
  { id: 'nextProject', label: 'Next project', scope: 'app', default: 'Ctrl+Alt+J' },
  { id: 'prevProject', label: 'Previous project', scope: 'app', default: 'Ctrl+Alt+K' },
  { id: 'newTab', label: 'New shell tab', scope: 'app', default: 'Ctrl+Shift+T' },
  { id: 'closeTab', label: 'Close tab (twice)', scope: 'app', default: 'Ctrl+Shift+W' },
  { id: 'nextTab', label: 'Next tab', scope: 'app', default: 'Ctrl+Tab' },
  { id: 'prevTab', label: 'Previous tab', scope: 'app', default: 'Ctrl+Shift+Tab' },
  { id: 'renameTab', label: 'Rename tab', scope: 'app', default: '' },
  { id: 'services', label: 'Services', scope: 'app', default: 'Ctrl+Shift+S' },
  { id: 'sshHosts', label: 'Connect SSH host', scope: 'app', default: 'Ctrl+Shift+O' },
  { id: 'splitToggle', label: 'Split view on / off', scope: 'app', default: 'Ctrl+Alt+V' },
  { id: 'paneLeft', label: 'Split view: focus left', scope: 'app', default: 'Ctrl+Alt+H' },
  { id: 'paneRight', label: 'Split view: focus right', scope: 'app', default: 'Ctrl+Alt+L' },
  // 셸 통합이 있는 셸에서만 (명령 위치를 셸이 알려 준다)
  { id: 'prevCommand', label: 'Jump to previous command', scope: 'app', default: 'Ctrl+Shift+K' },
  { id: 'nextCommand', label: 'Jump to next command', scope: 'app', default: 'Ctrl+Shift+J' },
  { id: 'copyOutput', label: 'Copy last command output', scope: 'app', default: 'Ctrl+Shift+Y' },
  { id: 'rerunCommand', label: 'Run last command again', scope: 'app', default: 'Ctrl+Alt+R' },
  { id: 'find', label: 'Find in terminal', scope: 'app', default: 'Ctrl+Shift+F' },
  { id: 'toggleMode', label: 'Dropdown ↔ window', scope: 'app', default: 'Ctrl+Alt+Enter' },
  { id: 'toggleSidebar', label: 'Show / hide sidebar', scope: 'app', default: 'Ctrl+Alt+B' },
  { id: 'addProject', label: 'Add project', scope: 'app', default: '' },
  { id: 'openSettings', label: 'Settings', scope: 'app', default: 'Ctrl+,' },
  // Ctrl+기호는 Ctrl+, 처럼 예외로 둔다 (셸의 Ctrl+/ = ^_ readline 되돌리기는 앱이 가져간다)
  { id: 'shortcuts', label: 'Keyboard shortcuts', scope: 'app', default: 'Ctrl+/' },
]

export type Keymap = Record<ActionId, string>

export const DEFAULT_KEYMAP = Object.fromEntries(ACTIONS.map((a) => [a.id, a.default])) as Keymap

/** 저장된 키맵(바꾼 것만)을 기본값 위에 얹는다 */
export function effectiveKeymap(saved: Partial<Keymap> | undefined): Keymap {
  return { ...DEFAULT_KEYMAP, ...(saved ?? {}) }
}

/** 키맵 표기 → Electron accelerator ('Ctrl+Alt+T' → 'Control+Alt+T') */
export function toAccelerator(binding: string): string {
  return binding
    .split('+')
    .map((k) => (k === 'Ctrl' ? 'Control' : k === 'Meta' ? 'Super' : k === 'Esc' ? 'Escape' : k))
    .join('+')
}

// ── 설정 ──

export type ThemeChoice = 'system' | 'fog' | 'fog-dark'

/** 강조색 (whencode와 같은 셋). 테마와 따로 --lime·--on-lime·--accent·--sel만 바꾼다 */
export type Accent = 'lime' | 'sky' | 'violet'
export const ACCENTS: { id: Accent; label: string }[] = [
  { id: 'lime', label: 'Lime' },
  { id: 'sky', label: 'Sky' },
  { id: 'violet', label: 'Violet' },
]

export const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'fog', label: 'Fog' },
  { id: 'fog-dark', label: 'Fog dark' },
]

/** 창 바탕색 (첫 그리기 전·창 크기를 바꿀 때 보이는 색). tokens.css의 --bg와 같아야 한다 */
export const THEME_BG: Record<Exclude<ThemeChoice, 'system'>, string> = { fog: '#e8ecf0', 'fog-dark': '#12161c' }

export interface Settings {
  version: 1
  theme: ThemeChoice
  accent: Accent
  /** 셸 통합(OSC 133): pwsh·bash·zsh가 명령 시작·끝·종료 코드를 알린다 */
  shellIntegration: boolean
  /** 새 셸 탭의 기본 셸 */
  terminalShell: TerminalShell
  /** 앱을 켤 때의 창 모양 */
  startMode: WindowMode
  /** 드롭다운 폭(화면의 %)·높이(화면의 %) */
  dropdownWidth: number
  dropdownHeight: number
  /** 일반 창에서 사이드바를 보일지 */
  sidebar: boolean
  openAtLogin: boolean
  /** 작업 표시줄에서 숨기기 (Windows) */
  hideTaskbar: boolean
  /** 오래 돈 명령이 끝나면 알림 */
  notifyDone: boolean
  /** 서비스가 오류 패턴에 걸리거나 CRASHED가 되면 알림 */
  notifyServices: boolean
  /** 서비스 경고 줄(WARN이 오류 표시보다 앞에 오는 줄)도 alert·알림으로 올린다. 끄면 로그에 색만 */
  serviceAlertWarnings: boolean
  /** MCP 쓰기 도구(명령 실행·키 보내기·서비스 조작)를 허용 */
  mcpWrite: boolean
  /** MCP 쓰기를 SSH 탭에도 허용 (원격 서버에 명령이 간다) */
  mcpSshWrite: boolean
  /** 바꾼 키만 (빈 문자열이면 키 없음) */
  keymap: Partial<Keymap>
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: 'system',
  accent: 'lime',
  shellIntegration: true,
  terminalShell: 'auto',
  startMode: 'dropdown',
  dropdownWidth: 76,
  dropdownHeight: 60,
  sidebar: true,
  openAtLogin: false,
  hideTaskbar: false,
  notifyDone: true,
  notifyServices: true,
  serviceAlertWarnings: false,
  mcpWrite: false,
  mcpSshWrite: false,
  keymap: {},
}

export const DROPDOWN_WIDTH = { min: 40, max: 100 }
export const DROPDOWN_HEIGHT = { min: 25, max: 95 }
