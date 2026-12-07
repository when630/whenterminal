import { expect, test } from '@playwright/test'

// 한 앱을 같이 쓰므로 차례대로, 앞이 실패하면 나머지는 건너뛴다 (다시 띄워 이어 돌면 상태가 달라 실패가 번진다)
test.describe.configure({ mode: 'serial' })
import { launch, mcp, project, ROOT, type App } from './fixtures'

// 셸 통합(OSC 133): 명령 출력 복사·명령 사이 이동·다시 실행·실패 표시. Windows는 PowerShell, macOS는 zsh로 돈다

let a: App
test.beforeAll(async () => {
  a = await launch({ projects: [project('p1', 'repo', ROOT, [{ id: 't1', kind: 'shell' }, { id: 't2', kind: 'shell', title: 'bg' }])], settings: { mcpWrite: true } })
})
test.afterAll(async () => a?.close())

const loop = (n: number): string => (process.platform === 'win32' ? `1..25 | % { "cmd${n} line $_" }` : `for i in $(seq 1 25); do echo "cmd${n} line $i"; done`)

test('출력 복사 · 앞 명령으로 · 다시 실행 (명령 글자를 다 안다)', async () => {
  const { page } = a
  await page.locator('.term-host').click()
  for (let i = 1; i <= 3; i++) {
    await page.keyboard.type(loop(i))
    await page.keyboard.press('Enter')
    await page.waitForTimeout(800)
  }
  await page.keyboard.press('Control+Shift+Y')
  await expect(page.locator('.flash')).toContainText(`${loop(3)}의 출력을 복사했어요 (25줄)`)
  const top = (): Promise<number> => page.evaluate(() => document.querySelector('.xterm-viewport')!.scrollTop)
  const before = await top()
  await page.keyboard.press('Control+Shift+K')
  await page.keyboard.press('Control+Shift+K')
  await expect.poll(top).toBeLessThan(before)
  await page.keyboard.press('Control+Alt+R')
  await expect(page.locator('.flash')).toContainText(`다시 실행했어요: ${loop(3)}`)
})

test('안 보는 탭에서 실패한 명령은 경고 점', async () => {
  const { page } = a
  await page.evaluate(() => ((window as { __termLongMs?: number }).__termLongMs = 100))
  // t2를 한 번 열어 화면을 붙인다 (렌더러는 붙인 적 있는 탭만 지켜본다)
  await page.evaluate(() => window.api.selectTab('t2'))
  await page.waitForTimeout(2500)
  await page.evaluate(() => window.api.selectTab('t1'))
  const m = await mcp(a.dataDir)
  try {
    const cmd = process.platform === 'win32' ? 'Start-Sleep -Milliseconds 400; cmd /c exit 2' : 'sleep 0.4; (exit 2)'
    const r = await m.call('run_command', { tab: 't2', command: cmd })
    expect(r.json.exitCode).toBe(2)
  } finally {
    m.close()
  }
  await expect(page.locator('.tab .dot.warn')).toHaveCount(1)
})
