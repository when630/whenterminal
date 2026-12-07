import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell, type IpcMainEvent, type Rectangle } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { THEME_BG, type Settings } from '@shared/keymap'
import { IPC, type WindowMode } from '@shared/types'

// 앱 창 하나를 두 모양으로 쓴다.
// - 드롭다운: 커서가 있는 화면의 위쪽 가운데에 붙어 내려온다(폭·높이는 화면의 %). 늘 위, 옮기기·가장자리 크기 조절 없음(높이는 렌더러 손잡이로)
// - 일반 창: 보통 창. 위치·크기는 userData/window.json에 기억한다
// Windows는 제목 표시줄 없는 창(머리 오른쪽 끝의 ×는 렌더러가 그린다), macOS는 제목 표시줄을 숨기고 신호등만 머리 왼쪽에

const isMac = process.platform === 'darwin'
/** 머리 높이 44px의 세로 가운데 (신호등 12px) */
const LIGHTS = { x: 16, y: 16 }

export function resolvedTheme(s: Settings): 'fog' | 'fog-dark' {
  if (s.theme === 'system') return nativeTheme.shouldUseDarkColors ? 'fog-dark' : 'fog'
  return s.theme
}

export class AppWindow {
  win: BrowserWindow | null = null
  mode: WindowMode
  /** 앱을 끝내는 중 (창 닫기를 숨기기로 바꾸지 않는다) */
  quitting = false
  private readonly boundsFile = join(app.getPath('userData'), 'window.json')
  private normalBounds: Rectangle | null = null

  constructor(
    private readonly settings: () => Settings,
    private readonly preload: string,
    private readonly rendererHtml: string,
    private readonly iconPath: string,
  ) {
    this.mode = settings().startMode
    try {
      if (existsSync(this.boundsFile)) this.normalBounds = JSON.parse(readFileSync(this.boundsFile, 'utf8')).bounds ?? null
    } catch {
      this.normalBounds = null
    }
  }

