import { defineConfig } from '@playwright/test'

// 실제 앱(out/)을 임시 데이터로 띄워 조작한다. 창이 떠 포커스를 가져가므로 평소에는 `npm run test:e2e:hidden`(숨은 데스크톱)으로 돌린다
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  // 파일마다 앱을 따로 띄운다. 셸·서비스가 CPU를 쓰므로 둘까지만
  workers: 2,
  fullyParallel: false,
  reporter: [['list']],
  globalSetup: './global-setup.ts',
})
