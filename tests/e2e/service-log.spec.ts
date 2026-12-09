import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { FIXTURES, launch, project, ROOT, type App } from './fixtures'

// 서비스 로그의 오류·경고 줄 색(xterm decoration)과 수준 거르기(ALL·WARN+·ERROR, 목록에서 F).
// 경고 줄(WARN이 error보다 앞)은 오류 패턴에 걸려도 기본 설정에선 alert가 아니다

test.describe.configure({ mode: 'serial' })

let a: App
test.beforeAll(async () => {
  a = await launch({
    projects: [
      project('p1', 'repo', ROOT, [{ id: 's1', kind: 'services' }], {
        activeTab: 's1',
        services: [
          { id: 'lv', name: 'levels', cmd: `node "${join(FIXTURES, 'svc-levels.cjs')}"`, autostart: true, restart: 'never' },
          { id: 'wn', name: 'warns', cmd: `node "${join(FIXTURES, 'svc-warn.cjs')}"`, autostart: true, restart: 'never', errorPattern: 'error' },
          { id: 'tc', name: 'tomcat', cmd: `node "${join(FIXTURES, 'svc-tomcat.cjs')}"`, autostart: true, restart: 'never', errorPattern: 'ERROR|APPLICATION FAILED TO START' },
        ],
      }),
    ],
  })
})
test.afterAll(async () => a?.close())

const rows = (a: App): Promise<string[]> =>
  a.page.evaluate(() => [...document.querySelectorAll('.svc-pane .xterm-rows > div')].map((d) => d.textContent ?? '').filter((t) => t.trim()))

test('오류·경고 줄에 색이 붙는다', async () => {
  const { page } = a
  await expect.poll(async () => (await rows(a)).join('\n'), { timeout: 20_000 }).toContain('plain line 3')
  await expect(page.locator('.xterm-decoration.log-line.error')).toHaveCount(2)
  await expect(page.locator('.xterm-decoration.log-line.warn')).toHaveCount(1)
  // 접힌 오류 줄은 두 줄 높이
  const heights = await page.locator('.xterm-decoration.log-line.error').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))
  expect(Math.max(...heights)).toBeGreaterThan(Math.min(...heights) * 1.5)
})

test('ERROR로 거르면 오류 줄만, F로 차례대로 바꾼다', async () => {
  const { page } = a
  await page.getByRole('radio', { name: 'ERROR' }).click()
  // 다시 그리는 동안은 비어 있으니 오류 줄이 나올 때까지 기다린다
  await expect.poll(async () => (await rows(a)).join('\n')).toContain('something broke')
  const text = (await rows(a)).join('\n')
  expect(text).not.toContain('plain line')
  expect(text).not.toContain('deprecated')
  await expect(page.locator('.xterm-decoration.log-line.error')).toHaveCount(2)

  // 목록 F: ERROR → ALL → WARN+
  await page.locator('.svc-rows').focus()
  await page.keyboard.press('f')
  await expect.poll(async () => (await rows(a)).join('\n')).toContain('plain line 1')
  await page.keyboard.press('f')
  await expect(page.getByRole('radio', { name: 'WARN+' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await rows(a)).join('\n')).toContain('deprecated')
  expect((await rows(a)).join('\n')).not.toContain('plain line')
})

test('WARN이 앞인 줄은 오류 패턴에 걸려도 alert가 아니다 (설정 기본값)', async () => {
  const { page } = a
  const warns = async (): Promise<{ status: string; alert?: unknown }> =>
    (await page.evaluate(async () => (await window.api.serviceStates()).find((s: { id: string }) => s.id === 'wn'))) as never
  await expect.poll(async () => (await warns())?.status, { timeout: 20_000 }).toBe('running')
  // 로그가 다 나온 뒤에 본다
  await page.locator('.svc-row', { hasText: 'warns' }).click()
  await expect.poll(async () => (await rows(a)).join('\n'), { timeout: 10_000 }).toContain('pool ready')
  expect((await warns()).alert).toBeUndefined()
  await expect(page.locator('.xterm-decoration.log-line.warn')).toHaveCount(1)
})

test('오류 패턴은 smart case: ERROR는 INFO 줄·소문자 error 줄에 걸리지 않는다', async () => {
  const { page } = a
  const tomcat = async (): Promise<{ alert?: { line: string } }> =>
    (await page.evaluate(async () => (await window.api.serviceStates()).find((s: { id: string }) => s.id === 'tc'))) as never
  await page.locator('.svc-row', { hasText: 'tomcat' }).click()
  await expect.poll(async () => (await rows(a)).join('\n'), { timeout: 10_000 }).toContain('Application run failed')
  // 알림은 ERROR 줄 하나에만 (그 전의 INFO·Note 줄은 걸리지 않았다)
  await expect.poll(async () => (await tomcat()).alert?.line ?? '').toContain('Application run failed')
  await expect(page.locator('.xterm-decoration.log-line.error')).toHaveCount(1)
})
