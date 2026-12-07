import { app, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, shell, Tray } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { effectiveKeymap, THEME_BG, toAccelerator, type Settings } from '@shared/keymap'
import { IPC, type AppInfo, type TerminalShell, type WindowMode } from '@shared/types'
import { SettingsStore } from './settings'
import { ProjectStore } from './store'
import { availableShells, PtyManager } from './pty'
import { AppWindow, resolvedTheme } from './window'
import { Updater } from './updater'
import { Notifier } from './notify'
import { branchOf } from './git'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const isMac = process.platform === 'darwin'

// Windows 로그인 자동 실행(레지스트리 Run 키)은 작업 폴더를 C:\Windows\System32로 띄운다. 바로가기와 같게 설치 폴더로 맞춘다
// (그 폴더에 cmd.exe가 있어 node-pty가 이름만 받은 셸을 못 찾은 적이 있다)
if (process.platform === 'win32' && app.isPackaged && process.argv.includes('--hidden')) process.chdir(join(process.execPath, '..'))
// Windows 창 가림 계산을 끈다. 켜 두면 포커스가 오갈 때마다 다시 그리기를 멈췄다 시작해 0.7~1.4초 멈췄다 (이전 앱에서 잰 것).
// disable-features를 다른 곳에서 또 넣으면 앞 값을 덮으므로 한 줄에 쉼표로 모은다
if (process.platform === 'win32') app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

// 개발 실행은 데이터 폴더를 따로 쓴다. 설치판(이전 에이전트 앱 포함)과 settings.json이 같은 자리라 섞이지 않게, 함께 켤 수 있게
// WT_USER_DATA가 있으면 그 폴더 (테스트·데모가 임시 데이터로 띄울 때)
if (process.env.WT_USER_DATA) app.setPath('userData', process.env.WT_USER_DATA)
else if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'whenterminal-dev'))

/** 아이콘 파일: 개발 실행은 저장소의 resources, 패키징한 앱은 Resources (extraResources) */
const resource = (...p: string[]): string => (app.isPackaged ? join(process.resourcesPath, ...p) : join(app.getAppPath(), 'resources', ...p))

let settingsStore: SettingsStore
let store: ProjectStore
let ptys: PtyManager
let appWindow: AppWindow
let updater: Updater
let notifier: Notifier
let tray: Tray | null = null
let activeHotkey: string | null = null

const send = (channel: string, ...args: unknown[]): void => {
  const win = appWindow?.win
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

/** 전역 호출 키 등록. 실패하면 이전 키를 되살리고 이유를 돌려준다 */
function registerSummon(s: Settings): string | undefined {
  const binding = effectiveKeymap(s.keymap).summon
  const previous = activeHotkey
  if (activeHotkey) globalShortcut.unregister(activeHotkey)
  activeHotkey = null
  if (!binding) return undefined
  const acc = toAccelerator(binding)
  try {
    if (globalShortcut.register(acc, () => appWindow.toggle())) {
      activeHotkey = acc
      return undefined
    }
  } catch {
    // 형식이 잘못된 키
  }
  if (previous && globalShortcut.register(previous, () => appWindow.toggle())) activeHotkey = previous
  return `${binding} 키를 등록하지 못했어요. 다른 앱이나 시스템이 쓰고 있을 수 있어요`
}

/** 로그인할 때 자동 실행. 개발 실행에서는 Electron 실행 파일이 등록되므로 패키징한 앱에서만 */
function applyLoginItem(s: Settings): string | undefined {
  if (!app.isPackaged) return undefined
  app.setLoginItemSettings({ openAtLogin: s.openAtLogin, args: ['--hidden'] })
  if (isMac && s.openAtLogin && app.getLoginItemSettings().status === 'requires-approval') {
    return '시스템 설정 > 일반 > 로그인 항목에서 WHENTERMINAL을 허용해 주세요'
  }
  return undefined
}

function applyTheme(s: Settings): void {
  nativeTheme.themeSource = s.theme === 'system' ? 'system' : s.theme === 'fog-dark' ? 'dark' : 'light'
  appWindow?.setBackground(THEME_BG[resolvedTheme(s)])
}

function trayImage(): Electron.NativeImage {
  // 같은 폴더의 @1.25x·@1.5x·@2x를 Electron이 배율에 맞춰 고른다
  const img = nativeImage.createFromPath(resource('tray', isMac ? 'trayTemplate.png' : 'tray.png'))
  if (isMac) img.setTemplateImage(true)
  return img
}

function createTray(): void {
  tray = new Tray(trayImage())
  tray.setToolTip('WHENTERMINAL')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open', click: () => appWindow.show() },
      { label: 'Settings…', click: () => openSettings() },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  )
  tray.on('click', () => appWindow.toggle())
}

