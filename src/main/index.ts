import { app, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, shell, Tray } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { effectiveKeymap, THEME_BG, toAccelerator, type Settings } from '@shared/keymap'
import { IPC, serviceTermId, type AppInfo, type McpInfo, type McpLogEntry, type Project, type ServiceDef, type ServiceStatus, type SshHostDef, type TerminalShell, type WindowMode } from '@shared/types'
import { SettingsStore } from './settings'
import { ProjectStore, sanitizeHost, sanitizeService } from './store'
import { availableShells, PtyManager } from './pty'
import { AppWindow, resolvedTheme } from './window'
import { Updater } from './updater'
import { Notifier } from './notify'
import { branchOf } from './git'
import { ServiceManager } from './services'
import { Bridge, type Query } from './bridge'
import { agentRoutes } from './agent-tools'
import { hostLine, listHosts, sshArgs, sshExecutable } from './ssh'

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
let services: ServiceManager
let bridge: Bridge
let tray: Tray | null = null
/** MCP 쓰기 기록 (최근 200개, 메모리에만) */
const mcpLog: McpLogEntry[] = []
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

/** 서비스 알림을 눌렀다: 그 프로젝트의 서비스 탭으로 */
function navigateToService(serviceId: string): void {
  const p = store.projectOfService(serviceId)
  const tabId = p && store.openServicesTab(p.id)
  if (tabId) navigateToTab(tabId)
}

// ── MCP 통로의 읽기 길 ──

/** 이름(대소문자 무시) 또는 id로 프로젝트 */
function findProject(key: string | undefined): Project | undefined {
  if (!key) return undefined
  const k = key.toLowerCase()
  // id·이름, 또는 폴더 경로
  const found = store.get().projects.find((p) => p.id === key || p.name.toLowerCase() === k) ?? store.projectByPath(key)
  if (!found) throw new Error(`프로젝트를 찾지 못했어요: ${key}`)
  return found
}

function findService(key: string | undefined, project: string | undefined): { def: ServiceDef; project: Project } {
  if (!key) throw new Error('service가 필요해요')
  const scope = project ? [findProject(project)!] : store.get().projects
  const k = key.toLowerCase()
  const hits = scope.flatMap((p) => p.services.filter((s) => s.id === key || s.name.toLowerCase() === k).map((def) => ({ def, project: p })))
  if (hits.length === 0) throw new Error(`서비스를 찾지 못했어요: ${key}`)
  if (hits.length > 1) throw new Error(`같은 이름의 서비스가 여러 프로젝트에 있어요 (${hits.map((h) => h.project.name).join(', ')}). project를 주세요`)
  return hits[0]
}

const sshHostList = (): ReturnType<typeof listHosts> => listHosts(store.get().sshHosts, store.get().sshTags)

/** 탭의 셸을 띄운다 (떠 있으면 그대로). SSH 탭은 시스템 ssh. 화면(ptyOpen)과 MCP(run_command)가 같이 쓴다 */
function openTabPty(tabId: string, cols: number, rows: number): ReturnType<PtyManager['open']> {
  const p = store.projectOfTab(tabId)
  const tab = p?.tabs.find((t) => t.id === tabId)
  if (!p || !tab) throw new Error('탭을 찾지 못했어요')
  if (tab.kind === 'ssh') {
    const host = sshHostList().find((h) => h.alias === tab.host)
    if (!host) throw new Error(`SSH 호스트 ${tab.host}를 찾지 못했어요. ~/.ssh/config나 설정 SSH를 확인하세요`)
    const exe = sshExecutable()
    if (!exe) throw new Error('ssh를 찾지 못했어요. Windows는 설정 > 앱 > 선택적 기능에서 OpenSSH 클라이언트를 켜 주세요')
    return ptys.openSsh(tabId, host.alias, exe, sshArgs(host), cols, rows)
  }
  return ptys.open(tabId, p.path, cols, rows, tab.shell ?? settingsStore.get().terminalShell)
}

function logMcp(entry: McpLogEntry): void {
  mcpLog.push(entry)
  if (mcpLog.length > 200) mcpLog.shift()
  send(IPC.mcpLogged, entry)
}

const num = (v: string | undefined, fallback: number, max: number): number => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback
}
const cursor = (v: string | undefined): number | undefined => (v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined)

