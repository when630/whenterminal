import type { Settings } from '@shared/keymap'
import { compileErrorPattern } from '@shared/log-level'
import { PROMPT_END, toLines } from '@shared/text'
import type { McpLogEntry, Project, ServiceDef, TabDef, TerminalShell } from '@shared/types'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { Ctx, PostRoute } from './bridge'
import type { PtyManager } from './pty'
import type { ServiceManager } from './services'
import { sanitizeService, type ProjectStore } from './store'

// MCP 쓰기 도구 (로컬 통로의 POST 길). 안전장치:
// - 설정 MCP의 'Run commands and control services'가 꺼져 있으면 모두 거절 (기본 꺼짐)
// - SSH 탭은 'Allow writes to SSH tabs'를 따로 켜야 한다 (원격 서버에 명령이 간다)
// - 사람이 최근 5초 안에 친 탭에는 넣지 않는다: run_command는 같은 프로젝트에 새 탭을 열어 거기서 돌리고, send_keys는 거절
// - MCP가 연 탭은 TabDef.by='mcp'(탭에 MCP 표시)이고, 사람이 보고 있는 탭·프로젝트를 바꾸지 않는다
// - 한 일은 모두 MCP 기록에 남는다 (설정 MCP 화면, 아래 줄 안내)
// - add_project·add_service도 같은 설정을 따른다 (서비스 명령은 셸 명령과 같으므로). 프로젝트 폴더는 지우거나 만들지 않는다
// 명령이 끝났는지: 셸 통합(OSC 133)이 있는 셸(pwsh·bash·zsh)은 D 표시(+ 다음 프롬프트의 B)로 보고 종료 코드도 받는다.
// 표시가 없는 셸(cmd·WSL·SSH 원격)은 추측: 출력이 0.8초 잠잠하고 마지막 줄이 프롬프트면 끝, 종료 코드는 null

const HUMAN_MS = 5_000
const QUIET_MS = 800
const FIRST_PROMPT_MS = 10_000
const RUN_DEFAULT_S = 60
const RUN_MAX_S = 600
const OUTPUT_LINES = 400

