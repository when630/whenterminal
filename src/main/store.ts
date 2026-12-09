import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { compileErrorPattern } from '@shared/log-level'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { readJson } from './output'
import { HOME_PROJECT_ID, type AppState, type Project, type ServiceDef, type SshHostDef, type TabDef, type TerminalShell } from '@shared/types'

// userData/terminal.json: 프로젝트와 탭 구성. 셸 출력·상태는 저장하지 않는다 (다시 켜면 탭을 열 때 새 셸)

const newId = (): string => randomUUID().slice(0, 8)

function homeProject(): Project {
  return { id: HOME_PROJECT_ID, name: 'Home', path: homedir(), tabs: [], services: [] }
}

function sanitizeTab(raw: unknown): TabDef | null {
  const t = raw as Partial<TabDef> | null
  if (!t || typeof t.id !== 'string') return null
  if (t.kind === 'services') return { id: t.id, kind: 'services' }
  const title = typeof t.title === 'string' && t.title ? { title: t.title } : {}
  const by = t.by === 'mcp' ? { by: 'mcp' as const } : {}
  if (t.kind === 'ssh') return typeof t.host === 'string' && t.host ? { id: t.id, kind: 'ssh', host: t.host, ...title, ...by } : null
  return { id: t.id, kind: 'shell', ...title, ...(typeof t.shell === 'string' ? { shell: t.shell as TerminalShell } : {}), ...by }
}

const ALIAS = /^[A-Za-z0-9._@-]+$/

/** 앱에서 더한 SSH 호스트 하나. 별칭이 없거나 꼴이 틀리면 null */
export function sanitizeHost(raw: unknown): SshHostDef | null {
  const h = raw as Partial<SshHostDef> | null
  if (!h || typeof h.alias !== 'string' || !ALIAS.test(h.alias.trim())) return null
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const port = typeof h.port === 'number' && Number.isInteger(h.port) && h.port > 0 && h.port < 65536 ? h.port : undefined
  const hostname = str(h.hostname)
  if (!hostname) return null
  return { alias: h.alias.trim(), hostname, ...(str(h.user) ? { user: str(h.user) } : {}), ...(port ? { port } : {}), ...(str(h.identityFile) ? { identityFile: str(h.identityFile) } : {}), ...(str(h.jump) ? { jump: str(h.jump) } : {}) }
}

/** 서비스 정의 하나를 고른다 (저장된 것·화면에서 온 것 모두). 이름·명령이 없으면 null */
export function sanitizeService(raw: unknown): ServiceDef | null {
  const s = raw as Partial<ServiceDef> | null
  if (!s || typeof s.name !== 'string' || !s.name.trim() || typeof s.cmd !== 'string' || !s.cmd.trim()) return null
  const env: Record<string, string> = {}
  if (s.env && typeof s.env === 'object') for (const [k, v] of Object.entries(s.env)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === 'string') env[k] = v
  const port = typeof s.port === 'number' && Number.isInteger(s.port) && s.port > 0 && s.port < 65536 ? s.port : undefined
  // 같은 프로젝트에 없는 id는 쓸 때 건너뛴다 (지운 서비스)
  const after = Array.isArray(s.after) ? [...new Set(s.after.filter((x): x is string => typeof x === 'string' && !!x && x !== s.id))] : []
  let pattern = typeof s.errorPattern === 'string' && s.errorPattern.trim() ? s.errorPattern.trim() : undefined
  if (pattern) {
    try {
      if (!compileErrorPattern(pattern)) throw new Error('bad pattern')
    } catch {
      pattern = undefined
    }
  }
  return {
    id: typeof s.id === 'string' && s.id ? s.id : newId(),
    name: s.name.trim(),
    cmd: s.cmd.trim(),
    ...(typeof s.cwd === 'string' && s.cwd.trim() ? { cwd: s.cwd.trim() } : {}),
    ...(Object.keys(env).length ? { env } : {}),
    ...(port ? { port } : {}),
    autostart: s.autostart === true,
    restart: s.restart === 'never' ? 'never' : 'on-crash',
    ...(pattern ? { errorPattern: pattern } : {}),
    ...(after.length ? { after } : {}),
  }
}

