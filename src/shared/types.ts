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

/** 탭 종류: 셸 하나, 또는 그 프로젝트의 서비스 목록(프로젝트마다 하나). SSH는 M3 */
export type TabKind = 'shell' | 'services' | 'ssh'

export interface TabDef {
  id: string
  kind: TabKind
  /** 직접 붙인 이름 (없으면 셸 이름·호스트 별칭) */
  title?: string
  /** 이 탭의 셸 (없으면 설정의 기본 셸) */
  shell?: TerminalShell
  /** SSH 탭이 붙는 호스트 (SshHost.alias) */
  host?: string
  /** MCP가 연 탭 (탭에 MCP 표시, run_command가 다시 쓴다) */
  by?: 'mcp'
}

/** SSH 호스트. config는 ~/.ssh/config의 Host 줄(별칭으로 ssh), app은 앱에서 더한 것(인자로 바꿔 띄운다) */
export interface SshHost {
  alias: string
  source: 'config' | 'app'
  hostname?: string
  user?: string
  port?: number
  identityFile?: string
  /** 점프 호스트 (-J) */
  jump?: string
  /** PROD·STAGING 같은 표시 (앱 데이터 sshTags) */
  tag?: string
}

/** 앱에서 더한 호스트 (저장 모양) */
export type SshHostDef = Omit<SshHost, 'source' | 'tag'>

/** 늘 켜 두는 프로세스 하나의 정의 (앱 데이터에만 저장한다. 회사 저장소에 개인 파일을 두지 않게) */
export interface ServiceDef {
  id: string
  name: string
  /** 셸에서 돌릴 명령 (Windows는 cmd /c, 그 밖은 로그인 셸 -c) */
  cmd: string
  /** 프로젝트 폴더 기준 하위 폴더 (없으면 프로젝트 폴더) */
  cwd?: string
  /** KEY=VALUE 줄들 */
  env?: Record<string, string>
  /** 열리면 RUNNING으로 보는 포트 */
  port?: number
  /** 앱을 켤 때 띄운다 */
  autostart: boolean
  /** 끝나 버렸을 때: on-crash면 1·5·15초 간격으로 세 번까지 다시 띄운다 */
  restart: 'never' | 'on-crash'
  /** 출력에 나오면 알리는 정규식. smart case: 대문자가 있으면 대소문자를 가린다, (?i)로 시작하면 늘 무시 (@shared/log-level compileErrorPattern) */
  errorPattern?: string
  /** 먼저 RUNNING이어야 하는 같은 프로젝트 서비스 id들. 켤 때 안 돌고 있으면 그것부터 켜고 기다린다 */
  after?: string[]
}

export type ServiceStatus = 'stopped' | 'starting' | 'running' | 'restarting' | 'crashed'

/** 서비스 하나의 지금 상태 (메인이 들고 있고 바뀔 때마다 보낸다) */
export interface ServiceState {
  id: string
  projectId: string
  status: ServiceStatus
  pid?: number
  /** RUNNING이 된 시각 */
  since?: number
  /** 이번에 다시 띄운 횟수 (오래 잘 돌면 0으로) */
  restarts: number
  exitCode?: number
  /** 오류 패턴에 걸린 줄 (보면 지운다). 경고 줄도 알리게 했으면 level이 warn일 수 있다 (없으면 error) */
  alert?: { line: string; at: number; level?: 'error' | 'warn' }
  /** 앞 서비스(after)가 RUNNING이 되기를 기다리는 중: 기다리는 서비스 id들 (status는 starting) */
  waiting?: string[]
  /** 띄우려는데 포트를 다른 프로세스가 쓰고 있다 (status는 stopped). 사람이 끝내고 켤 수 있다 */
  portBusy?: { port: number; pid: number | null; name: string | null }
}

export interface Project {
  id: string
  name: string
  /** 셸이 시작하는 폴더 */
  path: string
  tabs: TabDef[]
  activeTab?: string
  services: ServiceDef[]
}

/** 앱을 다시 켜도 되살리는 구성 (셸 출력은 되살리지 않는다) */
export interface AppState {
  projects: Project[]
  activeProject: string
  /** 앱에서 더한 SSH 호스트 */
  sshHosts: SshHostDef[]
  /** 호스트 별칭 → 표시 (config 호스트에도 붙인다) */
  sshTags: Record<string, string>
}

/** 프로젝트 없이 쓰는 기본 묶음 (사용자 폴더). 지울 수 없다 */
export const HOME_PROJECT_ID = 'home'

/** 떠 있는 셸 */
export interface PtyInfo {
  /** 표시 이름 (pwsh · Git Bash …) */
  shell: string
  kind: TerminalShell | 'ssh'
  cwd: string
  pid: number
}

/** MCP가 쓰기 도구로 한 일 (설정 MCP 화면의 기록) */
export interface McpLogEntry {
  at: number
  /** 부른 클라이언트 (claude-code 등) */
  client: string
  tool: string
  /** 프로젝트 / 탭 · 서비스 */
  target: string
  detail: string
  result: 'ok' | 'new-tab' | 'timeout' | 'blocked' | 'error'
  note?: string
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
  serviceSave: 'service:save',
  serviceRemove: 'service:remove',
  serviceStart: 'service:start',
  serviceStop: 'service:stop',
  serviceRestart: 'service:restart',
  serviceStates: 'service:states',
  serviceBuffer: 'service:buffer',
  serviceInput: 'service:input',
  serviceClearAlert: 'service:clear-alert',
  serviceFreePort: 'service:free-port',
  servicesOpen: 'services:open',
  mcpInfo: 'mcp:info',
  mcpLog: 'mcp:log',
  sshHosts: 'ssh:hosts',
  sshOpen: 'ssh:open',
  sshSaveHost: 'ssh:save-host',
  sshRemoveHost: 'ssh:remove-host',
  sshSetTag: 'ssh:set-tag',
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
  serviceState: 'service:state',
  /** 사람·에이전트가 켜서 로그를 비웠다 (화면도 비운다) */
  serviceCleared: 'service:cleared',
  /** 드롭다운 창 등장·퇴장 (메인 → 렌더러, 렌더러는 painted·left로 답한다) */
  windowEnter: 'window:enter',
  windowLeave: 'window:leave',
  windowPainted: 'window:painted',
  windowLeft: 'window:left',
  mcpLogged: 'mcp:logged',
} as const

/** 서비스 화면의 xterm id (셸 탭 id와 겹치지 않게) */
export const serviceTermId = (serviceId: string): string => `svc:${serviceId}`

/** 설정 MCP 화면에 보일 등록 정보 */
export interface McpInfo {
  /** 통로가 떠 있는 포트 (못 띄웠으면 null) */
  port: number | null
  /** `claude mcp add …` 한 줄 */
  command: string
  /** 그 명령이 가리키는 서버 파일이 있는지 (개발 실행은 npm run build가 만든다) */
  ready: boolean
}
