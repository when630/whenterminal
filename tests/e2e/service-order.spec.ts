import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { FIXTURES, launch, mcp, project, ROOT, type App } from './fixtures'

// 서비스 순서(after)·PORT BUSY(Kill and start)·켤 때 로그 비우기·MCP wait_for_service·wait_for_log

test.describe.configure({ mode: 'serial' })

const BE_PORT = 47931
const WEB_PORT = 47932
const node = (file: string): string => `node "${join(FIXTURES, file)}"`

let a: App
test.beforeAll(async () => {
  a = await launch({
    projects: [
      project('p1', 'repo', ROOT, [{ id: 's1', kind: 'services' }], {
        activeTab: 's1',
        services: [
          { id: 'be', name: 'backend', cmd: node('svc-slow-port.cjs'), port: BE_PORT, env: { PORT: String(BE_PORT) }, autostart: false, restart: 'never' },
          { id: 'fe', name: 'frontend', cmd: node('svc-plain.cjs'), autostart: false, restart: 'never', after: ['be'] },
          // 포트가 열리기 전에 죽는다 (포트가 없으면 뜨자마자 RUNNING이라 뒤 서비스가 바로 켜진다)
          { id: 'base', name: 'base', cmd: node('svc-crash.cjs'), port: 47933, autostart: false, restart: 'never' },
          { id: 'top', name: 'top', cmd: node('svc-plain.cjs'), autostart: false, restart: 'never', after: ['base'] },
          { id: 'web', name: 'web', cmd: node('svc-ok.cjs'), port: WEB_PORT, env: { PORT: String(WEB_PORT) }, autostart: false, restart: 'never' },
        ],
      }),
    ],
  })
})
test.afterAll(async () => a?.close())

interface St {
  status: string
  since?: number
  waiting?: string[]
  portBusy?: { port: number; pid: number | null; name: string | null }
}
const states = (a: App): Promise<Record<string, St>> =>
  a.page.evaluate(async () => Object.fromEntries((await window.api.serviceStates()).map((s: { id: string }) => [s.id, s]))) as never
const buffer = (a: App, id: string): Promise<string> => a.page.evaluate((x) => window.api.serviceBuffer(x), id)

test('after: 앞 서비스를 먼저 켜고 RUNNING이 된 뒤에 켠다', async () => {
  const { page } = a
  await page.evaluate(() => window.api.startService('fe'))
  // 앞 서비스(backend)는 1.5초 뒤에 포트를 연다: 그동안 frontend는 WAITING
  await expect.poll(async () => (await states(a)).fe?.waiting ?? []).toEqual(['be'])
  await expect(page.locator('.svc-row', { hasText: 'frontend' }).locator('.svc-st')).toHaveText('WAITING')
  await expect.poll(async () => (await states(a)).fe?.status, { timeout: 15_000 }).toBe('running')
  const s = await states(a)
  expect(s.be.status).toBe('running')
  expect(s.fe.since!).toBeGreaterThanOrEqual(s.be.since!)
  expect(s.fe.waiting ?? []).toEqual([])
})

test('after: 앞 서비스가 죽으면 기다리기를 그만둔다', async () => {
  await a.page.evaluate(() => window.api.startService('top'))
  await expect.poll(async () => (await states(a)).base?.status, { timeout: 10_000 }).toBe('crashed')
  await expect.poll(async () => (await states(a)).top?.status).toBe('stopped')
  expect(await buffer(a, 'top')).toContain('죽어서 띄우지 않았어요')
})

test('켜면 지난 실행의 로그를 비운다', async () => {
  const before = await buffer(a, 'fe')
  expect(before.match(/plain started/g)).toHaveLength(1)
  await a.page.evaluate(() => window.api.restartService('fe'))
  await expect.poll(async () => (await buffer(a, 'fe')) !== before && (await buffer(a, 'fe')).includes('plain started'), { timeout: 10_000 }).toBe(true)
  expect((await buffer(a, 'fe')).match(/plain started/g)).toHaveLength(1)
})

test('PORT BUSY: 포트를 잡은 프로세스를 알리고 Kill and start로 끝내고 켠다', async () => {
  const { page } = a
  const holder: ChildProcess = spawn(process.execPath, [join(FIXTURES, 'hold-port.cjs'), String(WEB_PORT)], { stdio: 'ignore', windowsHide: true })
  try {
    await expect.poll(() => fetch(`http://127.0.0.1:${WEB_PORT}`).then((r) => r.text()).catch(() => ''), { timeout: 10_000 }).toBe('busy')
    await page.evaluate(() => window.api.startService('web'))
    await expect.poll(async () => (await states(a)).web?.portBusy?.pid ?? null, { timeout: 15_000 }).toBe(holder.pid)
    expect((await states(a)).web.status).toBe('stopped')
    await page.locator('.svc-row', { hasText: 'web' }).click()
    await expect(page.locator('.svc-row', { hasText: 'web' }).locator('.svc-st')).toHaveText('PORT BUSY')
    const kill = page.getByRole('button', { name: 'Kill and start' })
    await kill.click()
    // 남의 프로세스라 두 번 눌러야 끝낸다
    await page.getByRole('button', { name: /^Kill .+\?$/ }).click()
    await expect.poll(() => holder.exitCode !== null || holder.signalCode !== null, { timeout: 10_000 }).toBe(true)
    await expect.poll(async () => (await states(a)).web?.status, { timeout: 20_000 }).toBe('running')
    expect((await states(a)).web.portBusy).toBeUndefined()
  } finally {
    holder.kill()
  }
})

test('MCP wait_for_service·wait_for_log', async () => {
  const m = await mcp(a.dataDir)
  try {
    const up = await m.call('wait_for_service', { service: 'web', timeout: 20 })
    expect(up.json.reached).toBe(true)
    expect(up.json.status).toBe('running')
    const log = await m.call('wait_for_log', { service: 'web', pattern: 'listening on', timeout: 20 })
    expect(log.json.matched).toBe(true)
    expect(log.json.line).toContain('listening on')
    // 지난 cursor 뒤에 안 나오는 글: 제한 시간에 matched=false
    const none = await m.call('wait_for_log', { service: 'web', pattern: 'never-appears-xyz', since: log.json.cursor, timeout: 2 })
    expect(none.json.matched).toBe(false)
    expect(none.json.reason).toBe('timeout')
    // 죽어 있는 서비스를 기다리면 바로 돌려준다
    const dead = await m.call('wait_for_service', { service: 'base', timeout: 30 })
    expect(dead.json.reached).toBe(false)
    expect(dead.json.waitedMs).toBeLessThan(5000)
    const list = await m.call('list_services')
    const fe = list.json.find((s: { name: string }) => s.name === 'frontend')
    expect(fe.after).toEqual(['backend'])
  } finally {
    m.close()
  }
})
