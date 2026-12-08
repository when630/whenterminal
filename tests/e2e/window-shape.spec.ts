import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { launch, ROOT, type App } from './fixtures'

// Windows 드롭다운 창: 위는 각지고 아래만 둥근 모양(창 영역)·DWM 모서리 끔, 화면 위쪽을 잡은 늘 위 막대(whendesk 상단 표시줄 대신 가짜 창)
// 아래 층에서 나온다. 일반 창으로 돌아가면 모양·모서리가 OS 기본으로

test.describe.configure({ mode: 'serial' })
test.skip(process.platform !== 'win32', 'Windows만')

let a: App
test.beforeAll(async () => {
  a = await launch({ settings: { startMode: 'dropdown' } })
})
test.afterAll(async () => a?.close())

interface Probe {
  visible: boolean
  /** DWMWA_WINDOW_CORNER_PREFERENCE (-9면 읽지 못함) */
  corner: number
  /** GetWindowRgn: 0 없음 · 3 COMPLEXREGION */
  region: number
  topmost: boolean
  /** 층 순서를 따라 내려간 걸음 수 (-1 못 찾음) */
  order: { mainBelowBar: number; barBelowMain: number } | null
}

const probe = (a: App): Promise<Probe> =>
  a.app.evaluate(({ BrowserWindow }, base) => {
    const { createRequire } = process.getBuiltinModule('node:module') as typeof import('node:module')
    const koffi = createRequire(base)('koffi')
    const user32 = koffi.load('user32.dll')
    const gdi32 = koffi.load('gdi32.dll')
    const getAttr = koffi.load('dwmapi.dll').func('int32 __stdcall DwmGetWindowAttribute(intptr hwnd, uint32 attr, _Out_ int32 *value, uint32 size)')
    const createRect = gdi32.func('intptr __stdcall CreateRectRgn(int a, int b, int c, int d)')
    const getRgn = user32.func('int __stdcall GetWindowRgn(intptr hwnd, intptr rgn)')
    const getWindow = user32.func('intptr __stdcall GetWindow(intptr hwnd, uint32 cmd)')
    const exStyle = user32.func('intptr __stdcall GetWindowLongPtrW(intptr hwnd, int index)')
    const wins = BrowserWindow.getAllWindows()
    const main = wins.find((w) => w.getTitle() !== 'fake-bar')!
    const bar = wins.find((w) => w.getTitle() === 'fake-bar')
    const h = (w: Electron.BrowserWindow): bigint => w.getNativeWindowHandle().readBigInt64LE(0)
    const corner = [-9]
    getAttr(h(main), 33, corner, 4)
    // GW_HWNDNEXT = 2
    const below = (from: bigint, to: bigint): number => {
      let cur = from
      for (let i = 1; i < 2000; i++) {
        cur = BigInt(getWindow(cur, 2))
        if (!cur) return -1
        if (cur === to) return i
      }
      return -1
    }
    return {
      visible: main.isVisible(),
      corner: corner[0],
      region: getRgn(h(main), createRect(0, 0, 0, 0)),
      topmost: (Number(exStyle(h(main), -20)) & 8) !== 0,
      order: bar ? { mainBelowBar: below(h(bar), h(main)), barBelowMain: below(h(main), h(bar)) } : null,
    }
  }, join(ROOT, 'package.json'))

test('드롭다운: 위 각지고 아래 둥근 모양, 위쪽 막대 아래 층에서 나온다', async () => {
  const { page, app } = a
  await expect(page.locator('.app.dropdown')).toHaveCount(1)
  const p = await probe(a)
  test.skip(p.corner === -9, 'DWM 모서리 속성이 없는 Windows')
  // 1 DWMWCP_DONOTROUND · 3 COMPLEXREGION (사각형 여러 개로 자른 모양)
  expect(p.corner).toBe(1)
  expect(p.region).toBe(3)

  // 가짜 위쪽 막대: 화면 위쪽 띠를 덮는 늘 위 창. 작업 영역이 화면 위에서 시작하면(막대가 없으면) 막대 아래로 넣지 않으므로 건너뛴다
  const hasTopStrip = await app.evaluate(({ BrowserWindow, screen }) => {
    const d = screen.getPrimaryDisplay()
    if (d.workArea.y <= d.bounds.y) return false
    const w = new BrowserWindow({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.workArea.y - d.bounds.y, frame: false, alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, title: 'fake-bar' })
    w.setTitle('fake-bar')
    w.showInactive()
    return true
  })
  await page.evaluate(() => window.api.hideWindow())
  await expect.poll(async () => (await probe(a)).visible, { timeout: 5000 }).toBe(false)
  await app.evaluate(({ app: x }) => void x.emit('second-instance'))
  await expect.poll(async () => (await probe(a)).visible, { timeout: 5000 }).toBe(true)
  await page.waitForTimeout(500)
  const shown = await probe(a)
  expect(shown.topmost).toBe(true)
  expect(shown.region).toBe(3)
  if (hasTopStrip) {
    // 드롭다운은 늘 위 창이면서 막대보다 아래 층 (사이에 Chromium 보조 창이 끼어 있을 수 있어 순서만 본다)
    expect(shown.order?.mainBelowBar).toBeGreaterThan(0)
    expect(shown.order?.barBelowMain).toBe(-1)
  }

  await page.keyboard.press('Control+Alt+Enter')
  await expect(page.locator('.app.window')).toHaveCount(1)
  const win = await probe(a)
  expect(win.corner).toBe(0)
  expect(win.region).toBe(0)
})
