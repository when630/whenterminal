import { createRequire } from 'node:module'
import { screen, type BrowserWindow, type Rectangle } from 'electron'

// Windows 창에 Electron이 못 하는 것 (koffi FFI로 user32·dwmapi를 메인에서 부른다. DWM 속성은 창을 가진 프로세스에서만 바꿀 수 있다)
// - 드롭다운 테두리·모서리: Windows 11은 모서리를 네 개 한꺼번에만 둥글게/각지게 한다. 드롭다운은 위는 각지고 아래만 둥글게
//   하려고 DWM 모서리를 끄고(DONOTROUND) 창 모양을 직접 자른다(window.ts setShape). DWM 테두리는 자른 모양과 맞지 않아 끄고
//   앱이 그린다(app.css .app.dropdown). 일반 창은 OS 기본(둥근 모서리·테두리)
// - 위쪽 막대 아래로: 화면 위쪽을 잡는 늘 위 창(whendesk 상단 표시줄·위쪽 작업 표시줄)이 있으면 드롭다운을 그 창 바로 아래 층에 둬서
//   미끄러지는 동안 막대 뒤에서 나오고 들어가게 한다 (드롭다운도 늘 위 창이라 그대로 두면 막대를 덮고 지나간다)
// Windows 10은 DWM 속성이 없어 실패하고 그냥 둔다 (모서리가 원래 각지고 테두리도 없다)

const DWMWA_WINDOW_CORNER_PREFERENCE = 33
const DWMWA_BORDER_COLOR = 34
const DWMWCP_DEFAULT = 0
const DWMWCP_DONOTROUND = 1
/** DWMWA_COLOR_DEFAULT 0xFFFFFFFF · DWMWA_COLOR_NONE 0xFFFFFFFE (int32로) */
const COLOR_DEFAULT = -1
const COLOR_NONE = -2
const GA_ROOT = 2
const GWL_EXSTYLE = -20
const WS_EX_TOPMOST = 0x8
const SWP_NOSIZE = 0x1
const SWP_NOMOVE = 0x2
const SWP_NOACTIVATE = 0x10

interface Native {
  setAttr: (hwnd: bigint, attr: number, value: number[], size: number) => number
  windowFromPoint: (pt: { x: number; y: number }) => number | bigint
  getAncestor: (hwnd: number | bigint, flags: number) => number | bigint
  getExStyle: (hwnd: number | bigint, index: number) => number | bigint
  setWindowPos: (hwnd: bigint, after: number | bigint, x: number, y: number, cx: number, cy: number, flags: number) => number
}
let native: Native | null | undefined

function api(): Native | null {
  if (native !== undefined) return native
  native = null
  if (process.platform !== 'win32') return null
  try {
    const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi')
    const dwm = koffi.load('dwmapi.dll')
    const user32 = koffi.load('user32.dll')
    koffi.struct('WT_POINT', { x: 'long', y: 'long' })
    native = {
      setAttr: dwm.func('int32 __stdcall DwmSetWindowAttribute(intptr hwnd, uint32 attr, _In_ int32 *value, uint32 size)'),
      windowFromPoint: user32.func('intptr __stdcall WindowFromPoint(WT_POINT pt)'),
      getAncestor: user32.func('intptr __stdcall GetAncestor(intptr hwnd, uint32 flags)'),
      getExStyle: user32.func('intptr __stdcall GetWindowLongPtrW(intptr hwnd, int index)'),
      setWindowPos: user32.func('int __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int cx, int cy, uint32 flags)'),
    } as Native
  } catch (err) {
    console.error('[native] koffi를 불러오지 못했어요:', err)
  }
  return native
}

const hwndOf = (win: BrowserWindow): bigint => {
  const buf = win.getNativeWindowHandle()
  return buf.length >= 8 ? buf.readBigInt64LE(0) : BigInt(buf.readInt32LE(0))
}

/** 드롭다운이면 DWM 모서리·테두리를 끄고(모양은 setShape, 테두리는 앱이), 일반 창이면 OS 기본으로 */
export function setDropdownFrame(win: BrowserWindow, dropdown: boolean): void {
  const n = api()
  if (!n || win.isDestroyed()) return
  try {
    const hwnd = hwndOf(win)
    const a = n.setAttr(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, [dropdown ? DWMWCP_DONOTROUND : DWMWCP_DEFAULT], 4)
    const b = n.setAttr(hwnd, DWMWA_BORDER_COLOR, [dropdown ? COLOR_NONE : COLOR_DEFAULT], 4)
    if ((a !== 0 || b !== 0) && process.env.WT_DEBUG_NATIVE) console.error(`[native] DwmSetWindowAttribute 0x${(a >>> 0).toString(16)} 0x${(b >>> 0).toString(16)}`)
  } catch (err) {
    console.error('[native] 테두리·모서리를 바꾸지 못했어요:', err)
  }
}

export type TopBar = number | bigint

/**
 * 드롭다운 자리(target, DIP) 바로 위를 차지한 늘 위 창(whendesk 상단 표시줄 등). 없으면 null.
 * 작업 영역이 화면 위에서 시작하면(위를 잡은 막대가 없으면) 찾지 않는다. 드롭다운이 그 자리를 덮고 있으면 자기를 찾으므로 null
 * (그래서 보이기 전에 찾는다)
 */
export function topBarAt(win: BrowserWindow, target: Rectangle): TopBar | null {
  const n = api()
  if (!n || win.isDestroyed()) return null
  try {
    const display = screen.getDisplayMatching(target)
    if (display.workArea.y <= display.bounds.y) return null
    const pt = screen.dipToScreenPoint({ x: Math.round(target.x + target.width / 2), y: display.workArea.y - 1 })
    const hit = n.windowFromPoint(pt)
    if (process.env.WT_DEBUG_NATIVE) console.error(`[native] topBarAt pt=${JSON.stringify(pt)} hit=${hit}`)
    if (!hit) return null
    const bar = n.getAncestor(hit, GA_ROOT)
    if (!bar || BigInt(bar) === hwndOf(win)) return null
    // 늘 위 창 아래에 넣어야 드롭다운도 늘 위로 남는다 (보통 창 아래에 넣으면 늘 위가 풀린다)
    return Number(n.getExStyle(bar, GWL_EXSTYLE)) & WS_EX_TOPMOST ? bar : null
  } catch (err) {
    console.error('[native] 위쪽 막대를 찾지 못했어요:', err)
    return null
  }
}

/** 드롭다운을 위쪽 막대 바로 아래 층에 (활성화하지 않고) */
export function placeBelow(win: BrowserWindow, bar: TopBar): void {
  const n = api()
  if (!n || win.isDestroyed()) return
  try {
    const ok = n.setWindowPos(hwndOf(win), bar, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
    if (process.env.WT_DEBUG_NATIVE) console.error(`[native] placeBelow bar=${bar} ok=${ok}`)
  } catch (err) {
    console.error('[native] 위쪽 막대 아래로 두지 못했어요:', err)
  }
}
