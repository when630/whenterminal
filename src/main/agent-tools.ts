import type { Settings } from '@shared/keymap'
import { PROMPT_END, toLines } from '@shared/text'
import type { McpLogEntry, Project, ServiceDef, TabDef, TerminalShell } from '@shared/types'
import type { Ctx, PostRoute } from './bridge'
import type { PtyManager } from './pty'
import type { ServiceManager } from './services'
import type { ProjectStore } from './store'

// MCP 쓰기 도구 (로컬 통로의 POST 길). 안전장치:
// - 설정 MCP의 'Run commands and control services'가 꺼져 있으면 모두 거절 (기본 꺼짐)
// - SSH 탭은 'Allow writes to SSH tabs'를 따로 켜야 한다 (원격 서버에 명령이 간다)
// - 사람이 최근 5초 안에 친 탭에는 넣지 않는다: run_command는 같은 프로젝트에 새 탭을 열어 거기서 돌리고, send_keys는 거절
// - MCP가 연 탭은 TabDef.by='mcp'(탭에 MCP 표시)이고, 사람이 보고 있는 탭·프로젝트를 바꾸지 않는다
// - 한 일은 모두 MCP 기록에 남는다 (설정 MCP 화면, 아래 줄 안내)
// 명령이 끝났는지는 셸 통합 없이 본다: 출력이 0.8초 잠잠하고 마지막 줄이 프롬프트면 끝 (렌더러 명령 끝남 알림과 같은 규칙).
// 그래서 종료 코드는 모른다 (셸 통합 OSC 133은 M4)

const HUMAN_MS = 5_000
const QUIET_MS = 800
const FIRST_PROMPT_MS = 10_000
const RUN_DEFAULT_S = 60
const RUN_MAX_S = 600
const OUTPUT_LINES = 400

interface Deps {
  store: ProjectStore
  ptys: PtyManager
  services: ServiceManager
  settings: () => Settings
  /** 탭의 셸(SSH 탭은 ssh)을 띄운다. 떠 있으면 그대로 */
  ensurePty: (tabId: string) => void
  findProject: (key: string | undefined) => Project | undefined
  findService: (key: string | undefined, project: string | undefined) => { def: ServiceDef; project: Project }
  log: (entry: McpLogEntry) => void
}

const KEYS: Record<string, string> = {
  Enter: '\r',
  'Ctrl+C': '\x03',
  'Ctrl+D': '\x04',
  'Ctrl+Z': '\x1a',
  'Ctrl+L': '\x0c',
  Up: '\x1b[A',
  Down: '\x1b[B',
  Tab: '\t',
  Esc: '\x1b',
}
export const KEY_NAMES = Object.keys(KEYS)

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

