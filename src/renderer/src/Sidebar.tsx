import { useRef, useState } from 'react'
import { useFlip, useGlide } from './motion'
import { HOME_PROJECT_ID, type AppState, type ServiceState } from '@shared/types'
import type { TabMeta } from './terminals'
import { TabIcon, tabTitle } from './Header'
import { worstDot } from './services-ui'
import { HomeIcon, PlusIcon, SettingsIcon, XIcon } from './icons'

// 일반 창의 왼쪽: 프로젝트 목록. 지금 프로젝트는 아래에 탭을 펼친다. 줄을 끌어다 놓아 순서를 바꾼다

export function Sidebar({ state, metas, services, armedRemove, onSelectProject, onSelectTab, onRemoveProject, onMoveProject, onAddProject, onSettings }: {
  state: AppState
  metas: Record<string, TabMeta>
  services: Record<string, ServiceState>
  armedRemove: string | null
  onSelectProject: (id: string) => void
  onSelectTab: (id: string) => void
  onRemoveProject: (id: string) => void
  onMoveProject: (id: string, beforeId: string | null) => void
  onAddProject: () => void
  onSettings: () => void
}): React.JSX.Element {
  const [drag, setDrag] = useState<string | null>(null)
  // 고른 프로젝트 표시는 미끄러지고, 프로젝트·탭 줄이 생기거나 옮겨지면 자리를 옮겨 간다
  const listRef = useRef<HTMLElement>(null)
  const active = state.projects.find((p) => p.id === state.activeProject)
  useGlide(listRef, state.activeProject, '.row.on')
  useFlip(listRef, [...state.projects.map((p) => p.id), '|', ...(active?.tabs.map((t) => t.id) ?? [])].join(','))
  const [over, setOver] = useState<string | null>(null)

  return (
    <aside className="side" ref={listRef} aria-label="프로젝트">
      <div className="ghead">Projects</div>
      {state.projects.map((p) => {
        const on = p.id === state.activeProject
        const done = p.tabs.some((t) => metas[t.id]?.done)
        const svc = worstDot(p.services.map((x) => services[x.id]))
        const home = p.id === HOME_PROJECT_ID
        return (
          <div key={p.id}>
            <button
              data-flip={`p:${p.id}`}
              type="button"
              className={`row ${on ? 'on' : ''} ${over === p.id && drag !== p.id ? 'drop-before' : ''}`}
              title={p.path}
              draggable
              onDragStart={(e) => {
                setDrag(p.id)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                if (!drag) return
                e.preventDefault()
                setOver(p.id)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (drag && drag !== p.id) onMoveProject(drag, p.id)
                setDrag(null)
                setOver(null)
              }}
              onDragEnd={() => {
                setDrag(null)
                setOver(null)
              }}
              onClick={() => onSelectProject(p.id)}
            >
              {home ? <HomeIcon className="ico sm" /> : <span className={`dot ${svc === 'bad' ? 'bad' : done ? 'lime' : svc === 'off' ? 'off' : svc}`} />}
              <span className="name">{p.name}</span>
              {!home && (
                <span
                  role="button"
                  tabIndex={-1}
                  className={`rx ${armedRemove === p.id ? 'armed' : ''}`}
                  title={armedRemove === p.id ? '한 번 더 누르면 목록에서 빼요 (폴더는 그대로)' : '목록에서 빼기'}
                  aria-label="프로젝트 빼기"
                  onClick={(e) => {
                    e.stopPropagation()
                    onRemoveProject(p.id)
                  }}
                >
                  <XIcon className="ico sm" />
                </span>
              )}
              <span className="count">{p.tabs.length}</span>
            </button>
            {on &&
              p.tabs.map((t) => (
                <button key={t.id} data-flip={`t:${t.id}`} type="button" className="row sub" onClick={() => onSelectTab(t.id)} aria-current={t.id === p.activeTab}>
                  <TabIcon tab={t} />
                  <span className="name" style={{ color: t.id === p.activeTab ? 'var(--text)' : undefined }}>
                    {tabTitle(t, metas[t.id])}
                  </span>
                  {t.kind === 'services' && p.services.length > 0 && <span className={`dot ${worstDot(p.services.map((x) => services[x.id]))}`} />}
                  {metas[t.id]?.done && <span className={`dot ${metas[t.id]?.failed ? 'warn' : 'lime'}`} />}
                  {t.by === 'mcp' && <span className="meta">MCP</span>}
                  {metas[t.id]?.exited !== undefined && <span className="meta">{t.kind === 'ssh' ? 'DISCONNECTED' : 'EXITED'}</span>}
                </button>
              ))}
          </div>
        )
      })}
      <div className="foot">
        <button type="button" className="row" onClick={onAddProject}>
          <PlusIcon className="ico sm" />
          <span className="name">Add project</span>
        </button>
        <button type="button" className="row" onClick={onSettings}>
          <SettingsIcon className="ico sm" />
          <span className="name">Settings</span>
        </button>
      </div>
    </aside>
  )
}