interface Waited {
  done: boolean
  exited: boolean
  /** 셸 통합으로 받은 종료 코드 */
  code?: number
  /** 셸 통합으로 안 명령 출력의 처음(C)·끝(D) 위치 */
  from?: number
  to?: number
}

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
  const waitPrompt = (tabId: string, since: number, timeoutMs: number, minLines: number): Promise<Waited> =>
    new Promise((resolve) => {
      let quiet: ReturnType<typeof setTimeout> | undefined
      const finish = (r: Waited): void => {
        clearTimeout(quiet)
        clearTimeout(limit)
        off()
        resolve(r)
      }
      const check = (quietNow: boolean): void => {
        if (!d.ptys.isAlive(tabId)) return finish({ done: true, exited: true })
        // 셸 통합: 명령의 D(끝) 뒤에 다음 프롬프트의 B가 왔거나, D 뒤로 잠잠하면 끝
        const marks = d.ptys.marksSince(tabId, since)
        const dMark = marks.find((m) => m.kind === 'D')
        if (dMark && (quietNow || marks.some((m) => m.kind === 'B' && m.pos > dMark.pos))) {
          const cMark = marks.find((m) => m.kind === 'C' && m.pos < dMark.pos)
          return finish({ done: true, exited: false, code: dMark.code, from: cMark?.pos, to: dMark.pos })
        }
        if (!quietNow) return
        // 표시가 없는 셸: 잠잠하고 마지막 줄이 프롬프트면 끝 (셸 통합 셸이라도 첫 프롬프트를 기다릴 때는 이쪽)
        if (d.ptys.integrated(tabId) && minLines > 1) return
        const lines = toLines(d.ptys.rawSince(tabId, since))
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
        if (lines.length >= minLines && PROMPT_END.test(lines[lines.length - 1].trimEnd())) finish({ done: true, exited: false })
      }
      const arm = (): void => {
        check(false)
        clearTimeout(quiet)
        quiet = setTimeout(() => check(true), QUIET_MS)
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
        let output: string[]
        if (r.to !== undefined) {
          // 셸 통합: C(명령 시작)~D(끝) 사이가 출력. C가 없는 셸(PSReadLine 없는 PowerShell 등)은 메아리된 명령 줄을 뺀다
          output = toLines(d.ptys.rawRange(t.id, r.from ?? since, r.to))
          if (r.from === undefined) output = output.slice(1)
          while (output.length && !output[output.length - 1].trim()) output.pop()
          while (output.length && !output[0].trim()) output.shift()
        } else {
          const lines = toLines(d.ptys.rawSince(t.id, since))
          while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
          // 첫 줄은 메아리된 명령, 끝났으면 마지막 줄은 새 프롬프트
          output = lines.slice(1, r.done && !r.exited ? -1 : undefined)
        }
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
          exitCode: r.code ?? null,
          shellIntegration: d.ptys.integrated(t.id),
          ...(created ? { newTab: true } : {}),
          ...(r.done ? {} : { hint: `아직 끝나지 않았어요 (${timeout / 1000}초). 명령은 계속 돌아요. read_tab에 since: cursor로 이어 읽거나 send_keys로 Ctrl+C를 보내세요` }),
          ...(note ? { note } : {}),
        }
        const status: McpLogEntry['result'] = !r.done ? 'timeout' : r.code !== undefined && r.code !== 0 ? 'error' : note ? 'new-tab' : 'ok'
        return logged(ctx, 'run_command', tabLabel(p, t), command, status, result, r.code !== undefined && r.code !== 0 ? `exit ${r.code}${note ? ` · ${note}` : ''}` : note)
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

    '/add-project': async (b, ctx) => {
      requireWrite()
      const path = str(b.path)
      if (!path || !isAbsolute(path)) throw new Error('path는 프로젝트 폴더의 절대 경로예요')
      if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`폴더가 없어요: ${path}`)
      const before = d.store.projectByPath(path)
      const p = d.store.addProject(path, { select: false, name: str(b.name) })
      const result = { project: p.id, name: p.name, path: p.path, created: !before, ...(before ? { note: '이미 있는 프로젝트예요' } : {}) }
      return logged(ctx, 'add_project', p.name, p.path, 'ok', result, before ? '이미 있음' : undefined)
    },

    '/add-service': async (b, ctx) => {
      requireWrite()
      const p = d.findProject(str(b.project))
      if (!p) throw new Error('project가 필요해요 (list_projects의 이름·id, 또는 add_project로 먼저 더하세요)')
      const name = str(b.name)
      const cmd = typeof b.cmd === 'string' ? b.cmd.replace(/\r?\n/g, ' ').trim() : ''
      if (!name || !cmd) throw new Error('name과 cmd가 필요해요')
      const cwd = str(b.cwd)
      if (cwd) {
        const full = isAbsolute(cwd) ? cwd : join(p.path, cwd)
        if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error(`폴더가 없어요: ${full}`)
      }
      const port = b.port === undefined || b.port === null ? undefined : Number(b.port)
      if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('port는 1~65535 정수예요')
      const errorPattern = str(b.errorPattern)
      if (errorPattern) {
        try {
          if (!compileErrorPattern(errorPattern)) throw new Error('bad pattern')
        } catch {
          throw new Error(`errorPattern이 정규식이 아니에요: ${errorPattern}`)
        }
      }
      const restart = b.restart === undefined ? undefined : str(b.restart)
      if (restart !== undefined && restart !== 'never' && restart !== 'on-crash') throw new Error('restart는 never·on-crash 중 하나예요')
      // 같은 이름이 있으면 그것을 고친다 (다시 불러도 겹치지 않게)
      const existing = p.services.find((s) => s.name.toLowerCase() === name.toLowerCase())
      // 먼저 RUNNING이어야 하는 서비스: 같은 프로젝트의 이름·id
      let after = existing?.after
      if (b.after !== undefined) {
        if (!Array.isArray(b.after)) throw new Error('after는 서비스 이름 목록이에요')
        after = b.after.map((x) => {
          const key = String(x).toLowerCase()
          const hit = p.services.find((s) => s.id === x || s.name.toLowerCase() === key)
          if (!hit) throw new Error(`after의 서비스를 찾지 못했어요: ${String(x)} (같은 프로젝트의 서비스 이름)`)
          if (hit.name.toLowerCase() === name.toLowerCase()) throw new Error('자기 자신을 after에 넣을 수 없어요')
          return hit.id
        })
      }
      const def = sanitizeService({
        ...(existing ?? {}),
        name,
        cmd,
        cwd,
        env: b.env && typeof b.env === 'object' ? b.env : existing?.env,
        port: port ?? (b.port === null ? undefined : existing?.port),
        autostart: typeof b.autostart === 'boolean' ? b.autostart : (existing?.autostart ?? false),
        restart: restart ?? existing?.restart ?? 'on-crash',
        errorPattern: errorPattern ?? existing?.errorPattern,
        after,
      })
      if (!def) throw new Error('서비스 정의가 올바르지 않아요')
      d.store.saveService(p.id, def)
      d.store.ensureServicesTab(p.id)
      if (b.start === true) {
        const status = d.services.state(def.id).status
        if (status === 'running' || status === 'starting' || status === 'restarting') d.services.restart(def.id)
        else d.services.start(def.id)
      }
      const result = {
        service: def.id,
        name: def.name,
        project: p.name,
        created: !existing,
        definition: { cmd: def.cmd, cwd: def.cwd ?? null, port: def.port ?? null, restart: def.restart, autostart: def.autostart, errorPattern: def.errorPattern ?? null, env: Object.keys(def.env ?? {}), after: (def.after ?? []).map((id) => p.services.find((s) => s.id === id)?.name ?? id) },
        status: d.services.state(def.id).status,
        ...(b.start === true ? { hint: 'wait_for_service로 RUNNING이 될 때까지 기다리고, service_logs로 로그를 보세요' } : {}),
      }
      return logged(ctx, 'add_service', `${p.name} / ${def.name}`, def.cmd, 'ok', result, existing ? '이미 있던 서비스를 고침' : undefined)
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
