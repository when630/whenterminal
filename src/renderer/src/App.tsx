import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ACTIONS, THEMES, type ActionId } from '@shared/keymap'
import { HOME_PROJECT_ID, serviceTermId, type BranchInfo, type ShellOption, type SshHost, type TabDef } from '@shared/types'
import { useAppInfo, useAppState, useKeymap, useMode, useServiceStates, useSettings, useTheme, useUpdate } from './state'
import { motionOn, usePresence } from './motion'
import { actionFor } from './keys'
import { disposeTab, focusTab, jumpCommand, lastOutput, rerunLast, setActiveTab, setKeymap, setNamer, useTabMetas } from './terminals'
import { Header, tabTitle } from './Header'
import { Sidebar } from './Sidebar'
import { TerminalPane } from './TerminalPane'
import { Palette, type PaletteItem } from './Palette'
import { ShortcutsHelp } from './ShortcutsHelp'
import { SettingsScreen } from './SettingsScreen'
import { ServicesPane } from './ServicesPane'
import { chipClass, statusLabel } from './services-ui'
import { FolderIcon, GlobeIcon, HomeIcon, PaletteIcon, PlayIcon, PlusIcon, RestartIcon, StopIcon, TerminalIcon } from './icons'
import { TabIcon } from './Header'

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

  const [palette, setPalette] = useState<'all' | 'projects' | 'ssh' | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 설정을 열 때 바로 보일 묶음 (SSH 호스트 더하기 등) */
  const [settingsSection, setSettingsSection] = useState<string | undefined>(undefined)
  /** 분할: 옆 칸에 보일 탭과, 지금 탭(활성 칸)이 어느 쪽인지 */
  const [split, setSplit] = useState<{ other: string; side: 'left' | 'right' } | null>(null)
  const [hosts, setHosts] = useState<(SshHost & { line: string })[]>([])
  /** 바로 앞에 보던 탭 (분할을 켤 때 옆 칸에) */
  const lastTab = useRef<string | null>(null)
  const [finding, setFinding] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [armed, setArmed] = useState<{ key: string; at: number } | null>(null)
  const [flash, setFlash] = useState<{ text: string; bad?: boolean } | null>(null)
  const [branch, setBranch] = useState<BranchInfo | null>(null)
  const [shells, setShells] = useState<ShellOption[]>([])
  const [addingService, setAddingService] = useState(false)
  // 닫을 때 짧게 사라지도록 마지막 모습을 잠시 붙잡는다 (팔레트·설정·아래 줄 안내)
  const pal = usePresence(palette)
  const sett = usePresence(settingsOpen)
  const fl = usePresence(flash)
  const [helpOpen, setHelpOpen] = useState(false)
  const help = usePresence(helpOpen)

  const project = state?.projects.find((p) => p.id === state.activeProject) ?? state?.projects[0]
  const tab = project?.tabs.find((t) => t.id === project.activeTab) ?? project?.tabs[0]
  const mac = info?.platform === 'darwin'
  const sidebar = mode === 'window' && settings.sidebar
  const otherTab = split && tab && split.other !== tab.id ? project?.tabs.find((t) => t.id === split.other) : undefined

  useEffect(() => void window.api.shells().then(setShells), [])
  useEffect(() => setKeymap(keymap), [keymap])
  useEffect(() => setActiveTab(tab?.id ?? null), [tab?.id])
  // 바로 앞에 보던 탭을 기억한다 (분할을 켤 때 옆 칸에 놓을 것)
  const prevTab = useRef<string | null>(null)
  useEffect(() => {
    if (prevTab.current && prevTab.current !== tab?.id) lastTab.current = prevTab.current
    prevTab.current = tab?.id ?? null
  }, [tab?.id])
  // 옆 칸의 탭이 닫혔거나 다른 프로젝트로 옮겼으면 분할을 푼다.
  // 두 칸을 맞바꾸는 동안(메인이 새 활성 탭을 돌려주기 전)은 잠깐 옆 칸 = 지금 탭이므로 그것만으로는 풀지 않는다
  useEffect(() => {
    if (split && project && !project.tabs.some((t) => t.id === split.other)) setSplit(null)
  }, [split, project])
  // MCP가 쓰기 도구로 한 일은 아래 줄에 잠깐 보인다
  useEffect(
    () =>
      window.api.onMcpLogged((e) =>
        setFlash({ text: `MCP · ${e.tool} · ${e.target}${e.detail ? ` · ${e.detail}` : ''}${e.note ? ` — ${e.note}` : ''}`, bad: e.result === 'blocked' || e.result === 'error' }),
      ),
    [],
  )
  // SSH 호스트 목록은 팔레트를 열 때 새로 읽는다 (~/.ssh/config가 바뀌었을 수 있다)
  useEffect(() => {
    if (palette === 'ssh' || palette === 'all') void window.api.sshHosts().then(setHosts)
  }, [palette])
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
  // 창의 등장·퇴장 (메인 window.ts가 부른다). 드롭다운이 미끄러지지 못할 때는 위에서 내려오며·짧게 올라가며,
  // 일반 창은 메인이 창 밝기를 바꾸는 동안 안 내용이 조금 커지며 나타나고 조금 작아지며 사라진다 (CSS는 motion.css)
  useEffect(() => {
    const root = (): HTMLElement | null => document.querySelector('.app')
    const offEnter = window.api.onWindowEnter(({ slide }) => {
      const el = root()
      if (el) {
        el.classList.remove('leaving-window', 'entering')
        // 창이 화면 위에서 미끄러져 내려올 때는 안의 내용을 따로 움직이지 않는다
        if (motionOn() && !slide) {
          void el.offsetWidth
          el.classList.add('entering')
          const end = (e: AnimationEvent): void => {
            if (e.target !== el) return
            el.classList.remove('entering')
            el.removeEventListener('animationend', end)
          }
          el.addEventListener('animationend', end)
        }
      }
      // 첫 장면을 그린 뒤 창을 보이게 한다
      requestAnimationFrame(() => requestAnimationFrame(() => window.api.windowPainted()))
    })
    const offLeave = window.api.onWindowLeave(() => {
      const el = root()
      if (!el || !motionOn()) return window.api.windowLeft()
      el.classList.remove('entering')
      el.classList.add('leaving-window')
      setTimeout(() => window.api.windowLeft(), 150)
    })
    return () => {
      offEnter()
      offLeave()
    }
  }, [])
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
  /** 탭 고르기: 분할 중에 옆 칸의 탭을 고르면 두 칸을 맞바꾼다 */
  const selectTab = (id: string): void => {
    if (split && tab && id === split.other) setSplit({ other: tab.id, side: split.side === 'left' ? 'right' : 'left' })
    void window.api.selectTab(id)
    requestAnimationFrame(() => focusTab(id))
  }
  const toggleSplit = (): void => {
    if (split) return setSplit(null)
    if (!project || !tab) return
    const candidates = project.tabs.filter((t) => t.id !== tab.id)
    const other = candidates.find((t) => t.id === lastTab.current) ?? candidates[0]
    if (other) return setSplit({ other: other.id, side: 'left' })
    // 탭이 하나뿐이면 새 셸 탭을 열어 오른쪽에 (지금 탭은 왼쪽 칸으로)
    setSplit({ other: tab.id, side: 'right' })
    newTab()
  }
  /** 분할 칸 옮기기: 그쪽이 옆 칸이면 활성을 그리로 */
  const focusPane = (side: 'left' | 'right'): void => {
    if (!split || !tab) return
    if (split.side === side) return focusTab(tab.id)
    selectTab(split.other)
  }
  const stepTab = (dir: 1 | -1): void => {
    if (!project || !tab || project.tabs.length < 2) return
    const i = project.tabs.findIndex((t) => t.id === tab.id)
    selectTab(project.tabs[(i + dir + project.tabs.length) % project.tabs.length].id)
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
      case 'sshHosts':
        return setPalette((p) => (p === 'ssh' ? null : 'ssh'))
      case 'splitToggle':
        return toggleSplit()
      case 'paneLeft':
        return focusPane('left')
      case 'paneRight':
        return focusPane('right')
      case 'prevCommand':
      case 'nextCommand':
      case 'copyOutput':
      case 'rerunCommand':
        return commandAction(id)
      case 'shortcuts':
        return setHelpOpen((o) => !o)
      case 'summon':
        return void window.api.hideWindow()
    }
  }
  /** 명령 단위 동작: 셸 통합이 있는 셸(pwsh·bash·zsh)에서만 명령 위치를 안다 */
  function commandAction(id: 'prevCommand' | 'nextCommand' | 'copyOutput' | 'rerunCommand'): void {
    if (!tab || tab.kind === 'services') return
    if (!metas[tab.id]?.integrated) return setFlash({ text: '이 셸은 셸 통합이 없어서 명령 위치를 몰라요 (pwsh·bash·zsh에서 돼요. 설정 General의 Shell integration)' })
    if (id === 'prevCommand' || id === 'nextCommand') {
      if (!jumpCommand(tab.id, id === 'prevCommand' ? -1 : 1)) setFlash({ text: id === 'prevCommand' ? '더 앞 명령이 없어요' : '더 뒤 명령이 없어요' })
      return
    }
    if (id === 'copyOutput') {
      const out = lastOutput(tab.id)
      if (!out) return setFlash({ text: '끝난 명령이 아직 없어요' })
      void navigator.clipboard.writeText(out.text).then(() => setFlash({ text: `${out.command || '마지막 명령'}의 출력을 복사했어요 (${out.text ? out.text.split('\n').length : 0}줄${out.code ? ` · exit ${out.code}` : ''})` }))
      return
    }
    const ran = rerunLast(tab.id)
    setFlash(ran ? { text: `다시 실행했어요: ${ran}` } : { text: '다시 실행할 명령이 없거나 아직 돌고 있어요' })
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
      if (own && id !== 'palette' && id !== 'projectPicker' && id !== 'sshHosts' && id !== 'shortcuts') return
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
    if (pal.item === 'projects') return [...projectItems, addItem]
    const sshItems: PaletteItem[] = [
      ...hosts.map((h) => ({
        id: `ssh:${h.alias}`,
        group: 'SSH',
        label: `${pal.item === 'ssh' ? '' : 'SSH · '}${h.alias}${h.tag ? `  ${h.tag}` : ''}`,
        detail: `${h.line}${h.source === 'config' ? ' · ~/.ssh/config' : ''}`,
        icon: <GlobeIcon className="ico sm" />,
        run: () => {
          if (project) void window.api.sshOpen(project.id, h.alias)
        },
      })),
      {
        id: 'ssh:add',
        group: 'SSH',
        label: 'Add SSH host…',
        icon: <PlusIcon className="ico sm" />,
        run: () => {
          setSettingsSection('ssh')
          setSettingsOpen(true)
        },
      },
    ]
    if (pal.item === 'ssh') return sshItems
    const tabItems: PaletteItem[] = state.projects.flatMap((p) =>
      p.tabs.map((t) => ({
        id: `tab:${t.id}`,
        group: 'Tabs',
        label: `${tabTitle(t, metas[t.id])} · ${p.name}`,
        icon: <TabIcon tab={t} />,
        run: () => selectTab(t.id),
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
              ? { id: `svc-stop:${x.id}`, group: 'Services', label: `Stop service${where}`, detail: st ? statusLabel(st) : undefined, icon: <StopIcon className="ico sm" />, run: () => void window.api.stopService(x.id) }
              : { id: `svc-start:${x.id}`, group: 'Services', label: `Start service${where}`, detail: st ? statusLabel(st) : undefined, icon: <PlayIcon className="ico sm" />, run: () => void window.api.startService(x.id) },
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
    return [...tabItems, ...projectItems, addItem, ...serviceItems, ...sshItems, ...actionItems, ...shellItems, ...themeItems]
  }, [state, metas, keymap, pal.item, shells, svcStates, project, hosts, split, tab]) // eslint-disable-line react-hooks/exhaustive-deps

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

  /** 탭 하나의 칸. active가 아니면(분할의 옆 칸) 찾기·포커스를 받지 않는다 */
  function renderPane(t: TabDef, active: boolean): React.JSX.Element {
    if (t.kind === 'services')
      return (
        <ServicesPane
          key={`svc:${project!.id}`}
          project={project!}
          states={svcStates}
          finding={active && finding}
          onFindOpen={() => setFinding(true)}
          onFindClose={() => setFinding(false)}
          adding={active && addingService}
          onAddDone={() => setAddingService(false)}
        />
      )
    return (
      <TerminalPane
        key={t.id}
        project={project!}
        tab={t}
        meta={metas[t.id]}
        tag={t.kind === 'ssh' ? state!.sshTags[t.host ?? ''] : undefined}
        focus={active && !palette && !settingsOpen}
        finding={active && finding}
        onFindOpen={() => setFinding(true)}
        onFindClose={() => setFinding(false)}
      />
    )
  }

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
        tags={state.sshTags}
        split={otherTab ? { other: otherTab.id } : null}
        onToggleSplit={toggleSplit}
        branch={branch}
        armedClose={armedTab}
        renaming={renaming}
        sidebar={sidebar}
        onPickProject={() => setPalette('projects')}
        onSelectTab={selectTab}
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
            onSelectTab={selectTab}
            onRemoveProject={removeProject}
            onMoveProject={(id, before) => void window.api.moveProject(id, before)}
            onAddProject={addProject}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
        {tab && otherTab ? (
          <div className={`panes ${split?.side === 'left' ? '' : 'rev'}`}>
            <div className="pane-slot active">{renderPane(tab, true)}</div>
            <div className="pane-slot idle" onMouseDownCapture={() => selectTab(otherTab.id)}>
              {renderPane(otherTab, false)}
            </div>
          </div>
        ) : tab ? (
          renderPane(tab, true)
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
          // 꺼진 것은 빼되 PORT BUSY(못 띄움)는 보인다
          .filter((x) => svcStates[x.id] && (svcStates[x.id].status !== 'stopped' || svcStates[x.id].portBusy))
          .map((x) => {
            const st = svcStates[x.id]
            const label = st.status === 'running' && !st.alert ? (x.port ? `:${x.port}` : 'RUNNING') : statusLabel(st)
            return (
              <button key={x.id} type="button" className={`st ${chipClass(st)}`} title={`${x.name} 서비스`} onClick={() => void window.api.openServices(project.id)}>
                {x.name.toUpperCase()} {label}
              </button>
            )
          })}
        {fl.item && (
          <span key={fl.item.text} className={`flash ${fl.item.bad ? 'bad' : ''} ${fl.leaving ? 'leaving' : ''}`}>
            {fl.item.text}
          </span>
        )}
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
      {pal.item && (
        <Palette
          key={pal.gen}
          items={paletteItems}
          leaving={pal.leaving}
          placeholder={pal.item === 'projects' ? 'Switch project' : pal.item === 'ssh' ? 'Connect SSH host' : 'Type a command, tab or project'}
          onClose={() => {
            setPalette(null)
            refocus()
          }}
        />
      )}
      {help.item && (
        <ShortcutsHelp
          key={help.gen}
          keymap={keymap}
          leaving={help.leaving}
          onClose={() => {
            setHelpOpen(false)
            refocus()
          }}
        />
      )}
      {sett.item && (
        <SettingsScreen
          key={sett.gen}
          leaving={sett.leaving}
          section={settingsSection}
          settings={settings}
          info={info}
          update={update}
          onClose={() => {
            setSettingsOpen(false)
            setSettingsSection(undefined)
            refocus()
          }}
        />
      )}
    </div>
  )
}
