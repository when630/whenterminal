import { createRequire } from 'node:module'
import type { BrowserWindow } from 'electron'

// Windows 11 창 모서리 (DWM). 드롭다운은 화면 위에 붙어 내려오는 판이라 모서리를 둥글게 하지 않고, 일반 창은 OS 기본(둥글게).
// Electron의 roundedCorners는 창을 만들 때만 정해져 한 창이 두 모양을 오가지 못한다. 창 위쪽을 화면 밖으로 올려 가리는 방법은
// 작업 영역이 화면 위에서 시작하지 않으면(whendesk 같은 위쪽 막대·작업 표시줄) 쓸 수 없었다.
// DwmSetWindowAttribute는 창을 가진 프로세스에서 불러야 하므로 koffi(FFI)로 메인에서 부른다. Windows 10에서는 속성이 없어 실패하고 그냥 둔다

const DWMWA_WINDOW_CORNER_PREFERENCE = 33
const DWMWCP_DEFAULT = 0
const DWMWCP_DONOTROUND = 1

type SetAttr = (hwnd: bigint, attr: number, value: number[], size: number) => number
let setAttr: SetAttr | null | undefined

function api(): SetAttr | null {
  if (setAttr !== undefined) return setAttr
  setAttr = null
  if (process.platform !== 'win32') return null
  try {
    const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi')
    const lib = koffi.load('dwmapi.dll')
    setAttr = lib.func('int32 __stdcall DwmSetWindowAttribute(intptr hwnd, uint32 attr, _In_ int32 *value, uint32 size)') as SetAttr
  } catch (err) {
    console.error('[corners] koffi를 불러오지 못했어요:', err)
  }
  return setAttr
}

/** 창 모서리를 둥글게(OS 기본) 또는 각지게. Windows 11만 */
export function setRoundCorners(win: BrowserWindow, round: boolean): void {
  const fn = api()
  if (!fn || win.isDestroyed()) return
  try {
    const buf = win.getNativeWindowHandle()
    const hwnd = buf.length >= 8 ? buf.readBigInt64LE(0) : BigInt(buf.readInt32LE(0))
    const hr = fn(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, [round ? DWMWCP_DEFAULT : DWMWCP_DONOTROUND], 4)
    // Windows 10은 이 속성이 없어 E_INVALIDARG: 모서리가 원래 각지므로 그대로 둔다
    if (hr !== 0 && process.env.WT_DEBUG_CORNERS) console.error(`[corners] DwmSetWindowAttribute 0x${(hr >>> 0).toString(16)}`)
  } catch (err) {
    console.error('[corners] 모서리를 바꾸지 못했어요:', err)
  }
}
