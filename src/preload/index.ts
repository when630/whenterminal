import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type AppInfo, type AppState, type BranchInfo, type PtyInfo, type ShellOption, type TerminalShell, type UpdateState, type WindowMode } from '@shared/types'
import type { Settings } from '@shared/keymap'
import type { Api } from '@shared/api'

// sandbox 프리로드: electron 밖의 모듈은 import하지 않는다 (@shared 상수는 번들에 들어가므로 괜찮다)

type Off = () => void
function on<A extends unknown[]>(channel: string, cb: (...args: A) => void): Off {
  const fn = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, fn)
  return () => ipcRenderer.removeListener(channel, fn)
}

const api: Api = {
  appInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.appInfo),
  getState: (): Promise<AppState> => ipcRenderer.invoke(IPC.stateGet),
  addProject: (): Promise<string | null> => ipcRenderer.invoke(IPC.projectAdd),
  removeProject: (id: string): Promise<void> => ipcRenderer.invoke(IPC.projectRemove, id),
  renameProject: (id: string, name: string): Promise<void> => ipcRenderer.invoke(IPC.projectRename, id, name),
  moveProject: (id: string, beforeId: string | null): Promise<void> => ipcRenderer.invoke(IPC.projectMove, id, beforeId),
  selectProject: (id: string): Promise<void> => ipcRenderer.invoke(IPC.projectSelect, id),
  addTab: (projectId: string, shell?: TerminalShell): Promise<string | null> => ipcRenderer.invoke(IPC.tabAdd, projectId, shell),
  closeTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.tabClose, tabId),
  selectTab: (tabId: string): Promise<void> => ipcRenderer.invoke(IPC.tabSelect, tabId),
  renameTab: (tabId: string, title: string): Promise<void> => ipcRenderer.invoke(IPC.tabRename, tabId, title),
  moveTab: (tabId: string, beforeId: string | null): Promise<void> => ipcRenderer.invoke(IPC.tabMove, tabId, beforeId),
  setTabShell: (tabId: string, shell: TerminalShell): Promise<void> => ipcRenderer.invoke(IPC.tabShell, tabId, shell),
  ptyOpen: (tabId: string, cols: number, rows: number): Promise<PtyInfo & { buffer: string }> => ipcRenderer.invoke(IPC.ptyOpen, tabId, cols, rows),
  ptyWrite: (tabId: string, data: string): void => ipcRenderer.send(IPC.ptyWrite, tabId, data),
  ptyResize: (tabId: string, cols: number, rows: number): void => ipcRenderer.send(IPC.ptyResize, tabId, cols, rows),
  shells: (): Promise<ShellOption[]> => ipcRenderer.invoke(IPC.shells),
  getSettings: (): Promise<Settings> => ipcRenderer.invoke(IPC.settingsGet),
  setSettings: (patch: Partial<Settings>): Promise<{ settings: Settings; error?: string }> => ipcRenderer.invoke(IPC.settingsSet, patch),
  windowMode: (): Promise<WindowMode> => ipcRenderer.invoke(IPC.windowMode),
  toggleMode: (): Promise<WindowMode> => ipcRenderer.invoke(IPC.windowToggleMode),
  hideWindow: (): Promise<void> => ipcRenderer.invoke(IPC.windowHide),
  setDropdownHeight: (percent: number, save: boolean): Promise<void> => ipcRenderer.invoke(IPC.windowDropdownHeight, percent, save),
  updateState: (): Promise<UpdateState> => ipcRenderer.invoke(IPC.updateGet),
  checkUpdate: (): Promise<UpdateState> => ipcRenderer.invoke(IPC.updateCheck),
  applyUpdate: (): Promise<void> => ipcRenderer.invoke(IPC.updateApply),
  branch: (projectId: string): Promise<BranchInfo | null> => ipcRenderer.invoke(IPC.branch, projectId),
  notifyDone: (tabId: string, title: string, body: string): Promise<void> => ipcRenderer.invoke(IPC.notifyDone, tabId, title, body),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke(IPC.openExternal, url),
  saveService: (projectId, def) => ipcRenderer.invoke(IPC.serviceSave, projectId, def),
  removeService: (id) => ipcRenderer.invoke(IPC.serviceRemove, id),
  startService: (id) => ipcRenderer.invoke(IPC.serviceStart, id),
  stopService: (id) => ipcRenderer.invoke(IPC.serviceStop, id),
  restartService: (id) => ipcRenderer.invoke(IPC.serviceRestart, id),
  serviceStates: () => ipcRenderer.invoke(IPC.serviceStates),
  serviceBuffer: (id) => ipcRenderer.invoke(IPC.serviceBuffer, id),
  serviceInput: (id, data) => ipcRenderer.send(IPC.serviceInput, id, data),
  clearServiceAlert: (id) => ipcRenderer.invoke(IPC.serviceClearAlert, id),
  freeServicePort: (id) => ipcRenderer.invoke(IPC.serviceFreePort, id),
  openServices: (projectId) => ipcRenderer.invoke(IPC.servicesOpen, projectId),
  mcpInfo: () => ipcRenderer.invoke(IPC.mcpInfo),
  mcpLog: () => ipcRenderer.invoke(IPC.mcpLog),
  sshHosts: () => ipcRenderer.invoke(IPC.sshHosts),
  sshOpen: (projectId, alias) => ipcRenderer.invoke(IPC.sshOpen, projectId, alias),
  sshSaveHost: (def, previousAlias) => ipcRenderer.invoke(IPC.sshSaveHost, def, previousAlias),
  sshRemoveHost: (alias) => ipcRenderer.invoke(IPC.sshRemoveHost, alias),
  sshSetTag: (alias, tag) => ipcRenderer.invoke(IPC.sshSetTag, alias, tag),
  onServiceState: (cb) => on(IPC.serviceState, cb),
  onServiceCleared: (cb) => on(IPC.serviceCleared, cb),
  onWindowEnter: (cb) => on(IPC.windowEnter, cb),
  onWindowLeave: (cb) => on(IPC.windowLeave, cb),
  windowPainted: () => ipcRenderer.send(IPC.windowPainted),
  windowLeft: () => ipcRenderer.send(IPC.windowLeft),
  onMcpLogged: (cb) => on(IPC.mcpLogged, cb),

  onPtyData: (cb: (tabId: string, data: string) => void): Off => on(IPC.ptyData, cb),
  onPtyExit: (cb: (tabId: string, code: number) => void): Off => on(IPC.ptyExit, cb),
  onState: (cb: (state: AppState) => void): Off => on(IPC.stateChanged, cb),
  onSettings: (cb: (s: Settings) => void): Off => on(IPC.settingsChanged, cb),
  onUpdate: (cb: (s: UpdateState) => void): Off => on(IPC.updateState, cb),
  onWindowShown: (cb: (shown: boolean) => void): Off => on(IPC.windowShown, cb),
  onMode: (cb: (mode: WindowMode) => void): Off => on(IPC.modeChanged, cb),
  onNavigate: (cb: (tabId: string) => void): Off => on(IPC.navigate, cb),
  onOpenSettings: (cb: () => void): Off => on(IPC.openSettings, cb),
}

contextBridge.exposeInMainWorld('api', api)