const bridgeRoutes: Record<string, (q: Query) => unknown> = {
  '/projects': () =>
    store.get().projects.map((p) => ({
      id: p.id,
      name: p.name,
      path: p.path,
      active: p.id === store.get().activeProject,
      tabs: p.tabs.filter((t) => t.kind === 'shell').length,
      services: p.services.length,
    })),
  '/tabs': (q) => {
    const only = findProject(q.project)
    return store
      .get()
      .projects.filter((p) => !only || p.id === only.id)
      .flatMap((p) =>
        p.tabs
          .filter((t) => t.kind === 'shell' || t.kind === 'ssh')
          .map((t) => {
            const info = ptys.info(t.id)
            return {
              id: t.id,
              kind: t.kind,
              project: p.name,
              projectId: p.id,
              title: t.title ?? (t.kind === 'ssh' ? `ssh ${t.host}` : (info?.shell ?? 'shell')),
              shell: info?.shell ?? null,
              ...(t.kind === 'ssh' ? { host: t.host, tag: store.get().sshTags[t.host ?? ''] ?? null } : { cwd: p.path }),
              alive: !!info,
              openedByMcp: t.by === 'mcp',
              humanTypedSecondsAgo: Number.isFinite(ptys.sinceHuman(t.id)) ? Math.round(ptys.sinceHuman(t.id) / 1000) : null,
              active: p.activeTab === t.id && store.get().activeProject === p.id,
            }
          }),
      )
  },
  '/tab': (q) => {
    const p = q.id ? store.projectOfTab(q.id) : undefined
    const tab = p?.tabs.find((t) => t.id === q.id && (t.kind === 'shell' || t.kind === 'ssh'))
    if (!p || !tab) throw new Error(`셸 탭을 찾지 못했어요: ${q.id ?? ''}. list_tabs로 id를 확인하세요`)
    const r = ptys.read(tab.id, num(q.lines, 100, 2000), cursor(q.since))
    if (!r) return { tab: tab.id, project: p.name, alive: false, lines: [], note: '셸이 아직 떠 있지 않아요. 사용자가 그 탭을 열면 떠요' }
    return { tab: tab.id, project: p.name, alive: true, ...r }
  },
  '/services': (q) => {
    const only = findProject(q.project)
    return store
      .get()
      .projects.filter((p) => !only || p.id === only.id)
      .flatMap((p) =>
        p.services.map((s) => {
          const st = services.state(s.id, p.id)
          const name = (id: string): string => p.services.find((x) => x.id === id)?.name ?? id
          return {
            id: s.id,
            project: p.name,
            name: s.name,
            cmd: s.cmd,
            cwd: s.cwd ?? null,
            port: s.port ?? null,
            restart: s.restart,
            errorPattern: s.errorPattern ?? null,
            after: (s.after ?? []).filter((id) => p.services.some((x) => x.id === id)).map(name),
            status: st.status,
            waitingFor: st.waiting?.map(name) ?? null,
            portBusy: st.portBusy ?? null,
            pid: st.pid ?? null,
            restarts: st.restarts,
            exitCode: st.exitCode ?? null,
            alert: st.alert ?? null,
            runningSince: st.since ? new Date(st.since).toISOString() : null,
          }
        }),
      )
  },
  '/ssh-hosts': () => sshHostList().map((h) => ({ alias: h.alias, source: h.source, tag: h.tag ?? null })),
  // 기다리기 (읽기 도구라 설정 mcpWrite와 상관없다). 제한 시간은 초, 최대 600
  '/wait-service': async (q) => {
    const { def, project } = findService(q.id, q.project)
    const target = (q.status ?? 'running') as ServiceStatus
    if (!['running', 'stopped', 'crashed'].includes(target)) throw new Error('status는 running·stopped·crashed 중 하나예요')
    const r = await services.waitStatus(def.id, target, num(q.timeout, 60, 600) * 1000)
    const st = r.state
    return { service: def.id, name: def.name, project: project.name, reached: r.reached, status: st.status, waitedMs: r.waitedMs, ...(r.reason ? { reason: r.reason } : {}), portBusy: st.portBusy ?? null, exitCode: st.exitCode ?? null, alert: st.alert ?? null }
  },
  '/wait-log': async (q) => {
    const { def, project } = findService(q.id, q.project)
    if (!q.pattern) throw new Error('pattern이 필요해요')
    let re: RegExp
    try {
      re = new RegExp(q.pattern, 'i')
    } catch {
      throw new Error(`pattern이 정규식이 아니에요: ${q.pattern}`)
    }
    const r = await services.waitLog(def.id, re, cursor(q.since), num(q.timeout, 60, 600) * 1000)
    return { service: def.id, name: def.name, project: project.name, ...r }
  },
  '/service-logs': (q) => {
    const { def, project } = findService(q.id, q.project)
    return { service: def.id, name: def.name, project: project.name, status: services.state(def.id).status, ...services.read(def.id, num(q.lines, 200, 5000), cursor(q.since), q.grep || undefined) }
  },
}

/** 설정 MCP 화면의 등록 명령. whendesk와 같은 꼴: 앱 실행 파일을 ELECTRON_RUN_AS_NODE=1로, 데이터 폴더는 환경 변수로
 * (--env 바로 뒤에 서버 이름이 오면 env 값으로 읽히므로 --transport를 사이에 둔다) */
