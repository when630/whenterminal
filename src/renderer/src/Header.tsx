import { useRef, useState } from 'react'
import { useFlip, useGlide } from './motion'
import type { BranchInfo, Project, ServiceState, TabDef, WindowMode } from '@shared/types'
import type { TabMeta } from './terminals'
import { worstDot } from './services-ui'
import { tagClass } from './ssh-ui'
import { ActivityIcon, BranchIcon, BrandMark, ChevronDown, DropdownIcon, GlobeIcon, PlusIcon, SidebarIcon, SplitIcon, TerminalIcon, WindowIcon, XIcon } from './icons'

// 머리: 손잡이(일반 창은 빈 곳을 끌어 창을 옮긴다) → 탭 → 빈칸 → 정보 → 버튼.
// 드롭다운에는 사이드바가 없으므로 머리 왼쪽의 프로젝트 버튼으로 프로젝트를 고른다

export const tabTitle = (tab: TabDef, meta: TabMeta | undefined): string =>
  tab.kind === 'services' ? 'Services' : (tab.title ?? (tab.kind === 'ssh' ? (tab.host ?? 'ssh') : (meta?.info?.shell ?? 'shell')))

/** 탭 종류 아이콘 */
export function TabIcon({ tab }: { tab: TabDef }): React.JSX.Element {
  if (tab.kind === 'services') return <ActivityIcon className="ico sm" />
  if (tab.kind === 'ssh') return <GlobeIcon className="ico sm" />
  return <TerminalIcon className="ico sm" />
}

