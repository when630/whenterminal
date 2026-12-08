import { expect, test } from '@playwright/test'

// 한 앱을 같이 쓰므로 차례대로, 앞이 실패하면 나머지는 건너뛴다 (다시 띄워 이어 돌면 상태가 달라 실패가 번진다)
test.describe.configure({ mode: 'serial' })
import { join } from 'node:path'
import { launch, project, ROOT, state, type App } from './fixtures'

// 창·탭·팔레트·설정·분할·드롭다운. 모델·네트워크 없이 앱 안에서만

let a: App
test.beforeAll(async () => {
  a = await launch({
    projects: [project('p1', 'repo', ROOT, [{ id: 't1', kind: 'shell' }, { id: 't2', kind: 'shell', title: 'build' }]), project('p2', 'other', ROOT, [{ id: 't3', kind: 'shell' }])],
  })
})
test.afterAll(async () => a?.close())

test('셸 탭이 뜨고 명령이 돈다', async () => {
  const { page } = a
  await page.locator('.term-host').click()
  await page.keyboard.type('echo e2e-hello')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm-rows')).toContainText('e2e-hello', { timeout: 15_000 })
})

test('새 탭 · 닫기는 두 번', async () => {
  const { page } = a
  const count = async (): Promise<number> => (await state(page)).projects.find((p) => p.id === 'p1')!.tabs.length
  const before = await count()
  await page.keyboard.press('Control+Shift+T')
  await expect.poll(count).toBe(before + 1)
  await page.waitForTimeout(1500)
  await page.keyboard.press('Control+Shift+W')
  await page.waitForTimeout(300)
  expect(await count()).toBe(before + 1)
  await expect(page.locator('.flash')).toContainText('한 번 더')
  await page.keyboard.press('Control+Shift+W')
  await expect.poll(count).toBe(before)
})

test('팔레트로 테마를 바꾸고, 프로젝트 고르기로 옮긴다', async () => {
  const { page } = a
  await page.keyboard.press('Control+Shift+P')
  await page.keyboard.type('fog dark')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('fog-dark')
  await page.keyboard.press('Control+Alt+P')
  await page.keyboard.type('other')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await state(page)).activeProject).toBe('p2')
  await page.keyboard.press('Control+Alt+K')
  await expect.poll(async () => (await state(page)).activeProject).toBe('p1')
  await page.evaluate(() => window.api.setSettings({ theme: 'fog' }))
})

test('분할: 켜기 · 칸 맞바꾸기 · 끄기', async () => {
  const { page } = a
  await page.evaluate(() => window.api.selectTab('t1'))
  await page.waitForTimeout(500)
  await page.keyboard.press('Control+Alt+V')
  await expect(page.locator('.pane-slot')).toHaveCount(2)
  const before = (await state(page)).projects.find((p) => p.id === 'p1')!.activeTab
  await page.keyboard.press('Control+Alt+L')
  await expect.poll(async () => (await state(page)).projects.find((p) => p.id === 'p1')!.activeTab).not.toBe(before)
  await expect(page.locator('.pane-slot')).toHaveCount(2)
  await page.keyboard.press('Control+Alt+V')
  await expect(page.locator('.pane-slot')).toHaveCount(0)
})

test('드롭다운 ↔ 일반 창: 창 크기가 돌아온다', async () => {
  const { page } = a
  const size = (): Promise<number[]> => page.evaluate(() => [window.outerWidth, window.outerHeight])
  const before = await size()
  await page.keyboard.press('Control+Alt+Enter')
  await expect(page.locator('.app.dropdown')).toHaveCount(1)
  await page.keyboard.press('Control+Alt+Enter')
  await expect(page.locator('.app.window')).toHaveCount(1)
  await expect.poll(size).toEqual(before)
})

test('설정: 열고 Esc로 닫기, 강조색', async () => {
  const { page } = a
  await page.keyboard.press('Control+,')
  await expect(page.locator('.settings')).toBeVisible()
  await page.getByRole('radio', { name: 'Violet' }).click()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--lime').trim())).toBe('#b9a2ff')
  await page.getByRole('radio', { name: 'Lime' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings')).toHaveCount(0)
})

test('긴 명령·경로가 있어도 창이 옆으로 넘치지 않는다', async () => {
  const { page } = a
  const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(scroll).toBeLessThanOrEqual(inner)
})

test('Ctrl+/ 단축키 도움말: 열고 Esc·같은 키로 닫는다', async () => {
  const { page } = a
  await page.locator('.term-host').first().click()
  await page.keyboard.press('Control+/')
  const dlg = page.getByRole('dialog', { name: '단축키' })
  await expect(dlg).toContainText('Keyboard shortcuts')
  await expect(dlg).toContainText('Filter log')
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await page.keyboard.press('Control+/')
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Control+/')
  await expect(dlg).toHaveCount(0)
})

test('Windows 11 모서리: 드롭다운만 각지게 (DWM 값)', async () => {
  test.skip(process.platform !== 'win32', 'Windows만')
  const { app, page } = a
  const corner = (): Promise<{ hr: number; pref: number }> =>
    app.evaluate(({ BrowserWindow }, base) => {
      const { createRequire } = process.getBuiltinModule('node:module') as typeof import('node:module')
      const koffi = createRequire(base)('koffi')
      const get = koffi.load('dwmapi.dll').func('int32 __stdcall DwmGetWindowAttribute(intptr hwnd, uint32 attr, _Out_ int32 *value, uint32 size)')
      const out = [-1]
      const hr = get(BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readBigInt64LE(0), 33, out, 4)
      return { hr, pref: out[0] }
    }, join(ROOT, 'package.json'))
  const mode = async (): Promise<string> => ((await page.locator('.app.dropdown').count()) ? 'dropdown' : 'window')
  // DWMWCP_DEFAULT 0 · DWMWCP_DONOTROUND 1 (Windows 10이면 속성이 없어 hr ≠ 0)
  const want = (m: string): number => (m === 'dropdown' ? 1 : 0)
  for (let i = 0; i < 2; i++) {
    const c = await corner()
    test.skip(c.hr !== 0, 'DWM 모서리 속성이 없는 Windows')
    expect(c.pref).toBe(want(await mode()))
    const before = await mode()
    await page.keyboard.press('Control+Alt+Enter')
    await expect.poll(mode).not.toBe(before)
  }
})
