import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ACTIONS, THEMES, type ActionId } from '@shared/keymap'
import { HOME_PROJECT_ID, serviceTermId, type BranchInfo, type ShellOption } from '@shared/types'
import { useAppInfo, useAppState, useKeymap, useMode, useServiceStates, useSettings, useTheme, useUpdate } from './state'
import { actionFor } from './keys'
import { disposeTab, focusTab, setActiveTab, setKeymap, setNamer, useTabMetas } from './terminals'
import { Header, tabTitle } from './Header'
import { Sidebar } from './Sidebar'
import { TerminalPane } from './TerminalPane'
import { Palette, type PaletteItem } from './Palette'
import { SettingsScreen } from './SettingsScreen'
import { ServicesPane } from './ServicesPane'
import { chipClass, STATUS_LABEL } from './services-ui'
import { FolderIcon, HomeIcon, PaletteIcon, PlayIcon, PlusIcon, RestartIcon, StopIcon, TerminalIcon } from './icons'

const CONFIRM_MS = 3000

export function App(): React.JSX.Element {
  const state = useAppState()
  const settings = useSettings()
  const keymap = useKeymap(settings)
  const mode = useMode()
  const info = useAppInfo()
  const update = useUpdate()
  const metas = useTabMetas()
  const svcStates = useServiceStates()
  useTheme(settings)

  const [palette, setPalette] = useState<'all' | 'projects' | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [finding, setFinding] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [armed, setArmed] = useState<{ key: string; at: number } | null>(null)
  const [flash, setFlash] = useState<{ text: string; bad?: boolean } | null>(null)
  const [branch, setBranch] = useState<BranchInfo | null>(null)
  const [shells, setShells] = useState<ShellOption[]>([])
  const [addingService, setAddingService] = useState(false)

  const project = state?.projects.find((p) => p.id === state.activeProject) ?? state?.projects[0]
  const tab = project?.tabs.find((t) => t.id === project.activeTab) ?? project?.tabs[0]
  const mac = info?.platform === 'darwin'
  const sidebar = mode === 'window' && settings.sidebar

  useEffect(() => void window.api.shells().then(setShells), [])
  useEffect(() => setKeymap(keymap), [keymap])
  useEffect(() => setActiveTab(tab?.id ?? null), [tab?.id])
  useEffect(() => {
    setNamer((tabId) => {
      const p = state?.projects.find((x) => x.tabs.some((t) => t.id === tabId))
      const t = p?.tabs.find((x) => x.id === tabId)
      return p && t ? `${p.name} / ${tabTitle(t, metas[tabId])}` : tabId
    })
  }, [state, metas])

  // 닫힌 탭의 화면을 버린다 (메인이 셸을 이미 끝냈다)
  const known = useRef(new Set<string>())
  useEffect(() => {
    if (!state) return
    const now = new Set(state.projects.flatMap((p) => [...p.tabs.map((t) => t.id), ...p.services.map((x) => serviceTermId(x.id))]))
    for (const id of known.current) if (!now.has(id)) disposeTab(id)
    known.current = now
  }, [state])

  // 안내 한 줄은 잠시 뒤 사라진다
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 4000)
    return () => clearTimeout(t)
  }, [flash])
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(null), CONFIRM_MS)
    return () => clearTimeout(t)
  }, [armed])

  // 브랜치: 프로젝트를 바꿀 때·창 포커스·30초마다
  useEffect(() => {
    if (!project) return
    let alive = true
    const read = (): void => void window.api.branch(project.id).then((b) => alive && setBranch(b))
    read()
    const t = setInterval(read, 30_000)
    window.addEventListener('focus', read)
    return () => {
      alive = false
      clearInterval(t)
      window.removeEventListener('focus', read)
    }
  }, [project?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => window.api.onOpenSettings(() => setSettingsOpen(true)), [])
  useEffect(
    () =>
      window.api.onNavigate((tabId) => {
        setPalette(null)
        setSettingsOpen(false)
        requestAnimationFrame(() => focusTab(tabId))
      }),
    [],
  )

  const refocus = useCallback(() => {
    if (tab) requestAnimationFrame(() => focusTab(tab.id))
  }, [tab])

  /** 두 번 눌러야 하는 동작: 처음 누르면 armed, 3초 안에 다시 누르면 true */
  const confirmTwice = (key: string): boolean => {
    if (armed && armed.key === key && Date.now() - armed.at < CONFIRM_MS) {
      setArmed(null)
      return true
    }
    setArmed({ key, at: Date.now() })
    return false
  }

  const closeTab = (id: string): void => {
    const m = metas[id]
    // 셸이 끝났거나 아직 안 뜬 탭은 바로 닫는다
    if (m?.exited === undefined && m?.info && !confirmTwice(`tab:${id}`)) {
      setFlash({ text: '한 번 더 누르면 탭을 닫아요. 셸도 끝나요' })
      return
    }
    void window.api.closeTab(id)
  }

  const removeProject = (id: string): void => {
    if (!confirmTwice(`project:${id}`)) {
      setFlash({ text: '한 번 더 누르면 목록에서 빼요. 탭의 셸은 끝나고 폴더는 그대로예요' })
      return
    }
    void window.api.removeProject(id)
  }

  const addProject = (): void => void window.api.addProject()
  const newTab = (shell?: ShellOption['id']): void => {
    if (project) void window.api.addTab(project.id, shell)
  }
  const stepTab = (dir: 1 | -1): void => {
    if (!project || !tab || project.tabs.length < 2) return
    const i = project.tabs.findIndex((t) => t.id === tab.id)
    void window.api.selectTab(project.tabs[(i + dir + project.tabs.length) % project.tabs.length].id)
  }
  const stepProject = (dir: 1 | -1): void => {
    if (!state || !project || state.projects.length < 2) return
    const i = state.projects.findIndex((p) => p.id === project.id)
    void window.api.selectProject(state.projects[(i + dir + state.projects.length) % state.projects.length].id)
  }
  const toggleSidebar = (): void => {
    if (mode !== 'window') return setFlash({ text: '사이드바는 일반 창에서만 보여요' })
    void window.api.setSettings({ sidebar: !settings.sidebar })
  }

  const runAction = (id: ActionId): void => {
    switch (id) {
      case 'palette':
        return setPalette((p) => (p === 'all' ? null : 'all'))
      case 'projectPicker':
        return setPalette((p) => (p === 'projects' ? null : 'projects'))
      case 'nextProject':
        return stepProject(1)
      case 'prevProject':
        return stepProject(-1)
      case 'newTab':
        return newTab()
      case 'closeTab':
        return tab ? closeTab(tab.id) : undefined
      case 'nextTab':
        return stepTab(1)
      case 'prevTab':
        return stepTab(-1)
      case 'renameTab':
        return tab ? setRenaming(tab.id) : undefined
      case 'find':
        return setFinding((f) => !f)
      case 'toggleMode':
        return void window.api.toggleMode()
      case 'toggleSidebar':
        return toggleSidebar()
      case 'addProject':
        return addProject()
      case 'openSettings':
        return setSettingsOpen((o) => !o)
      case 'services':
        return project ? void window.api.openServices(project.id) : undefined
      case 'summon':
        return void window.api.hideWindow()
    }
  }
  const runRef = useRef(runAction)
  runRef.current = runAction

  // 앱 키: 캡처 단계에서 먼저 본다. 터미널은 앱 키를 셸로 보내지 않는다 (terminals.ts attachCustomKeyEventHandler)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const id = actionFor(e, keymap)
      if (!id) return
      // 설정 층은 스스로 키를 받는다 (설정 열고 닫기만 여기서)
      if (settingsOpen && id !== 'openSettings') return
      const own = (e.target as HTMLElement | null)?.closest?.('[data-keys-own]')
      if (own && id !== 'palette' && id !== 'projectPicker') return
      e.preventDefault()
      e.stopPropagation()
      runRef.current(id)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [keymap, settingsOpen])

  const paletteItems = useMemo((): PaletteItem[] => {
    if (!state) return []
    const projectItems: PaletteItem[] = state.projects.map((p) => ({
      id: `project:${p.id}`,
      group: 'Projects',
      label: p.name,
      detail: p.path,
      icon: p.id === HOME_PROJECT_ID ? <HomeIcon className="ico sm" /> : <FolderIcon className="ico sm" />,
      run: () => void window.api.selectProject(p.id),
    }))
    const addItem: PaletteItem = { id: 'action:addProject', group: 'Projects', label: 'Add project…', keys: keymap.addProject, icon: <PlusIcon className="ico sm" />, run: addProject }
    if (palette === 'projects') return [...projectItems, addItem]
    const tabItems: PaletteItem[] = state.projects.flatMap((p) =>
      p.tabs.map((t) => ({
        id: `tab:${t.id}`,
        group: 'Tabs',
        label: `${tabTitle(t, metas[t.id])} · ${p.name}`,
        icon: <TerminalIcon className="ico sm" />,
        run: () => void window.api.selectTab(t.id),
      })),
    )
    const actionItems: PaletteItem[] = ACTIONS.filter((a) => a.scope === 'app' && a.id !== 'palette' && a.id !== 'addProject').map((a) => ({
      id: `action:${a.id}`,
      group: 'Actions',
      label: a.label,
      keys: keymap[a.id],
      icon: <PaletteIcon className="ico sm" />,
      run: () => runRef.current(a.id),
    }))
    const shellItems: PaletteItem[] = shells.map((s) => ({
      id: `shell:${s.id}`,
      group: 'New tab',
      label: `New tab · ${s.label}`,
      detail: s.note,
      icon: <TerminalIcon className="ico sm" />,
      run: () => newTab(s.id),
    }))
    const serviceItems: PaletteItem[] = [
      ...state.projects.flatMap((p) =>
        p.services.flatMap((x): PaletteItem[] => {
          const st = svcStates[x.id]
          const live = !!st && st.status !== 'stopped' && st.status !== 'crashed'
          const where = ` · ${x.name} (${p.name})`
          return [
            live
              ? { id: `svc-stop:${x.id}`, group: 'Services', label: `Stop service${where}`, detail: st ? STATUS_LABEL[st.status] : undefined, icon: <StopIcon className="ico sm" />, run: () => void window.api.stopService(x.id) }
              : { id: `svc-start:${x.id}`, group: 'Services', label: `Start service${where}`, detail: st ? STATUS_LABEL[st.status] : undefined, icon: <PlayIcon className="ico sm" />, run: () => void window.api.startService(x.id) },
            { id: `svc-restart:${x.id}`, group: 'Services', label: `Restart service${where}`, icon: <RestartIcon className="ico sm" />, run: () => void window.api.restartService(x.id) },
          ]
        }),
      ),
      {
        id: 'svc-add',
        group: 'Services',
        label: `Add service… · ${project?.name ?? ''}`,
        icon: <PlusIcon className="ico sm" />,
        run: () => {
          if (!project) return
          void window.api.openServices(project.id).then(() => setAddingService(true))
        },
      },
    ]
    const themeItems: PaletteItem[] = THEMES.map((t) => ({
      id: `theme:${t.id}`,
      group: 'Theme',
      label: `Theme: ${t.label}`,
      run: () => void window.api.setSettings({ theme: t.id }),
    }))
    return [...tabItems, ...projectItems, addItem, ...serviceItems, ...actionItems, ...shellItems, ...themeItems]
  }, [state, metas, keymap, palette, shells, svcStates, project]) // eslint-disable-line react-hooks/exhaustive-deps

  // 드롭다운 아래 가장자리를 끌어 높이를 바꾼다
  const onGrip = (down: React.MouseEvent): void => {
    down.preventDefault()
    const startY = down.screenY
    const startH = window.outerHeight
    const avail = window.screen.availHeight
    let last = settings.dropdownHeight
    let frame = 0
    const percent = (y: number): number => Math.min(95, Math.max(25, Math.round(((startH + y - startY) / avail) * 100)))
    const move = (e: MouseEvent): void => {
      const p = percent(e.screenY)
      if (p === last) return
      last = p
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => void window.api.setDropdownHeight(p, false))
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      cancelAnimationFrame(frame)
      void window.api.setDropdownHeight(last, true)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  if (!state || !project) return <div className="app" />

  const armedTab = armed?.key.startsWith('tab:') ? armed.key.slice(4) : null
  const armedProject = armed?.key.startsWith('project:') ? armed.key.slice(8) : null

  return (
    <div className={`app ${mode} ${mac ? 'mac' : ''}`}>
      <Header
        mode={mode}
        mac={mac}
        project={project}
        metas={metas}
        services={svcStates}
        branch={branch}
        armedClose={armedTab}
        renaming={renaming}
        sidebar={sidebar}
        onPickProject={() => setPalette('projects')}
        onSelectTab={(id) => {
          void window.api.selectTab(id)
          requestAnimationFrame(() => focusTab(id))
        }}
        onCloseTab={closeTab}
        onNewTab={() => newTab()}
        onRename={setRenaming}
        onRenameDone={(id, title) => {
          setRenaming(null)
          if (title !== null) void window.api.renameTab(id, title)
          requestAnimationFrame(() => focusTab(id))
        }}
        onMoveTab={(id, before) => void window.api.moveTab(id, before)}
        onToggleMode={() => void window.api.toggleMode()}
        onToggleSidebar={toggleSidebar}
        onHide={() => void window.api.hideWindow()}
      />
      <div className="body">
        {sidebar && (
          <Sidebar
            state={state}
            metas={metas}
            services={svcStates}
            armedRemove={armedProject}
            onSelectProject={(id) => void window.api.selectProject(id)}
            onSelectTab={(id) => {
              void window.api.selectTab(id)
              requestAnimationFrame(() => focusTab(id))
            }}
            onRemoveProject={removeProject}
            onMoveProject={(id, before) => void window.api.moveProject(id, before)}
            onAddProject={addProject}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
        {tab?.kind === 'services' ? (
          <ServicesPane
            key={project.id}
            project={project}
            states={svcStates}
            finding={finding}
            onFindOpen={() => setFinding(true)}
            onFindClose={() => setFinding(false)}
            adding={addingService}
            onAddDone={() => setAddingService(false)}
          />
        ) : tab ? (
          <TerminalPane
            key={tab.id}
            project={project}
            tab={tab}
            meta={metas[tab.id]}
            focus={!palette && !settingsOpen}
            finding={finding}
            onFindOpen={() => setFinding(true)}
            onFindClose={() => setFinding(false)}
          />
        ) : (
          <main className="pane card">
            <div className="empty">
              <b>{project.name}</b>
              <span>열린 셸 탭이 없어요.</span>
              <button type="button" className="btn primary" onClick={() => newTab()}>
                <PlusIcon className="ico sm" />
                New shell tab
              </button>
            </div>
          </main>
        )}
      </div>
      <footer className="hint">
        <span className="pill" title={project.path}>
          {project.name}
          {tab ? ` · ${tabTitle(tab, metas[tab.id])}` : ''}
        </span>
        {project.services
          .filter((x) => svcStates[x.id] && svcStates[x.id].status !== 'stopped')
          .map((x) => {
            const st = svcStates[x.id]
            const label = st.status === 'running' && !st.alert ? (x.port ? `:${x.port}` : 'RUNNING') : st.alert ? 'ERROR' : STATUS_LABEL[st.status]
            return (
              <button key={x.id} type="button" className={`st ${chipClass(st)}`} title={`${x.name} 서비스`} onClick={() => void window.api.openServices(project.id)}>
                {x.name.toUpperCase()} {label}
              </button>
            )
          })}
        {flash && <span className={`flash ${flash.bad ? 'bad' : ''}`}>{flash.text}</span>}
        <span className="sp" />
        {(update?.status === 'available' || update?.status === 'ready') && (
          <button type="button" className="st sel" onClick={() => setSettingsOpen(true)}>
            UPDATE {update.latest}
          </button>
        )}
        <button type="button" className="linkish" onClick={() => setPalette('all')}>
          Commands
        </button>
      </footer>
      {mode === 'dropdown' && <div className="grip" onMouseDown={onGrip} title="끌어서 높이를 바꿔요" />}
      {palette && (
        <Palette
          items={paletteItems}
          placeholder={palette === 'projects' ? 'Switch project' : 'Type a command, tab or project'}
          onClose={() => {
            setPalette(null)
            refocus()
          }}
        />
      )}
      {settingsOpen && (
        <SettingsScreen
          settings={settings}
          info={info}
          update={update}
          onClose={() => {
            setSettingsOpen(false)
            refocus()
          }}
        />
      )}
    </div>
  )
}