function sanitizeProject(raw: unknown): Project | null {
  const p = raw as Partial<Project> | null
  if (!p || typeof p.id !== 'string' || typeof p.path !== 'string') return null
  let tabs = Array.isArray(p.tabs) ? p.tabs.map(sanitizeTab).filter((t): t is TabDef => !!t) : []
  // 서비스 탭은 프로젝트마다 하나
  tabs = tabs.filter((t, i) => t.kind !== 'services' || tabs.findIndex((x) => x.kind === 'services') === i)
  const services = Array.isArray(p.services) ? p.services.map(sanitizeService).filter((s): s is ServiceDef => !!s) : []
  return { id: p.id, name: typeof p.name === 'string' && p.name ? p.name : basename(p.path), path: p.path, tabs, activeTab: tabs.some((t) => t.id === p.activeTab) ? p.activeTab : tabs[0]?.id, services }
}

export class ProjectStore {
  private readonly file = join(app.getPath('userData'), 'terminal.json')
  private state: AppState

  constructor(private readonly onChange: (state: AppState) => void) {
    const raw = (readJson(this.file) ?? {}) as Partial<AppState>
    const projects = (Array.isArray(raw.projects) ? raw.projects : []).map(sanitizeProject).filter((p): p is Project => !!p)
    if (!projects.some((p) => p.id === HOME_PROJECT_ID)) {
      // 처음 켰을 때는 Home에 셸 탭 하나로 시작한다
      const home = homeProject()
      if (projects.length === 0) {
        const tab: TabDef = { id: newId(), kind: 'shell' }
        home.tabs = [tab]
        home.activeTab = tab.id
      }
      projects.unshift(home)
    }
    const active = projects.some((p) => p.id === raw.activeProject) ? raw.activeProject! : projects[0].id
    const sshHosts = (Array.isArray(raw.sshHosts) ? raw.sshHosts : []).map(sanitizeHost).filter((h): h is SshHostDef => !!h)
    const sshTags: Record<string, string> = {}
    if (raw.sshTags && typeof raw.sshTags === 'object') for (const [k, v] of Object.entries(raw.sshTags)) if (typeof v === 'string' && v.trim()) sshTags[k] = v.trim().toUpperCase().slice(0, 12)
    this.state = { projects, activeProject: active, sshHosts, sshTags }
  }

  get(): AppState {
    return this.state
  }

  project(id: string): Project | undefined {
    return this.state.projects.find((p) => p.id === id)
  }

  /** 탭이 든 프로젝트 */
  projectOfTab(tabId: string): Project | undefined {
    return this.state.projects.find((p) => p.tabs.some((t) => t.id === tabId))
  }

  private commit(next: AppState): AppState {
    this.state = next
    writeFileSync(this.file, JSON.stringify(next, null, 2))
    this.onChange(next)
    return next
  }

  private mapProject(id: string, fn: (p: Project) => Project): AppState {
    return this.commit({ ...this.state, projects: this.state.projects.map((p) => (p.id === id ? fn(p) : p)) })
  }

  /** 폴더로 프로젝트를 더한다 (이미 있으면 그것). select가 false면(MCP) 사람이 보고 있는 프로젝트를 바꾸지 않는다 */
  addProject(path: string, opts: { select?: boolean; name?: string } = {}): Project {
    const select = opts.select !== false
    const found = this.projectByPath(path)
    if (found) {
      if (select) this.select(found.id)
      return found
    }
    const p: Project = { id: newId(), name: opts.name?.trim() || basename(path) || path, path, tabs: [], services: [] }
    this.commit({ ...this.state, projects: [...this.state.projects, p], activeProject: select ? p.id : this.state.activeProject })
    return p
  }