export function Header({ mode, mac, project, metas, services, tags, split, onToggleSplit, branch, armedClose, renaming, onPickProject, onSelectTab, onCloseTab, onNewTab, onRename, onRenameDone, onMoveTab, onToggleMode, onToggleSidebar, sidebar, onHide }: {
  mode: WindowMode
  mac: boolean
  project: Project
  metas: Record<string, TabMeta>
  services: Record<string, ServiceState>
  /** SSH 호스트 표시 (별칭 → PROD 등) */
  tags: Record<string, string>
  /** 분할 중이면 옆 칸의 탭 */
  split: { other: string } | null
  onToggleSplit: () => void
  branch: BranchInfo | null
  /** 닫기 확인을 기다리는 탭 (한 번 더 누르면 닫는다) */
  armedClose: string | null
  renaming: string | null
  onPickProject: () => void
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onNewTab: () => void
  onRename: (id: string) => void
  onRenameDone: (id: string, title: string | null) => void
  onMoveTab: (id: string, beforeId: string | null) => void
  onToggleMode: () => void
  onToggleSidebar: () => void
  sidebar: boolean
  onHide: () => void
}): React.JSX.Element {
  const [drag, setDrag] = useState<string | null>(null)
  // 고른 탭 표시는 미끄러지고(글라이드), 탭이 생기거나 순서가 바뀌면 자리를 옮겨 간다(FLIP). 프로젝트를 옮기면 그 자리에서 새로
  const navRef = useRef<HTMLElement>(null)
  useGlide(navRef, project.activeTab, '.tab.on', { group: project.id })
  useFlip(navRef, project.tabs.map((t) => t.id).join(','), project.id)
  const [over, setOver] = useState<string | null>(null)
  const dropdown = mode === 'dropdown'

  return (
    <header className="head">
      {dropdown ? (
        <button type="button" className="btn sm" title="프로젝트를 골라요" onClick={onPickProject} style={{ gap: 8 }}>
          <BrandMark size={18} />
          {project.name}
          <ChevronDown className="ico sm" />
        </button>
      ) : (
        <div className="brand">
          <BrandMark />
        </div>
      )}
      <nav className="tabs" ref={navRef} aria-label={`${project.name} 탭`} onDragLeave={() => setOver(null)}>
        {project.tabs.map((tab) => {
          const meta = metas[tab.id]
          const on = tab.id === project.activeTab
          return (
            <div
              key={tab.id}
              data-flip={tab.id}
              role="tab"
              aria-selected={on}
              tabIndex={-1}
              className={`tab ${on ? 'on' : ''} ${over === tab.id && drag !== tab.id ? 'drop-before' : ''}`}
              draggable={renaming !== tab.id}
              onDragStart={(e) => {
                setDrag(tab.id)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                if (!drag) return
                e.preventDefault()
                setOver(tab.id)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (drag && drag !== tab.id) onMoveTab(drag, tab.id)
                setDrag(null)
                setOver(null)
              }}
              onDragEnd={() => {
                setDrag(null)
                setOver(null)
              }}
              onMouseDown={(e) => {
                // 가운데 버튼으로 닫기
                if (e.button === 1) {
                  e.preventDefault()
                  onCloseTab(tab.id)
                }
              }}
              onClick={() => onSelectTab(tab.id)}
              onDoubleClick={() => tab.kind !== 'services' && onRename(tab.id)}
            >
              <TabIcon tab={tab} />
              {renaming === tab.id ? (
                <input
                  autoFocus
                  defaultValue={tab.title ?? ''}
                  placeholder={meta?.info?.shell ?? 'shell'}
                  aria-label="탭 이름"
                  data-keys-own="true"
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) onRenameDone(tab.id, e.currentTarget.value)
                    else if (e.key === 'Escape') onRenameDone(tab.id, null)
                    e.stopPropagation()
                  }}
                  onBlur={(e) => onRenameDone(tab.id, e.currentTarget.value)}
                />
              ) : (
                <span>{tabTitle(tab, meta)}</span>
              )}
              {tab.kind === 'services' && project.services.length > 0 && <span className={`dot ${worstDot(project.services.map((x) => services[x.id]))}`} />}
              {meta?.done && !on && <span className={`dot ${meta.failed ? 'warn' : 'lime'}`} title={meta.failed ? '명령이 실패했어요' : '명령이 끝났어요'} />}
              {tab.kind === 'ssh' && tags[tab.host ?? ''] && <span className={`st ${tagClass(tags[tab.host ?? ''])}`}>{tags[tab.host ?? '']}</span>}
              {tab.by === 'mcp' && <span className="st info" title="MCP가 연 탭이에요">MCP</span>}
              {split && split.other === tab.id && <span className="st" title="옆 칸에 떠 있어요">SPLIT</span>}
              {meta?.exited !== undefined && <span className="st">{tab.kind === 'ssh' ? 'DISCONNECTED' : 'EXITED'}</span>}
              <button
                type="button"
                className={`x ${armedClose === tab.id ? 'armed' : ''}`}
                title={armedClose === tab.id ? '한 번 더 누르면 닫아요' : '탭 닫기'}
                aria-label="탭 닫기"
                onClick={(e) => {
                  e.stopPropagation()
                  onCloseTab(tab.id)
                }}
              >
                <XIcon className="ico sm" />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          className="ibtn"
          title="새 셸 탭"
          aria-label="새 셸 탭"
          onClick={onNewTab}
          onDragOver={(e) => {
            if (drag) e.preventDefault()
          }}
          onDrop={() => {
            if (drag) onMoveTab(drag, null)
            setDrag(null)
          }}
        >
          <PlusIcon />
        </button>
      </nav>
      <div className="sp" />
      {branch && (
        <div className="info" title={branch.dirty ? '커밋 안 한 변경이 있어요' : undefined}>
          <BranchIcon className="ico sm" />
          <span className="mono">
            {branch.branch}
            {branch.dirty ? '*' : ''}
          </span>
        </div>
      )}
      <button type="button" className={`ibtn ${split ? 'on' : ''}`} title="나눠 보기" aria-label="나눠 보기" aria-pressed={!!split} onClick={onToggleSplit}>
        <SplitIcon />
      </button>
      {!dropdown && (
        <button type="button" className={`ibtn ${sidebar ? 'on' : ''}`} title="사이드바" aria-label="사이드바 보이기·숨기기" aria-pressed={sidebar} onClick={onToggleSidebar}>
          <SidebarIcon />
        </button>
      )}
      <button type="button" className="ibtn" title={dropdown ? '일반 창으로' : '드롭다운으로'} aria-label={dropdown ? '일반 창으로' : '드롭다운으로'} onClick={onToggleMode}>
        {dropdown ? <WindowIcon /> : <DropdownIcon />}
      </button>
      {/* macOS 일반 창은 신호등이 닫기를 맡는다 */}
      {!(mac && !dropdown) && (
        <button type="button" className="ibtn" title="숨기기" aria-label="창 숨기기" onClick={onHide}>
          <XIcon />
        </button>
      )}
    </header>
  )
}