  create(startHidden: boolean): BrowserWindow {
    const s = this.settings()
    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 560,
      minHeight: 320,
      show: false,
      title: 'WHENTERMINAL',
      backgroundColor: THEME_BG[resolvedTheme(s)],
      icon: this.iconPath,
      autoHideMenuBar: true,
      frame: isMac,
      ...(isMac ? { titleBarStyle: 'hidden' as const, trafficLightPosition: LIGHTS } : {}),
      skipTaskbar: this.skipTaskbar(),
      webPreferences: {
        preload: this.preload,
        sandbox: true,
        contextIsolation: true,
        spellcheck: false,
        // 숨기거나 최소화해도 그리기를 멈추지 않는다 (기본값이면 다시 열 때 바탕색만 보이는 시간이 생긴다).
        // 숨은 동안 도는 것은 렌더러가 windowShown을 받아 스스로 멈춘다 (window-shown.ts)
        backgroundThrottling: false,
      },
    })
    this.win = win
    this.applyMode()

    const sendShown = (shown: boolean): void => win.webContents.send(IPC.windowShown, shown)
    win.on('hide', () => sendShown(false))
    win.on('minimize', () => {
      sendShown(false)
      // 작업 표시줄 버튼이 없으면 최소화한 창이 화면 구석 막대로 남으므로 트레이로 숨긴다
      if (!isMac && this.skipTaskbar() && win.isVisible()) win.hide()
    })
    win.on('show', () => sendShown(!win.isMinimized()))
    win.on('restore', () => sendShown(win.isVisible()))
    win.webContents.on('did-finish-load', () => sendShown(win.isVisible() && !win.isMinimized()))
    win.once('ready-to-show', () => {
      if (!startHidden) this.show()
    })
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault()
        this.hide()
      }
    })
    const remember = (): void => {
      if (this.mode !== 'window' || win.isMaximized() || win.isFullScreen() || win.isMinimized()) return
      this.normalBounds = win.getBounds()
      try {
        writeFileSync(this.boundsFile, JSON.stringify({ bounds: this.normalBounds }))
      } catch {
        // 못 저장해도 된다
      }
    }
    win.on('moved', remember)
    win.on('resized', remember)

    // 링크는 앱 창 안에서 열지 않고 http(s)만 외부 브라우저로
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (e, url) => {
      if (url !== win.webContents.getURL() && !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\0')) e.preventDefault()
    })
    // 전체 화면은 F11 고정
    win.webContents.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'F11' && !input.control && !input.alt && !input.shift && !input.meta) {
        win.setFullScreen(!win.isFullScreen())
        e.preventDefault()
      }
      // 개발 중에만: 개발자 도구·새로 고침 (메뉴를 없앴으므로)
      if (process.env.ELECTRON_RENDERER_URL && input.control && input.shift && !input.alt) {
        if (input.code === 'KeyI') {
          win.webContents.toggleDevTools()
          e.preventDefault()
        }
        if (input.code === 'KeyR') {
          win.webContents.reload()
          e.preventDefault()
        }
      }
    })
    win.webContents.on('render-process-gone', (_e, d) => console.error('[renderer gone]', d.reason))
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
    else void win.loadFile(this.rendererHtml)
    return win
  }

  private skipTaskbar(): boolean {
    return !isMac && (this.settings().hideTaskbar || this.mode === 'dropdown')
  }

  /** 드롭다운 자리: 커서가 있는 화면의 작업 영역 위쪽 가운데 */
  private dropdownBounds(): Rectangle {
    const s = this.settings()
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const width = Math.round((area.width * s.dropdownWidth) / 100)
    const height = Math.round((area.height * (this.heightOverride ?? s.dropdownHeight)) / 100)
    return { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height }
  }

  /** 모양에 맞춰 창 속성·자리를 바꾼다 */
  applyMode(): void {
    const win = this.win
    if (!win) return
    const dropdown = this.mode === 'dropdown'
    if (win.isFullScreen()) win.setFullScreen(false)
    if (win.isMaximized() && dropdown) win.unmaximize()
    win.setAlwaysOnTop(dropdown)
    win.setResizable(!dropdown)
    win.setMovable(!dropdown)
    win.setSkipTaskbar(this.skipTaskbar())
    if (isMac) {
      win.setWindowButtonVisibility(!dropdown)
      win.setVisibleOnAllWorkspaces(dropdown, { visibleOnFullScreen: dropdown })
    }
    win.setOpacity(1)
    if (dropdown) win.setBounds(this.dropdownBounds())
    else if (this.normalBounds) win.setBounds(this.normalBounds)
    else {
      win.setBounds({ ...win.getBounds(), width: 1280, height: 800 })
      win.center()
    }
    win.webContents.send(IPC.modeChanged, this.mode)
  }

  setMode(mode: WindowMode): void {
    if (mode === this.mode) return
    // 일반 창의 자리를 기억해 두었다가 돌아올 때 쓴다 (옮기거나 크기를 바꾸지 않았어도)
    const win = this.win
    if (this.mode === 'window' && win && !win.isMaximized() && !win.isFullScreen() && !win.isMinimized()) this.normalBounds = win.getBounds()
    this.mode = mode
    this.applyMode()
    if (this.win?.isVisible()) this.win.focus()
  }

  /** 드롭다운 높이를 끄는 동안 (놓으면 설정에 저장하고 null) */
  private heightOverride: number | null = null

  /** 드롭다운 높이를 바꾼다 (렌더러 아래 손잡이). 끄는 동안은 설정에 쓰지 않는다 */
  setDropdownHeight(percent: number | null): void {
    this.heightOverride = percent
    if (this.mode === 'dropdown' && this.win) this.win.setBounds(this.dropdownBounds())
  }

  /** 드롭다운 크기 설정이 바뀌었을 때 */
  relayoutDropdown(): void {
    if (this.mode === 'dropdown' && this.win) this.win.setBounds(this.dropdownBounds())
  }

  /** 드롭다운이 사라지는 움직임 중 (끝나면 정말 숨긴다) */
  private leaving = false

  /** 렌더러의 답을 기다린다. 안 오면(그림이 멈춘 창 등) ms 뒤에 그냥 간다 */
  private waitFor(channel: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(t)
        ipcMain.removeListener(channel, handler)
        resolve()
      }
      const handler = (e: IpcMainEvent): void => {
        if (e.sender === this.win?.webContents) done()
      }
      const t = setTimeout(done, ms)
      ipcMain.on(channel, handler)
    })
  }

  /**
   * 보이기. 드롭다운은 whencommand처럼 창을 투명하게 띄운 뒤 렌더러가 첫 장면(위에서 내려오는 시작)을 그리면 보이게 해,
   * 움직임이 처음부터 보이고 빈 바탕이 번쩍이지 않게 한다. 사라지는 중에 부르면 그 자리에서 다시 내려온다
   */
  show(): void {
    const win = this.win
    if (!win) return
    if (isMac) app.show()
    if (win.isMinimized()) win.restore()
    const dropdown = this.mode === 'dropdown'
    const fresh = dropdown && !win.isVisible()
    this.leaving = false
    // 드롭다운은 열 때마다 커서가 있는 화면으로
    if (dropdown && fresh) win.setBounds(this.dropdownBounds())
    if (fresh) win.setOpacity(0)
    win.show()
    win.focus()
    if (!dropdown) return
    win.webContents.send(IPC.windowEnter)
    if (fresh)
      void this.waitFor(IPC.windowPainted, 150).then(() => {
        if (!this.win?.isDestroyed()) this.win?.setOpacity(1)
      })
  }

  /**
   * 창을 숨기고 포커스를 원래 쓰던 창(앱)에 돌려준다 (전역 키로 끄기·×·Alt+F4).
   * Windows는 숨기기만 하면 포커스를 가진 창이 없어지므로 먼저 blur해 바로 뒤 창을 활성화한다.
   * 작업 표시줄에서 뺀 창(드롭다운·hideTaskbar)은 blur만으로는 다음 창이 활성화되지 않아, 최소화한 뒤 숨긴다.
   * macOS는 앱을 숨겨 앞에 쓰던 앱으로 돌아간다
   */
  hide(): void {
    const win = this.win
    if (!win) return
    // 드롭다운: 렌더러가 짧게 올라가며 사라진 뒤에 숨긴다 (안전하게 400ms까지만 기다린다)
    if (this.mode === 'dropdown' && win.isVisible() && !win.isMinimized() && !this.quitting) {
      if (this.leaving) return
      this.leaving = true
      win.webContents.send(IPC.windowLeave)
      void this.waitFor(IPC.windowLeft, 400).then(() => {
        if (!this.leaving) return
        this.leaving = false
        this.hideNow()
      })
      return
    }
    this.hideNow()
  }

  private hideNow(): void {
    const win = this.win
    if (!win) return
    if (isMac) {
      win.hide()
      app.hide()
      return
    }
    if (this.skipTaskbar() && !win.isMinimized()) {
      win.minimize()
      win.hide()
      return
    }
    win.blur()
    win.hide()
  }

  toggle(): void {
    // 사라지는 중에 다시 누르면 그 자리에서 다시 내려온다
    if (this.leaving) return this.show()
    if (this.win?.isVisible() && this.win.isFocused() && !this.win.isMinimized()) this.hide()
    else this.show()
  }

  setBackground(color: string): void {
    this.win?.setBackgroundColor(color)
  }
}
