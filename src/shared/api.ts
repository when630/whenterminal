import type { Settings } from './keymap'
import type { AppInfo, AppState, BranchInfo, McpInfo, McpLogEntry, PtyInfo, ServiceDef, ServiceState, ShellOption, SshHost, SshHostDef, TerminalShell, UpdateState, WindowMode } from './types'

// 프리로드가 렌더러에 여는 window.api. 렌더러 타입 검사가 electron을 끌어오지 않도록 여기에 모양만 둔다 (구현은 src/preload/index.ts)

type Off = () => void

export interface Api {
  appInfo: () => Promise<AppInfo>
  getState: () => Promise<AppState>
  addProject: () => Promise<string | null>
  removeProject: (id: string) => Promise<void>
  renameProject: (id: string, name: string) => Promise<void>
  moveProject: (id: string, beforeId: string | null) => Promise<void>
  selectProject: (id: string) => Promise<void>
  addTab: (projectId: string, shell?: TerminalShell) => Promise<string | null>
  closeTab: (tabId: string) => Promise<void>
  selectTab: (tabId: string) => Promise<void>
  renameTab: (tabId: string, title: string) => Promise<void>
  moveTab: (tabId: string, beforeId: string | null) => Promise<void>
  setTabShell: (tabId: string, shell: TerminalShell) => Promise<void>
  ptyOpen: (tabId: string, cols: number, rows: number) => Promise<PtyInfo & { buffer: string }>
  ptyWrite: (tabId: string, data: string) => void
  ptyResize: (tabId: string, cols: number, rows: number) => void
  shells: () => Promise<ShellOption[]>
  getSettings: () => Promise<Settings>
  setSettings: (patch: Partial<Settings>) => Promise<{ settings: Settings; error?: string }>
  windowMode: () => Promise<WindowMode>
  toggleMode: () => Promise<WindowMode>
  hideWindow: () => Promise<void>
  setDropdownHeight: (percent: number, save: boolean) => Promise<void>
  updateState: () => Promise<UpdateState>
  checkUpdate: () => Promise<UpdateState>
  applyUpdate: () => Promise<void>
  branch: (projectId: string) => Promise<BranchInfo | null>
  notifyDone: (tabId: string, title: string, body: string) => Promise<void>
  openExternal: (url: string) => Promise<void>
  saveService: (projectId: string, def: Partial<ServiceDef>) => Promise<string>
  removeService: (id: string) => Promise<void>
  startService: (id: string) => Promise<void>
  stopService: (id: string) => Promise<void>
  restartService: (id: string) => Promise<void>
  serviceStates: () => Promise<ServiceState[]>
  serviceBuffer: (id: string) => Promise<string>
  serviceInput: (id: string, data: string) => void
  clearServiceAlert: (id: string) => Promise<void>
  /** 포트를 쓰는 프로세스를 끝내고 서비스를 켠다 (portBusy일 때) */
  freeServicePort: (id: string) => Promise<void>
  openServices: (projectId: string) => Promise<string | null>
  mcpInfo: () => Promise<McpInfo>
  mcpLog: () => Promise<McpLogEntry[]>
  sshHosts: () => Promise<(SshHost & { line: string })[]>
  sshOpen: (projectId: string, alias: string) => Promise<string | null>
  sshSaveHost: (def: Partial<SshHostDef>, previousAlias?: string) => Promise<void>
  sshRemoveHost: (alias: string) => Promise<void>
  sshSetTag: (alias: string, tag: string) => Promise<void>

  onServiceState: (cb: (s: ServiceState) => void) => Off
  onServiceCleared: (cb: (id: string) => void) => Off
  onWindowEnter: (cb: (opts: { slide: boolean }) => void) => Off
  onWindowLeave: (cb: () => void) => Off
  windowPainted: () => void
  windowLeft: () => void
  onMcpLogged: (cb: (e: McpLogEntry) => void) => Off
  onPtyData: (cb: (tabId: string, data: string) => void) => Off
  onPtyExit: (cb: (tabId: string, code: number) => void) => Off
  onState: (cb: (state: AppState) => void) => Off
  onSettings: (cb: (s: Settings) => void) => Off
  onUpdate: (cb: (s: UpdateState) => void) => Off
  onWindowShown: (cb: (shown: boolean) => void) => Off
  onMode: (cb: (mode: WindowMode) => void) => Off
  onNavigate: (cb: (tabId: string) => void) => Off
  onOpenSettings: (cb: () => void) => Off
}