function mcpInfo(): McpInfo {
  const server = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked', 'out', 'mcp', 'server.cjs') : join(app.getAppPath(), 'out', 'mcp', 'server.cjs')
  const quote = (v: string): string => `"${v.replace(/"/g, '\\"')}"`
  const env = [`ELECTRON_RUN_AS_NODE=1`, `WHENTERMINAL_DATA_DIR=${app.getPath('userData')}`].map(quote).join(' ')
  return {
    port: bridge?.port ?? null,
    command: `claude mcp add --scope user --env ${env} --transport stdio whenterminal ${quote(process.execPath)} ${quote(server)}`,
    ready: existsSync(server),
  }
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
    for (const s of store.project(id)?.services ?? []) services.forget(s.id)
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

  ipcMain.handle(IPC.ptyOpen, (_e, tabId: string, cols: number, rows: number) => openTabPty(tabId, cols, rows))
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
  ipcMain.handle(IPC.notifyDone, (_e, tabId: string, title: string, body: string) => {
    if (settingsStore.get().notifyDone) notifier.show(`tab:${tabId}`, title, body, () => navigateToTab(tabId))
  })

  ipcMain.handle(IPC.serviceSave, (_e, projectId: string, raw: unknown) => {
    const def = sanitizeService(raw)
    if (!def) throw new Error('이름과 명령이 필요해요')
    store.saveService(projectId, def)
    return def.id
  })
  ipcMain.handle(IPC.serviceRemove, (_e, id: string) => {
    services.forget(id)
    store.removeService(id)
  })
  ipcMain.handle(IPC.serviceStart, (_e, id: string) => services.start(id))
  ipcMain.handle(IPC.serviceStop, (_e, id: string) => services.stop(id))
  ipcMain.handle(IPC.serviceRestart, (_e, id: string) => services.restart(id))
  ipcMain.handle(IPC.serviceStates, () => services.list())
  ipcMain.handle(IPC.serviceBuffer, (_e, id: string) => services.buffer(id))
  ipcMain.on(IPC.serviceInput, (_e, id: string, data: string) => services.input(id, data))
  ipcMain.handle(IPC.serviceClearAlert, (_e, id: string) => services.clearAlert(id))
  ipcMain.handle(IPC.serviceFreePort, (_e, id: string) => services.freePort(id))
  ipcMain.handle(IPC.servicesOpen, (_e, projectId: string) => store.openServicesTab(projectId))
  ipcMain.handle(IPC.mcpInfo, () => mcpInfo())
  ipcMain.handle(IPC.mcpLog, () => mcpLog)
  ipcMain.handle(IPC.sshHosts, () => sshHostList().map((h) => ({ ...h, line: hostLine(h) })))
  ipcMain.handle(IPC.sshOpen, (_e, projectId: string, alias: string) => store.addSshTab(projectId, alias)?.id ?? null)
  ipcMain.handle(IPC.sshSaveHost, (_e, raw: unknown, previousAlias?: string) => {
    const def = sanitizeHost(raw)
    if (!def) throw new Error('별칭(글자·숫자·._@-)과 호스트 주소가 필요해요')
    store.saveSshHost(def, previousAlias)
  })
  ipcMain.handle(IPC.sshRemoveHost, (_e, alias: string) => store.removeSshHost(alias))
  ipcMain.handle(IPC.sshSetTag, (_e, alias: string, tag: string) => store.setSshTag(alias, tag))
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
    () => ({ enabled: settingsStore.get().shellIntegration, dir: join(app.getPath('userData'), 'shell-integration') }),
  )
  appWindow = new AppWindow(() => settingsStore.get(), join(__dirname, '../preload/index.cjs'), join(__dirname, '../renderer/index.html'), resource('icon.png'))
  updater = new Updater(
    (state) => send(IPC.updateState, state),
    () => (appWindow.quitting = true),
  )
  notifier = new Notifier(() => appWindow.win)
  services = new ServiceManager(
    store,
    (state) => send(IPC.serviceState, state),
    // 화면 출력은 셸과 같은 길로 (xterm id만 svc:로 구분)
    (id, data) => send(IPC.ptyData, serviceTermId(id), data),
    (id, title, body) => {
      if (!settingsStore.get().notifyServices) return
      const p = store.projectOfService(id)
      notifier.show(`svc:${id}`, p ? `${title} · ${p.name}` : title, body, () => navigateToService(id))
    },
    () => settingsStore.get().serviceAlertWarnings,
    (id) => send(IPC.serviceCleared, id),
  )
  bridge = new Bridge(
    join(app.getPath('userData'), 'bridge.json'),
    bridgeRoutes,
    agentRoutes({
      store,
      ptys,
      services,
      settings: () => settingsStore.get(),
      ensurePty: (tabId) => void openTabPty(tabId, 120, 30),
      findProject,
      findService,
      log: logMcp,
    }),
  )
  void bridge.start()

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
  services.autostart()

  app.on('before-quit', () => {
    appWindow.quitting = true
    updater.stop()
    bridge.stop()
    services.stopAll()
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