  /** 같은 폴더의 프로젝트 (Home 빼고, 대소문자·끝 구분자 무시) */
  projectByPath(path: string): Project | undefined {
    const norm = (v: string): string => v.replace(/[\\/]+$/, '').toLowerCase()
    return this.state.projects.find((p) => p.id !== HOME_PROJECT_ID && norm(p.path) === norm(path))
  }

  /** 프로젝트를 목록에서 뺀다 (폴더는 건드리지 않는다). 지운 프로젝트의 탭 ID들을 돌려준다 */
  removeProject(id: string): string[] {
    const p = this.project(id)
    if (!p || id === HOME_PROJECT_ID) return []
    const projects = this.state.projects.filter((x) => x.id !== id)
    const at = this.state.projects.indexOf(p)
    const active = this.state.activeProject === id ? projects[Math.min(at, projects.length - 1)].id : this.state.activeProject
    this.commit({ ...this.state, projects, activeProject: active })
    return p.tabs.map((t) => t.id)
  }

  renameProject(id: string, name: string): void {
    const n = name.trim()
    if (n) this.mapProject(id, (p) => ({ ...p, name: n }))
  }

  /** 프로젝트 순서: beforeId 앞으로 (null이면 맨 뒤) */
  moveProject(id: string, beforeId: string | null): void {
    const p = this.project(id)
    if (!p || id === beforeId) return
    const rest = this.state.projects.filter((x) => x.id !== id)
    const at = beforeId ? rest.findIndex((x) => x.id === beforeId) : -1
    rest.splice(at < 0 ? rest.length : at, 0, p)
    this.commit({ ...this.state, projects: rest })
  }

  select(id: string): void {
    if (this.project(id) && this.state.activeProject !== id) this.commit({ ...this.state, activeProject: id })
  }

  /** 셸 탭을 더한다. select=false면 지금 보고 있는 탭·프로젝트를 바꾸지 않는다 (MCP가 연 탭) */
  addTab(projectId: string, shell?: TerminalShell, opts: { select?: boolean; by?: 'mcp' } = {}): TabDef | null {
    return this.pushTab(projectId, { id: newId(), kind: 'shell', ...(shell ? { shell } : {}), ...(opts.by ? { by: opts.by } : {}) }, opts.select ?? true)
  }

  /** SSH 탭을 더한다 */
  addSshTab(projectId: string, alias: string): TabDef | null {
    return this.pushTab(projectId, { id: newId(), kind: 'ssh', host: alias }, true)
  }

  private pushTab(projectId: string, tab: TabDef, select: boolean): TabDef | null {
    if (!this.project(projectId)) return null
    this.commit({
      ...this.state,
      activeProject: select ? projectId : this.state.activeProject,
      projects: this.state.projects.map((p) => (p.id === projectId ? { ...p, tabs: [...p.tabs, tab], activeTab: select || !p.activeTab ? tab.id : p.activeTab } : p)),
    })
    return tab
  }

  saveSshHost(def: SshHostDef, previousAlias?: string): void {
    const hosts = this.state.sshHosts.filter((h) => h.alias !== def.alias && h.alias !== previousAlias)
    this.commit({ ...this.state, sshHosts: [...hosts, def].sort((a, b) => a.alias.localeCompare(b.alias)) })
  }

  removeSshHost(alias: string): void {
    this.commit({ ...this.state, sshHosts: this.state.sshHosts.filter((h) => h.alias !== alias) })
  }

  setSshTag(alias: string, tag: string): void {
    const sshTags = { ...this.state.sshTags }
    const t = tag.trim().toUpperCase().slice(0, 12)
    if (t) sshTags[alias] = t
    else delete sshTags[alias]
    this.commit({ ...this.state, sshTags })
  }

  closeTab(tabId: string): void {
    const p = this.projectOfTab(tabId)
    if (!p) return
    const at = p.tabs.findIndex((t) => t.id === tabId)
    const tabs = p.tabs.filter((t) => t.id !== tabId)
    const activeTab = p.activeTab === tabId ? tabs[Math.min(at, tabs.length - 1)]?.id : p.activeTab
    this.mapProject(p.id, (x) => ({ ...x, tabs, activeTab }))
  }