export function agentRoutes(d: Deps): Record<string, PostRoute> {
  /** 진행 중인 run_command (탭마다 하나) */
  const running = new Set<string>()

  const requireWrite = (): void => {
    if (!d.settings().mcpWrite) throw new Error("쓰기 도구가 꺼져 있어요. WHENTERMINAL 설정 > MCP에서 'Run commands and control services'를 켜야 해요")
  }

  const tabLabel = (p: Project, t: TabDef): string => `${p.name} / ${t.kind === 'ssh' ? `ssh ${t.host}` : (t.title ?? d.ptys.info(t.id)?.shell ?? 'shell')}`

  /** 기록을 남기고 결과를 그대로 돌려준다 */
  const logged = <T>(ctx: Ctx, tool: string, target: string, detail: string, result: McpLogEntry['result'], value: T, note?: string): T => {
    d.log({ at: Date.now(), client: ctx.client, tool, target, detail: detail.slice(0, 300), result, ...(note ? { note } : {}) })
    return value
  }
  const blocked = (ctx: Ctx, tool: string, target: string, detail: string, message: string): never => {
    d.log({ at: Date.now(), client: ctx.client, tool, target, detail: detail.slice(0, 300), result: 'blocked', note: message })
    throw new Error(message)
  }

  const findTab = (id: string | undefined): { p: Project; t: TabDef } => {
    const p = id ? d.store.projectOfTab(id) : undefined
    const t = p?.tabs.find((x) => x.id === id)
    if (!p || !t) throw new Error(`탭을 찾지 못했어요: ${id ?? ''}. list_tabs로 id를 확인하세요`)
    if (t.kind === 'services') throw new Error('서비스 탭에는 명령을 넣을 수 없어요. start_service·stop_service를 쓰세요')
    return { p, t }
  }

  /**
   * 출력이 잠잠해지고 마지막 줄이 프롬프트일 때까지 기다린다. since 뒤의 줄이 minLines보다 적으면 아직 아니다
   * (명령을 넣은 직후에는 메아리된 명령 줄 하나뿐이다)
   */
  const waitPrompt = (tabId: string, since: number, timeoutMs: number, minLines: number): Promise<{ done: boolean; exited: boolean }> =>
    new Promise((resolve) => {
      let quiet: ReturnType<typeof setTimeout> | undefined
      const finish = (r: { done: boolean; exited: boolean }): void => {
        clearTimeout(quiet)
        clearTimeout(limit)
        off()
        resolve(r)
      }
      const check = (): void => {
        if (!d.ptys.isAlive(tabId)) return finish({ done: true, exited: true })
        const lines = toLines(d.ptys.rawSince(tabId, since))
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
        if (lines.length >= minLines && PROMPT_END.test(lines[lines.length - 1].trimEnd())) finish({ done: true, exited: false })
      }
      const arm = (): void => {
        clearTimeout(quiet)
        quiet = setTimeout(check, QUIET_MS)
      }
      const off = d.ptys.watch(tabId, arm)
      const limit = setTimeout(() => finish({ done: false, exited: !d.ptys.isAlive(tabId) }), timeoutMs)
      arm()
    })

  /** 새로 띄운 셸이면 첫 프롬프트까지 기다린다 (그 전에 넣은 글자는 사라질 수 있다) */
  const ready = async (tabId: string): Promise<void> => {
    if (d.ptys.isAlive(tabId)) return
    d.ensurePty(tabId)
    await waitPrompt(tabId, 0, FIRST_PROMPT_MS, 1)
  }

  /** 프로젝트에서 MCP가 다시 쓸 수 있는 셸 탭 (MCP가 열었고, 사람이 치고 있지 않고, 도는 명령이 없는 것). 없으면 새로 */
  const mcpTab = (p: Project, shell?: TerminalShell): { t: TabDef; created: boolean } => {
    const reuse = !shell && p.tabs.find((t) => t.kind === 'shell' && t.by === 'mcp' && !running.has(t.id) && d.ptys.sinceHuman(t.id) > HUMAN_MS)
    if (reuse) return { t: reuse, created: false }
    const t = d.store.addTab(p.id, shell, { select: false, by: 'mcp' })
    if (!t) throw new Error('탭을 만들지 못했어요')
    return { t, created: true }
  }

  return {
    '/open-tab': async (b, ctx) => {
      requireWrite()
      const p = d.findProject(str(b.project)) ?? d.store.project(d.store.get().activeProject)!
      const t = d.store.addTab(p.id, str(b.shell) as TerminalShell | undefined, { select: false, by: 'mcp' })
      if (!t) throw new Error('탭을 만들지 못했어요')
      await ready(t.id)
      return logged(ctx, 'open_tab', tabLabel(p, t), str(b.shell) ?? 'default shell', 'ok', { tab: t.id, project: p.name, shell: d.ptys.info(t.id)?.shell ?? null })
    },

    '/run': async (b, ctx) => {
      requireWrite()
      const command = typeof b.command === 'string' ? b.command.replace(/\r?\n/g, ' ').trim() : ''
      if (!command) throw new Error('command가 필요해요')
      const timeout = Math.min(RUN_MAX_S, Math.max(1, Number(b.timeout) || RUN_DEFAULT_S)) * 1000
      let target: { p: Project; t: TabDef }
      let note: string | undefined
      let created = false
      if (str(b.tab)) {
        target = findTab(str(b.tab))
        const label = tabLabel(target.p, target.t)
        if (target.t.kind === 'ssh') {
          if (!d.settings().mcpSshWrite) blocked(ctx, 'run_command', label, command, "SSH 탭에는 명령을 넣지 않아요. WHENTERMINAL 설정 > MCP에서 'Allow writes to SSH tabs'를 켜야 해요")
          if (d.ptys.sinceHuman(target.t.id) <= HUMAN_MS) blocked(ctx, 'run_command', label, command, '사람이 지금 이 SSH 탭을 쓰고 있어요. 잠시 뒤에 다시 하세요')
        } else if (d.ptys.sinceHuman(target.t.id) <= HUMAN_MS) {
          // 사람이 쓰는 탭에 끼어들지 않고 같은 프로젝트의 MCP 탭에서 돌린다
          const m = mcpTab(target.p, target.t.shell)
          note = `사람이 방금 그 탭을 썼어서 ${m.created ? '새 탭' : 'MCP 탭'}(${m.t.id})에서 돌렸어요`
          target = { p: target.p, t: m.t }
          created = m.created
        }
      } else {
        const p = d.findProject(str(b.project)) ?? d.store.project(d.store.get().activeProject)!
        const m = mcpTab(p)
        target = { p, t: m.t }
        created = m.created
      }
      const { p, t } = target
      if (running.has(t.id)) throw new Error(`그 탭(${t.id})에서 MCP가 넣은 명령이 아직 돌고 있어요. read_tab으로 보거나 send_keys로 Ctrl+C를 보내세요`)
      running.add(t.id)
      const started = Date.now()
      try {
        await ready(t.id)
        const since = d.ptys.total(t.id)
        if (!d.ptys.writeAgent(t.id, `${command}\r`)) throw new Error('셸에 글자를 넣지 못했어요')
        const r = await waitPrompt(t.id, since, timeout, 2)
        const lines = toLines(d.ptys.rawSince(t.id, since))
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
        // 첫 줄은 메아리된 명령, 끝났으면 마지막 줄은 새 프롬프트
        let output = lines.slice(1, r.done && !r.exited ? -1 : undefined)
        const truncated = output.length > OUTPUT_LINES
        if (truncated) output = output.slice(-OUTPUT_LINES)
        const result = {
          tab: t.id,
          project: p.name,
          finished: r.done,
          shellExited: r.exited,
          output,
          truncated,
          cursor: d.ptys.total(t.id),
          durationMs: Date.now() - started,
          exitCode: null,
          ...(created ? { newTab: true } : {}),
          ...(r.done ? {} : { hint: `아직 끝나지 않았어요 (${timeout / 1000}초). 명령은 계속 돌아요. read_tab에 since: cursor로 이어 읽거나 send_keys로 Ctrl+C를 보내세요` }),
          ...(note ? { note } : {}),
        }
        return logged(ctx, 'run_command', tabLabel(p, t), command, r.done ? (note ? 'new-tab' : 'ok') : 'timeout', result, note)
      } finally {
        running.delete(t.id)
      }
    },

    '/send-keys': async (b, ctx) => {
      requireWrite()
      const { p, t } = findTab(str(b.tab))
      const label = tabLabel(p, t)
      const key = str(b.key)
      const text = typeof b.text === 'string' ? b.text : undefined
      if (!key && !text) throw new Error('text나 key가 필요해요')
      if (key && !KEYS[key]) throw new Error(`key는 ${KEY_NAMES.join(', ')} 중 하나예요`)
      const detail = key ?? JSON.stringify(text)
      if (t.kind === 'ssh' && !d.settings().mcpSshWrite) blocked(ctx, 'send_keys', label, detail, "SSH 탭에는 보내지 않아요. 설정 > MCP에서 'Allow writes to SSH tabs'를 켜야 해요")
      // Ctrl+C로 MCP가 시킨 명령을 멈추는 것은 사람이 친 직후에도 막지 않는다 (MCP 탭이면)
      if (d.ptys.sinceHuman(t.id) <= HUMAN_MS && !(t.by === 'mcp' && key === 'Ctrl+C')) blocked(ctx, 'send_keys', label, detail, '사람이 지금 이 탭을 쓰고 있어요. 끼어들지 않아요')
      if (!d.ptys.isAlive(t.id)) throw new Error('그 탭의 셸이 떠 있지 않아요')
      d.ptys.writeAgent(t.id, (text ?? '').replace(/\r?\n/g, '\r') + (key ? KEYS[key] : ''))
      return logged(ctx, 'send_keys', label, detail, 'ok', { tab: t.id, sent: true, cursor: d.ptys.total(t.id) })
    },

    '/service': async (b, ctx) => {
      requireWrite()
      const action = str(b.action)
      if (action !== 'start' && action !== 'stop' && action !== 'restart') throw new Error('action은 start·stop·restart 중 하나예요')
      const { def, project } = d.findService(str(b.service), str(b.project))
      if (action === 'start') d.services.start(def.id)
      else if (action === 'stop') d.services.stop(def.id)
      else d.services.restart(def.id)
      return logged(ctx, `${action}_service`, `${project.name} / ${def.name}`, def.cmd, 'ok', { service: def.id, name: def.name, action, status: d.services.state(def.id).status })
    },
  }
}