function openSettings(): void {
  appWindow.show()
  send(IPC.openSettings)
}

/** macOS 메뉴 막대: Edit 메뉴가 없으면 ⌘C/V가 죽는다. 앱 단축키는 Ctrl 기반이라 겹치지 않는다 */
function buildMacMenu(): Menu {
  return Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Command+,', click: openSettings },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ])
}

/** 알림을 눌렀다: 창을 열고 그 탭으로 */
function navigateToTab(tabId: string): void {
  store.selectTab(tabId)
  appWindow.show()
  send(IPC.navigate, tabId)
}

function wireIpc(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({ platform: process.platform, version: app.getVersion(), dev: !app.isPackaged }))
  ipcMain.handle(IPC.stateGet, () => store.get())

  ipcMain.handle(IPC.projectAdd, async () => {
    const win = appWindow.win
    const res = win ? await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Add project' }) : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (res.canceled || !res.filePaths[0]) return null
    const p = store.addProject(res.filePaths[0])
    // 새 프로젝트는 셸 탭 하나로 시작
    if (p.tabs.length === 0) store.addTab(p.id)
    return p.id
  })
  ipcMain.handle(IPC.projectRemove, (_e, id: string) => {
    for (const tabId of store.removeProject(id)) ptys.close(tabId)
  })
  ipcMain.handle(IPC.projectRename, (_e, id: string, name: string) => store.renameProject(id, name))
  ipcMain.handle(IPC.projectMove, (_e, id: string, beforeId: string | null) => store.moveProject(id, beforeId))
  ipcMain.handle(IPC.projectSelect, (_e, id: string) => store.select(id))

  ipcMain.handle(IPC.tabAdd, (_e, projectId: string, shell?: TerminalShell) => store.addTab(projectId, shell)?.id ?? null)
  ipcMain.handle(IPC.tabClose, (_e, tabId: string) => {
    ptys.close(tabId)
    store.closeTab(tabId)
  })
  ipcMain.handle(IPC.tabSelect, (_e, tabId: string) => store.selectTab(tabId))
  ipcMain.handle(IPC.tabRename, (_e, tabId: string, title: string) => store.renameTab(tabId, title))
  ipcMain.handle(IPC.tabMove, (_e, tabId: string, beforeId: string | null) => store.moveTab(tabId, beforeId))
  ipcMain.handle(IPC.tabShell, (_e, tabId: string, shell: TerminalShell) => {
    // 지금 셸을 끝낸다. 렌더러가 화면을 비우고 다시 열면 고른 셸로 뜬다
    ptys.close(tabId)
    store.setTabShell(tabId, shell)
    // 고른 셸은 다음 탭의 기본값도 된다
    const s = settingsStore.set({ terminalShell: shell })
    send(IPC.settingsChanged, s)
  })

  ipcMain.handle(IPC.ptyOpen, (_e, tabId: string, cols: number, rows: number) => {
    const p = store.projectOfTab(tabId)
    const tab = p?.tabs.find((t) => t.id === tabId)
    if (!p || !tab) throw new Error('탭을 찾지 못했어요')
    return ptys.open(tabId, p.path, cols, rows, tab.shell ?? settingsStore.get().terminalShell)
  })
  ipcMain.on(IPC.ptyWrite, (_e, tabId: string, data: string) => ptys.write(tabId, data))
  ipcMain.on(IPC.ptyResize, (_e, tabId: string, cols: number, rows: number) => ptys.resize(tabId, cols, rows))
  ipcMain.handle(IPC.shells, () => availableShells())

  ipcMain.handle(IPC.settingsGet, () => settingsStore.get())
  ipcMain.handle(IPC.settingsSet, (_e, patch: Partial<Settings>) => {
    const before = settingsStore.get()
    let s = settingsStore.set(patch)
    let error: string | undefined
    if (effectiveKeymap(before.keymap).summon !== effectiveKeymap(s.keymap).summon) {
      error = registerSummon(s)
      // 등록하지 못한 키는 저장하지 않는다
      if (error) s = settingsStore.set({ keymap: { ...s.keymap, summon: effectiveKeymap(before.keymap).summon } })
    }
    if (before.openAtLogin !== s.openAtLogin) error ??= applyLoginItem(s)
    if (before.theme !== s.theme) applyTheme(s)
    if (before.hideTaskbar !== s.hideTaskbar) appWindow.applyMode()
    if (before.dropdownWidth !== s.dropdownWidth || before.dropdownHeight !== s.dropdownHeight) appWindow.relayoutDropdown()
    send(IPC.settingsChanged, s)
    return { settings: s, error }
  })

  ipcMain.handle(IPC.windowMode, () => appWindow.mode)
  ipcMain.handle(IPC.windowToggleMode, (): WindowMode => {
    appWindow.setMode(appWindow.mode === 'dropdown' ? 'window' : 'dropdown')
    return appWindow.mode
  })
  ipcMain.handle(IPC.windowHide, () => appWindow.hide())
  ipcMain.handle(IPC.windowDropdownHeight, (_e, percent: number, save: boolean) => {
    if (save) {
      appWindow.setDropdownHeight(null)
      const s = settingsStore.set({ dropdownHeight: percent })
      appWindow.relayoutDropdown()
      send(IPC.settingsChanged, s)
    } else appWindow.setDropdownHeight(percent)
  })

  ipcMain.handle(IPC.updateGet, () => updater.get())
  ipcMain.handle(IPC.updateCheck, () => updater.check())
  ipcMain.handle(IPC.updateApply, () => updater.apply())

  ipcMain.handle(IPC.branch, async (_e, projectId: string) => {
    const p = store.project(projectId)
    return p ? branchOf(p.path) : null
  })
  ipcMain.handle(IPC.notifyDone, (_e, tabId: string, title: string, body: string) => notifier.commandDone(tabId, title, body))
  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
}

