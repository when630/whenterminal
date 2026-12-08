import { expect, test } from '@playwright/test'

// 한 앱을 같이 쓰므로 차례대로, 앞이 실패하면 나머지는 건너뛴다 (다시 띄워 이어 돌면 상태가 달라 실패가 번진다)
test.describe.configure({ mode: 'serial' })
import { join } from 'node:path'
import { FIXTURES, launch, mcp, project, ROOT, state, type App, type Mcp } from './fixtures'

// MCP 쓰기 도구와 안전장치 (Claude Code처럼 stdio로 서버를 띄워 부른다)

let a: App
let m: Mcp
test.beforeAll(async () => {
  a = await launch({
    projects: [project('p1', 'repo', ROOT, [{ id: 't1', kind: 'shell' }])],
    sshHosts: [{ alias: 'nowhere-prod', hostname: '127.0.0.1', port: 1, user: 'deploy' }],
    sshTags: { 'nowhere-prod': 'PROD' },
  })
  m = await mcp(a.dataDir)
})
test.afterAll(async () => {
  m?.close()
  await a?.close()
})

test('도구 16개', async () => {
  const tools = await m.rpc('tools/list', {})
  expect(tools.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(
    ['add_project', 'add_service', 'list_projects', 'list_services', 'list_ssh_hosts', 'list_tabs', 'open_tab', 'read_tab', 'restart_service', 'run_command', 'send_keys', 'service_logs', 'start_service', 'stop_service', 'wait_for_log', 'wait_for_service'].sort(),
  )
})

test('쓰기는 기본으로 꺼져 있다', async () => {
  const r = await m.call('run_command', { project: 'repo', command: 'echo nope' })
  expect(r.error).toBe(true)
  expect(r.text).toContain('꺼져')
})

test('run_command: MCP 탭에서 돌고, 보고 있는 탭은 그대로, 종료 코드', async () => {
  await a.page.evaluate(() => window.api.setSettings({ mcpWrite: true }))
  const before = await state(a.page)
  const r = await m.call('run_command', { project: 'repo', command: 'node -e "console.log(2+3); process.exit(3)"' })
  expect(r.json.finished).toBe(true)
  expect(r.json.output).toEqual(['5'])
  expect(r.json.exitCode).toBe(3)
  const after = await state(a.page)
  const p1 = (s: typeof after) => s.projects.find((p) => p.id === 'p1')!
  const tab = p1(after).tabs.find((t) => t.id === r.json.tab)!
  expect(tab.by).toBe('mcp')
  expect(p1(after).activeTab).toBe(p1(before).activeTab)
  expect(after.activeProject).toBe(before.activeProject)
  // 다시 부르면 같은 MCP 탭을 쓴다
  const again = await m.call('run_command', { project: 'repo', command: 'echo again' })
  expect(again.json.tab).toBe(r.json.tab)
  expect(again.json.exitCode).toBe(0)
})

test('사람이 방금 친 탭에는 끼어들지 않는다', async () => {
  const { page } = a
  await page.locator('.term-host').click()
  await page.keyboard.type('echo human')
  await page.keyboard.press('Enter')
  const r = await m.call('run_command', { tab: 't1', command: 'echo agent' })
  expect(r.json.tab).not.toBe('t1')
  expect(r.json.note).toContain('사람이 방금')
})

test('시간 안에 안 끝나면 finished=false, cursor로 이어 읽는다', async () => {
  const r = await m.call('run_command', { project: 'repo', command: 'node -e "setTimeout(()=>console.log(\'late-done\'),3000)"', timeout: 1 })
  expect(r.json.finished).toBe(false)
  await expect
    .poll(async () => (await m.call('read_tab', { tab: r.json.tab, since: r.json.cursor })).json.lines.join('\n'), { timeout: 10_000 })
    .toContain('late-done')
})

test('send_keys Ctrl+C로 멈춘다', async () => {
  const r = await m.call('run_command', { project: 'repo', command: 'node -e "setInterval(()=>console.log(1),200)"', timeout: 1 })
  expect(r.json.finished).toBe(false)
  expect((await m.call('send_keys', { tab: r.json.tab, key: 'Ctrl+C' })).error).toBe(false)
  await a.page.waitForTimeout(1000)
  const after = await m.call('run_command', { tab: r.json.tab, command: 'echo stopped-ok' })
  expect(after.json.output).toContain('stopped-ok')
})

test('add_project·add_service: 더하고 바로 켜고, 보고 있는 프로젝트는 그대로', async () => {
  const before = await state(a.page)
  const p = await m.call('add_project', { path: FIXTURES, name: 'fx' })
  expect(p.json.created).toBe(true)
  // 같은 폴더를 다시 더하면 그것을 돌려준다
  expect((await m.call('add_project', { path: FIXTURES + '\\' })).json).toMatchObject({ project: p.json.project, created: false })
  expect((await m.call('add_project', { path: join(FIXTURES, 'nope') })).text).toContain('폴더가 없어요')
  const port = 47931
  const s = await m.call('add_service', { project: 'fx', name: 'web', cmd: 'node svc-ok.cjs', port, env: { PORT: String(port) }, errorPattern: 'unhandled', start: true })
  expect(s.error).toBe(false)
  expect(s.json).toMatchObject({ created: true, project: 'fx', definition: { port, restart: 'on-crash', autostart: false } })
  await expect.poll(async () => (await m.call('list_services', { project: 'fx' })).json[0]?.status, { timeout: 15_000 }).toBe('running')
  // 같은 이름은 고친다 (서비스가 늘지 않는다)
  const again = await m.call('add_service', { project: FIXTURES, name: 'WEB', cmd: 'node svc-ok.cjs', port, env: { PORT: String(port) } })
  expect(again.json).toMatchObject({ service: s.json.service, created: false })
  const after = await state(a.page)
  const fx = after.projects.find((x) => x.id === p.json.project)!
  expect(fx.services).toHaveLength(1)
  expect(fx.tabs.some((t) => t.kind === 'services')).toBe(true)
  expect(after.activeProject).toBe(before.activeProject)
  expect((await m.call('add_service', { project: 'fx', name: 'x', cmd: 'echo', cwd: 'nope' })).text).toContain('폴더가 없어요')
  expect((await m.call('add_service', { project: 'fx', name: 'x', cmd: 'echo', errorPattern: '(' })).text).toContain('정규식')
  expect((await m.call('stop_service', { project: 'fx', service: 'web' })).error).toBe(false)
})

test('SSH 탭에는 따로 허용하기 전엔 쓰지 않는다', async () => {
  const hosts = await m.call('list_ssh_hosts')
  // ~/.ssh/config의 호스트도 함께 온다 (사용자·키는 빼고)
  expect(hosts.json).toContainEqual({ alias: 'nowhere-prod', source: 'app', tag: 'PROD' })
  expect(hosts.json.every((h: Record<string, unknown>) => !('user' in h) && !('identityFile' in h))).toBe(true)
  const tabId = await a.page.evaluate(() => window.api.sshOpen('p1', 'nowhere-prod'))
  const r = await m.call('run_command', { tab: tabId, command: 'uptime' })
  expect(r.error).toBe(true)
  expect(r.text).toContain('SSH')
})
