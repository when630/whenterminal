import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 임시 사용자 데이터(terminal.json·settings.json)로 빌드한 앱을 띄운다. 실제 데이터는 건드리지 않는다.
// 끝낼 때는 프로세스 트리째 끝낸다 (창 닫기는 트레이로 숨기기라 앱이 끝나지 않는다)

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(HERE, '..', '..')
export const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
export const FIXTURES = join(HERE, 'fixtures')

export interface Seed {
  projects?: unknown[]
  activeProject?: string
  sshHosts?: unknown[]
  sshTags?: Record<string, string>
  settings?: Record<string, unknown>
}

export const SETTINGS = {
  version: 1,
  theme: 'fog',
  accent: 'lime',
  shellIntegration: true,
  terminalShell: 'auto',
  startMode: 'window',
  dropdownWidth: 76,
  dropdownHeight: 60,
  sidebar: true,
  openAtLogin: false,
  hideTaskbar: false,
  notifyDone: false,
  notifyServices: false,
  mcpWrite: false,
  mcpSshWrite: false,
  // 전역 호출 키는 다른 앱·실행 중인 앱과 겹치지 않게 끈다
  keymap: { summon: '' },
}

export const project = (id: string, name: string, path: string, tabs: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  name,
  path,
  tabs,
  activeTab: (tabs[0] as { id?: string } | undefined)?.id,
  services: [],
  ...extra,
})

export interface App {
  app: ElectronApplication
  page: Page
  dataDir: string
  close: () => Promise<void>
}

export async function launch(seed: Seed = {}): Promise<App> {
  const dataDir = mkdtempSync(join(tmpdir(), 'wt-e2e-'))
  const projects = seed.projects ?? [project('p1', 'repo', ROOT, [{ id: 't1', kind: 'shell' }])]
  writeFileSync(join(dataDir, 'terminal.json'), JSON.stringify({ projects, activeProject: seed.activeProject ?? 'p1', sshHosts: seed.sshHosts ?? [], sshTags: seed.sshTags ?? {} }))
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ ...SETTINGS, ...(seed.settings ?? {}) }))
  const app = await electron.launch({ executablePath: ELECTRON, args: [ROOT], cwd: ROOT, env: { ...process.env, WT_USER_DATA: dataDir } as Record<string, string> })
  const page = await app.firstWindow()
  await page.waitForSelector('.app .head')
  return {
    app,
    page,
    dataDir,
    close: async () => {
      const pid = app.process().pid
      if (pid) killTree(pid)
      await app.close().catch(() => {})
      try {
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
      } catch {
        // 셸이 아직 폴더를 쥐고 있으면 남는다 (임시 폴더)
      }
    },
  }
}

export function killTree(pid: number): void {
  try {
    if (process.platform === 'win32') execFileSync('taskkill.exe', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' })
    else process.kill(pid, 'SIGKILL')
  } catch {
    // 이미 끝났다
  }
}

export const state = (page: Page): Promise<{ projects: { id: string; tabs: { id: string; kind: string; by?: string }[]; activeTab?: string }[]; activeProject: string }> =>
  page.evaluate(() => window.api.getState()) as never

// ── MCP 클라이언트: Claude Code처럼 앱 실행 파일을 ELECTRON_RUN_AS_NODE=1로 띄워 stdio JSON-RPC ──

export interface Mcp {
  call: (name: string, args?: Record<string, unknown>) => Promise<{ error: boolean; text: string; json: any }>
  rpc: (method: string, params?: unknown) => Promise<any>
  close: () => void
}

export async function mcp(dataDir: string): Promise<Mcp> {
  const child: ChildProcess = spawn(ELECTRON, [join(ROOT, 'out', 'mcp', 'server.cjs')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WHENTERMINAL_DATA_DIR: dataDir },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let buf = ''
  const waiting = new Map<number, (m: any) => void>()
  child.stdout!.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (!line.trim()) continue
      const msg = JSON.parse(line)
      waiting.get(msg.id)?.(msg)
    }
  })
  let next = 1
  const rpc = (method: string, params?: unknown): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, resolve)
      child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      setTimeout(() => reject(new Error(`MCP ${method} timeout`)), 90_000)
    })
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'wt-e2e', version: '1' } })
  child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  return {
    rpc,
    call: async (name, args = {}) => {
      const r = await rpc('tools/call', { name, arguments: args })
      const text: string = r.result?.content?.[0]?.text ?? JSON.stringify(r.error)
      let json: any = null
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
      return { error: !!r.result?.isError || !!r.error, text, json }
    },
    close: () => child.kill(),
  }
}