  selectTab(tabId: string): void {
    const p = this.projectOfTab(tabId)
    if (!p) return
    if (p.activeTab === tabId && this.state.activeProject === p.id) return
    this.commit({ ...this.state, activeProject: p.id, projects: this.state.projects.map((x) => (x.id === p.id ? { ...x, activeTab: tabId } : x)) })
  }

  renameTab(tabId: string, title: string): void {
    const p = this.projectOfTab(tabId)
    if (!p) return
    const t = title.trim()
    this.mapProject(p.id, (x) => ({
      ...x,
      tabs: x.tabs.map((tab) => {
        if (tab.id !== tabId) return tab
        const { title: _old, ...rest } = tab
        return t ? { ...rest, title: t } : rest
      }),
    }))
  }

  /** 탭 순서: 같은 프로젝트 안에서 beforeId 앞으로 (null이면 맨 뒤) */
  moveTab(tabId: string, beforeId: string | null): void {
    const p = this.projectOfTab(tabId)
    if (!p || tabId === beforeId) return
    const tab = p.tabs.find((t) => t.id === tabId)!
    const rest = p.tabs.filter((t) => t.id !== tabId)
    const at = beforeId ? rest.findIndex((t) => t.id === beforeId) : -1
    rest.splice(at < 0 ? rest.length : at, 0, tab)
    this.mapProject(p.id, (x) => ({ ...x, tabs: rest }))
  }

  /** 그 프로젝트의 서비스 탭을 지금 탭으로 (없으면 만든다) */
  openServicesTab(projectId: string): string | null {
    const p = this.project(projectId)
    if (!p) return null
    const found = p.tabs.find((t) => t.kind === 'services')
    if (found) {
      this.selectTab(found.id)
      return found.id
    }
    const tab: TabDef = { id: newId(), kind: 'services' }
    this.commit({ ...this.state, activeProject: projectId, projects: this.state.projects.map((x) => (x.id === projectId ? { ...x, tabs: [...x.tabs, tab], activeTab: tab.id } : x)) })
    return tab.id
  }

  /** 그 프로젝트에 서비스 탭이 없으면 만든다 (지금 탭은 바꾸지 않는다, MCP가 서비스를 더할 때) */
  ensureServicesTab(projectId: string): void {
    const p = this.project(projectId)
    if (!p || p.tabs.some((t) => t.kind === 'services')) return
    const tab: TabDef = { id: newId(), kind: 'services' }
    this.mapProject(projectId, (x) => ({ ...x, tabs: [...x.tabs, tab], activeTab: x.activeTab ?? tab.id }))
  }

  /** 서비스를 더하거나 고친다 (id가 같은 것이 있으면 고침) */
  saveService(projectId: string, def: ServiceDef): void {
    this.mapProject(projectId, (p) => {
      const at = p.services.findIndex((s) => s.id === def.id)
      const services = at < 0 ? [...p.services, def] : p.services.map((s) => (s.id === def.id ? def : s))
      return { ...p, services }
    })
  }

  removeService(serviceId: string): void {
    const p = this.projectOfService(serviceId)
    if (p) this.mapProject(p.id, (x) => ({ ...x, services: x.services.filter((s) => s.id !== serviceId) }))
  }

  projectOfService(serviceId: string): Project | undefined {
    return this.state.projects.find((p) => p.services.some((s) => s.id === serviceId))
  }

  service(serviceId: string): ServiceDef | undefined {
    return this.projectOfService(serviceId)?.services.find((s) => s.id === serviceId)
  }

  setTabShell(tabId: string, shell: TerminalShell): void {
    const p = this.projectOfTab(tabId)
    if (p) this.mapProject(p.id, (x) => ({ ...x, tabs: x.tabs.map((t) => (t.id === tabId ? { ...t, shell } : t)) }))
  }
}
