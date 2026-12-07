// 메인 ↔ 렌더러 공용 타입과 IPC 채널. 새 IPC는 여기 → src/main/index.ts → src/preload/index.ts 순서로 더한다

export type TerminalShell = 'auto' | 'pwsh' | 'powershell' | 'gitbash' | 'cmd' | 'wsl' | 'zsh' | 'bash' | 'fish'

export interface ShellOption {
  id: TerminalShell
  /** auto가 실제로 고르는 셸 */
  kind: TerminalShell
  label: string
  /** 실행 파일 경로·설명 */
  note: string
}

/** 탭 종류. M1은 셸만 (서비스·SSH는 M2·M3) */
export type TabKind = 'shell'

export interface TabDef {
  id: string
  kind: TabKind
  /** 직접 붙인 이름 (없으면 셸 이름) */
  title?: string
  /** 이 탭의 셸 (없으면 설정의 기본 셸) */
  shell?: TerminalShell
}

export interface Project {
  id: string
  name: string
  /** 셸이 시작하는 폴더 */
  path: string
  tabs: TabDef[]
  activeTab?: string
}

/** 앱을 다시 켜도 되살리는 구성 (셸 출력은 되살리지 않는다) */
export interface AppState {
  projects: Project[]
  activeProject: string
}

/** 프로젝트 없이 쓰는 기본 묶음 (사용자 폴더). 지울 수 없다 */
export const HOME_PROJECT_ID = 'home'

/** 떠 있는 셸 */
export interface PtyInfo {
  /** 표시 이름 (pwsh · Git Bash …) */
  shell: string
  kind: TerminalShell
  cwd: string
  pid: number
}

export type WindowMode = 'dropdown' | 'window'

export interface UpdateState {
  status: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  latest?: string
  percent?: number
  url?: string
  error?: string
  checkedAt?: number
  /** 스스로 받아 설치할 수 있다 (Windows 설치판). 아니면 릴리즈 페이지로 안내만 */
  autoInstall: boolean
}

export interface AppInfo {
  platform: 'win32' | 'darwin' | 'linux' | string
  version: string
  /** 개발 실행 */
  dev: boolean
}

export interface BranchInfo {
  branch: string
  dirty: boolean
}

export const IPC = {
  // invoke
  appInfo: 'app:info',
  stateGet: 'state:get',
  projectAdd: 'project:add',
  projectRemove: 'project:remove',
  projectRename: 'project:rename',
  projectMove: 'project:move',
  projectSelect: 'project:select',
  tabAdd: 'tab:add',
  tabClose: 'tab:close',
  tabSelect: 'tab:select',
  tabRename: 'tab:rename',
  tabMove: 'tab:move',
  tabShell: 'tab:shell',
  ptyOpen: 'pty:open',
  ptyWrite: 'pty:write',
  ptyResize: 'pty:resize',
  shells: 'shells:list',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  windowMode: 'window:mode',
  windowToggleMode: 'window:toggle-mode',
  windowHide: 'window:hide',
  windowDropdownHeight: 'window:dropdown-height',
  updateGet: 'update:get',
  updateCheck: 'update:check',
  updateApply: 'update:apply',
  branch: 'git:branch',
  notifyDone: 'notify:done',
  openExternal: 'shell:open-external',
  // 메인 → 렌더러
  ptyData: 'pty:data',
  ptyExit: 'pty:exit',
  stateChanged: 'state:changed',
  settingsChanged: 'settings:changed',
  updateState: 'update:state',
  windowShown: 'window:shown',
  modeChanged: 'window:mode-changed',
  navigate: 'app:navigate',
  openSettings: 'app:open-settings',
} as const
