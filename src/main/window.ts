import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell, systemPreferences, type IpcMainEvent, type Rectangle } from 'electron'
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
/** 드롭다운 위쪽을 화면 위 바깥에 넣는 높이 (DIP): Windows 11 모서리 반지름 8 + 테두리 */
const TUCK = 10

/** 드롭다운 미끄러짐: 내려올 때는 빠르게 출발해 부드럽게 서고(--ease-out과 비슷), 올라갈 때는 천천히 출발해 빨라진다(빠른 퇴장) */
const SLIDE_IN_MS = 220
const SLIDE_OUT_MS = 160
/** 일반 창: 제자리에서 창 전체가 밝아지며 나타나고(안 내용은 렌더러가 조금 커지며), 사라질 때는 더 짧게 */
const FADE_IN_MS = 200
const FADE_OUT_MS = 150
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 4)
const easeIn = (t: number): number => t * t * t

/** OS의 움직임 줄이기 (모르면 움직인다) */
function reducedMotion(): boolean {
  try {
    return systemPreferences.getAnimationSettings().prefersReducedMotion
  } catch {
    return false
  }
}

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
    win.webContents.on('did-finish-load', () => {
      sendShown(win.isVisible() && !win.isMinimized())
      win.webContents.send(IPC.modeChanged, this.mode, this.tuck)
    })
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

  /** 드롭다운 위쪽을 화면 위 바깥에 넣은 높이 (렌더러가 그만큼 비운다, --dd-tuck) */
  private tuck = 0

  /**
   * 드롭다운 자리: 커서가 있는 화면의 작업 영역 위쪽 가운데.
   * Windows 11은 테 없는 창에도 네 모서리를 둥글게 하고 테두리를 그리는데, 화면 위에 붙은 판은 위 모서리·위 테두리가 필요 없다.
   * roundedCorners는 창을 만들 때만 정해져 일반 창(둥근 모서리)과 한 창으로 같이 쓸 수 없으므로, 위쪽 TUCK만큼을 화면 위 바깥에 둔다.
   * 작업 표시줄이 위에 있거나(그 위를 덮는다) 바로 위에 다른 모니터가 있으면(그쪽에 비친다) 넣지 않는다
   */
  private dropdownBounds(): Rectangle {
    const s = this.settings()
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    const width = Math.round((area.width * s.dropdownWidth) / 100)
    const height = Math.round((area.height * (this.heightOverride ?? s.dropdownHeight)) / 100)
    const b = { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height }
    const tuck = !isMac && area.y === display.bounds.y && !this.monitorAbove(b) ? TUCK : 0
    if (tuck !== this.tuck) {
      this.tuck = tuck
      this.win?.webContents.send(IPC.modeChanged, this.mode, tuck)
    }
    return { ...b, y: b.y - tuck, height: b.height + tuck }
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
    this.stopAnim()
    this.leaving = false
    win.setOpacity(1)
    if (dropdown) win.setBounds(this.dropdownBounds())
    else if (this.normalBounds) win.setBounds(this.normalBounds)
    else {
      win.setBounds({ ...win.getBounds(), width: 1280, height: 800 })
      win.center()
    }
    win.webContents.send(IPC.modeChanged, this.mode, this.tuck)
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
    const dropdown = this.mode === 'dropdown'
    // restore가 창을 보이게 만들 수 있으므로 숨어 있었는지는 그 전에 본다
    const hidden = !win.isVisible() || win.isMinimized()
    const wasLeaving = this.leaving
    const fresh = dropdown && hidden
    const motion = !reducedMotion()
    // 일반 창: 최소화에서 돌아오는 OS 애니메이션도 투명한 채로 지나가게 restore 전에
    if (!dropdown && hidden && motion) win.setOpacity(0)
    if (win.isMinimized()) win.restore()
    this.leaving = false
    if (!dropdown) {
      if (!motion) {
        this.stopAnim()
        win.setOpacity(1)
      }
      win.show()
      win.focus()
      // 이미 떠 있던 창이면 포커스만. 사라지는 중이었으면 지금 밝기에서 다시 밝아진다
      if (!motion || (!hidden && !wasLeaving)) return
      win.webContents.send(IPC.windowEnter, { slide: false })
      const go = (): void => this.fadeTo(1, FADE_IN_MS, easeOut)
      if (hidden) void this.waitFor(IPC.windowPainted, 120).then(() => this.mode === 'window' && !this.leaving && go())
      else go()
      return
    }
    // 드롭다운은 열 때마다 커서가 있는 화면으로
    const b = fresh ? this.dropdownBounds() : { ...this.dropdownBounds(), x: win.getBounds().x }
    const slide = this.canSlide(b)
    if (slide) {
      // 화면 위쪽 바깥에서 미끄러져 내려온다. 사라지는 중이었으면 지금 자리에서 다시 내려온다
      if (fresh) win.setBounds({ ...b, y: b.y - b.height })
      win.setOpacity(1)
      win.show()
      win.focus()
      win.webContents.send(IPC.windowEnter, { slide: true })
      const go = (): void => this.slideTo(b.x, b.y, SLIDE_IN_MS, easeOut)
      if (fresh) void this.waitFor(IPC.windowPainted, 120).then(() => this.mode === 'dropdown' && !this.leaving && go())
      else go()
      return
    }
    // 미끄러질 수 없으면(위에 다른 모니터·macOS·움직임 줄이기) 그 자리에서 나타난다 (렌더러 panel-in)
    this.stopAnim()
    if (fresh) win.setBounds(b)
    if (fresh) win.setOpacity(0)
    win.show()
    win.focus()
    win.webContents.send(IPC.windowEnter, { slide: false })
    if (fresh)
      void this.waitFor(IPC.windowPainted, 150).then(() => {
        if (!this.win?.isDestroyed()) this.win?.setOpacity(1)
      })
  }

  // ── 창 움직임: 드롭다운은 창 자리(미끄러짐), 일반 창은 창 밝기(setOpacity). 화면 내용은 다시 그리지 않아 부드럽다 ──

  private animTimer: ReturnType<typeof setInterval> | null = null

  /** 화면 위쪽 바깥에서 내려올 수 있는지: 바로 위에 다른 모니터가 있으면 창이 그 모니터에 비치므로 하지 않는다 */
  private canSlide(b: Rectangle): boolean {
    if (isMac || reducedMotion()) return false
    return !this.monitorAbove(b)
  }

  private monitorAbove(b: Rectangle): boolean {
    return screen.getAllDisplays().some((d) => d.bounds.y + d.bounds.height <= b.y + 1 && d.bounds.y < b.y && d.bounds.x < b.x + b.width && d.bounds.x + d.bounds.width > b.x)
  }

  private stopAnim(): void {
    if (this.animTimer) clearInterval(this.animTimer)
    this.animTimer = null
  }

  /** ms 동안 120Hz로 step(곡선 적용한 0~1)을 부른다. 새로 부르면 앞의 것은 그 자리에서 멈춘다 */
  private animate(ms: number, ease: (t: number) => number, step: (win: BrowserWindow, k: number) => void, done?: () => void): void {
    this.stopAnim()
    const start = Date.now()
    const tick = (): void => {
      if (!this.win || this.win.isDestroyed()) return this.stopAnim()
      const t = Math.min(1, (Date.now() - start) / ms)
      step(this.win, ease(t))
      if (t >= 1) {
        this.stopAnim()
        done?.()
      }
    }
    this.animTimer = setInterval(tick, 1000 / 120)
    tick()
  }

  /** 지금 자리에서 toY까지 옮긴다 (진행 중이면 그 자리에서 이어 간다) */
  private slideTo(x: number, toY: number, ms: number, ease: (t: number) => number, done?: () => void): void {
    if (!this.win) return
    const { y: fromY, width, height } = this.win.getBounds()
    // setPosition은 쓰지 않는다: 이 창(최소 크기·드롭다운 속성)에서는 몇 번 옮기다 메인 프로세스째 멈췄다. 크기를 같이 주는 setBounds는 괜찮다
    this.animate(ms, ease, (win, k) => win.setBounds({ x, y: Math.round(fromY + (toY - fromY) * k), width, height }), done)
  }

  /** 지금 밝기에서 to까지 (진행 중이면 그 밝기에서 이어 간다) */
  private fadeTo(to: number, ms: number, ease: (t: number) => number, done?: () => void): void {
    if (!this.win) return
    const from = this.win.getOpacity()
    this.animate(ms, ease, (win, k) => win.setOpacity(from + (to - from) * k), done)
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
    if (win.isVisible() && !win.isMinimized() && !this.quitting && !reducedMotion()) {
      if (this.leaving) return
      this.leaving = true
      const finish = (): void => {
        if (!this.leaving) return
        this.leaving = false
        this.hideNow()
      }
      if (this.mode === 'dropdown') {
        // 드롭다운: 화면 위로 빨려 올라간 뒤 숨긴다. 미끄러질 수 없으면 렌더러가 짧게 사라진 뒤에 (안전하게 400ms까지만 기다린다)
        const b = win.getBounds()
        if (this.canSlide(b)) return this.slideTo(b.x, this.dropdownBounds().y - b.height, SLIDE_OUT_MS, easeIn, finish)
        win.webContents.send(IPC.windowLeave)
        void this.waitFor(IPC.windowLeft, 400).then(finish)
        return
      }
      // 일반 창: 안 내용이 조금 작아지며(렌더러) 창 전체가 흐려진 뒤 숨긴다
      win.webContents.send(IPC.windowLeave)
      return this.fadeTo(0, FADE_OUT_MS, easeIn, finish)
    }
    this.hideNow()
  }

  private hideNow(): void {
    const win = this.win
    if (!win) return
    this.stopAnim()
    if (isMac) {
      win.hide()
      app.hide()
      return
    }
    if (this.skipTaskbar() && !win.isMinimized()) {
      // 최소화하면 Windows가 창을 작업 표시줄 쪽(아래)으로 날려 보내는 애니메이션을 그린다. 투명하게 해 두면 보이지 않는다
      // (다시 열 때 restore 애니메이션도 투명한 채로 지나가고, show가 불투명으로 돌린다)
      win.setOpacity(0)
      win.minimize()
      win.hide()
      return
    }
    win.blur()
    win.hide()
  }

  toggle(): void {
    // 사라지는 중에 다시 누르면 그 자리에서 다시 나타난다 (드롭다운은 다시 내려오고 일반 창은 다시 밝아진다)
    if (this.leaving) return this.show()
    if (this.win?.isVisible() && this.win.isFocused() && !this.win.isMinimized()) this.hide()
    else this.show()
  }

  setBackground(color: string): void {
    this.win?.setBackgroundColor(color)
  }
}
