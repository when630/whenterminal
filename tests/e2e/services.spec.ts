import { expect, test } from '@playwright/test'

// 한 앱을 같이 쓰므로 차례대로, 앞이 실패하면 나머지는 건너뛴다 (다시 띄워 이어 돌면 상태가 달라 실패가 번진다)
test.describe.configure({ mode: 'serial' })
import { join } from 'node:path'
import { FIXTURES, launch, mcp, project, ROOT, type App } from './fixtures'

// 서비스: RUNNING(포트)·오류 패턴·세 번 다시 띄운 뒤 CRASHED·목록 키, MCP 읽기(list_services·service_logs)

const PORT = 47911
let a: App
test.beforeAll(async () => {
  a = await launch({
    projects: [
      project('p1', 'repo', ROOT, [{ id: 't1', kind: 'shell' }, { id: 's1', kind: 'services' }], {
        activeTab: 's1',
        services: [
          { id: 'ok', name: 'dev', cmd: `node "${join(FIXTURES, 'svc-ok.cjs')}"`, port: PORT, env: { PORT: String(PORT) }, autostart: true, restart: 'on-crash', errorPattern: 'unhandled' },
          { id: 'bad', name: 'api', cmd: `node "${join(FIXTURES, 'svc-crash.cjs')}"`, autostart: true, restart: 'on-crash' },
        ],
      }),
    ],
  })
})
test.afterAll(async () => a?.close())

const states = (a: App): Promise<Record<string, { status: string; restarts: number; alert?: { line: string } }>> =>
  a.page.evaluate(async () => Object.fromEntries((await window.api.serviceStates()).map((s: { id: string }) => [s.id, s]))) as never

test('포트가 열리면 RUNNING, 오류 패턴에 걸리면 alert', async () => {
  await expect.poll(async () => (await states(a)).ok?.status, { timeout: 20_000 }).toBe('running')
  await expect.poll(async () => (await states(a)).ok?.alert?.line ?? '', { timeout: 10_000 }).toContain('Unhandled')
  await expect(a.page.locator('.svc-alert')).toBeVisible()
})

test('바로 죽는 서비스는 세 번 다시 띄운 뒤 CRASHED', async () => {
  await expect.poll(async () => (await states(a)).bad?.status, { timeout: 40_000, intervals: [1000] }).toBe('crashed')
  expect((await states(a)).bad.restarts).toBe(3)
})

test('목록에서 S로 끄고 켠다', async () => {
  const { page } = a
  await page.locator('.svc-row', { hasText: 'dev' }).click()
  await page.locator('.svc-rows').focus()
  await page.keyboard.press('s')
  await expect.poll(async () => (await states(a)).ok?.status).toBe('stopped')
  // 화면이 STOPPED를 그린 뒤에 누른다 (그 전이면 S가 다시 '끄기'로 받아진다)
  await expect(page.locator('.svc-row', { hasText: 'dev' }).locator('.svc-st')).toHaveText('STOPPED')
  await page.keyboard.press('s')
  await expect.poll(async () => (await states(a)).ok?.status, { timeout: 20_000 }).toBe('running')
})

test('MCP로 서비스 상태·로그를 읽는다 (같은 줄이 겹치지 않는다)', async () => {
  const m = await mcp(a.dataDir)
  try {
    const list = await m.call('list_services')
    expect(list.json.find((s: { name: string }) => s.name === 'api').status).toBe('crashed')
    const logs = await m.call('service_logs', { service: 'api' })
    expect(logs.json.lines.some((l: string) => l.includes('EADDRINUSE'))).toBe(true)
    const listening = await m.call('service_logs', { service: 'dev', grep: 'listening' })
    // 사람이 다시 켜면 로그를 비우므로 이번 실행의 한 줄만 (pty로 띄우면 화면 크기가 바뀔 때마다 같은 줄이 겹쳤다)
    expect(listening.json.lines).toHaveLength(1)
  } finally {
    m.close()
  }
})