function bootstrap(): void {
  settingsStore = new SettingsStore()
  store = new ProjectStore((state) => send(IPC.stateChanged, state))
  ptys = new PtyManager(
    (tabId, data) => send(IPC.ptyData, tabId, data),
    (tabId, code) => send(IPC.ptyExit, tabId, code),
  )
  appWindow = new AppWindow(() => settingsStore.get(), join(__dirname, '../preload/index.cjs'), join(__dirname, '../renderer/index.html'), resource('icon.png'))
  updater = new Updater(
    (state) => send(IPC.updateState, state),
    () => (appWindow.quitting = true),
  )
  notifier = new Notifier(() => appWindow.win, () => settingsStore.get().notifyDone, navigateToTab)

  wireIpc()
  Menu.setApplicationMenu(isMac ? buildMacMenu() : null)
  applyTheme(settingsStore.get())
  nativeTheme.on('updated', () => appWindow.setBackground(THEME_BG[resolvedTheme(settingsStore.get())]))
  appWindow.create(process.argv.includes('--hidden') || (isMac && app.getLoginItemSettings().wasOpenedAtLogin))
  createTray()
  updater.start()
  const err = registerSummon(settingsStore.get())
  if (err) console.warn(err)
  applyLoginItem(settingsStore.get())

  app.on('before-quit', () => {
    appWindow.quitting = true
    updater.stop()
    ptys.closeAll()
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  // 상주형: 창을 닫아도 트레이에 남는다
  app.on('window-all-closed', () => {})
  // macOS: Dock 아이콘을 누르면 숨긴 창을 다시 연다
  app.on('activate', () => appWindow.show())
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => appWindow?.show())
  void app.whenReady().then(bootstrap)
}
