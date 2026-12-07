import { useEffect, useRef, useState } from 'react'
import type { Project, ShellOption, TabDef, TerminalShell } from '@shared/types'
import { attach, clearFind, findIn, focusTab, onFindResults, restart, switchShell, type TabMeta } from './terminals'
import { ChevronDown, ChevronUp, FolderIcon, GlobeIcon, SearchIcon, XIcon } from './icons'
import { tagClass } from './ssh-ui'
import { useGlide, usePresence } from './motion'

// 지금 탭의 터미널 칸: 머리(셸 고르기·폴더·찾기) + xterm 화면 + 셸이 끝났을 때의 안내

export function TerminalPane({ project, tab, meta, tag, focus, finding, onFindClose, onFindOpen }: {
  project: Project
  /** SSH 호스트 표시 (PROD 등) */
  tag?: string
  tab: TabDef
  meta: TabMeta | undefined
  /** 붙일 때 터미널에 포커스 */
  focus: boolean
  finding: boolean
  onFindOpen: () => void
  onFindClose: () => void
}): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  // 찾기 줄은 닫을 때 짧게 사라진다
  const find = usePresence(finding ? tab.id : null)

  useEffect(() => {
    if (!hostRef.current) return
    return attach(tab.id, hostRef.current, focus)
    // 탭이 바뀔 때만 다시 붙인다
  }, [tab.id]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="pane card">
      {tab.kind === 'ssh' ? (
        <div className={`pbar ssh-bar ${tag ? tagClass(tag) : ''}`}>
          <GlobeIcon className="ico sm" />
          <b>ssh {tab.host}</b>
          <span>원격 셸이에요 · OpenSSH</span>
          {tag && <span className={`st ${tagClass(tag)}`}>{tag}</span>}
          <span className={`st ${meta?.exited !== undefined ? '' : meta?.info ? 'ok' : ''}`}>{meta?.exited !== undefined ? 'DISCONNECTED' : meta?.info ? 'CONNECTED' : 'CONNECTING'}</span>
          <span className="sp" />
          <button type="button" className="ibtn" title="찾기" aria-label="터미널에서 찾기" onClick={onFindOpen}>
            <SearchIcon className="ico sm" />
          </button>
        </div>
      ) : (
      <div className="pbar">
        <ShellPicker tab={tab} meta={meta} />
        <FolderIcon className="ico sm" />
        <span className="path mono" title={project.path}>
          {meta?.info?.cwd ?? project.path}
        </span>
        <span className="sp" />
        <button type="button" className="ibtn" title="찾기" aria-label="터미널에서 찾기" onClick={onFindOpen}>
          <SearchIcon className="ico sm" />
        </button>
      </div>
      )}
      {find.item && <FindBar key={find.gen} tabId={find.item} leaving={find.leaving} onClose={onFindClose} />}
      <div className="term-host" ref={hostRef} />
      {meta?.exited !== undefined && (
        <div className="term-exit" role="status">
          <span>{tab.kind === 'ssh' ? `연결이 끊겼어요 (코드 ${meta.exited}). Enter를 누르면 다시 연결해요.` : `셸이 끝났어요 (코드 ${meta.exited}). Enter를 누르면 다시 띄워요.`}</span>
          <button type="button" className="btn sm primary" onClick={() => restart(tab.id)}>
            Restart
          </button>
        </div>
      )}
    </main>
  )
}

let shellList: Promise<ShellOption[]> | null = null
const shells = (): Promise<ShellOption[]> => (shellList ??= window.api.shells())

/** 셸 이름: 누르면 이 컴퓨터에 있는 셸이 펼쳐진다. 고르면 지금 셸을 끝내고 그 셸로 다시 띄운다 */
function ShellPicker({ tab, meta }: { tab: TabDef; meta: TabMeta | undefined }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<ShellOption[] | null>(null)
  const [index, setIndex] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useGlide(menuRef, index, '.row.hi')
  useEffect(() => {
    if (open) menuRef.current?.focus()
  }, [open])
  const current = meta?.info?.kind

  useEffect(() => {
    if (!open) return
    void shells().then((l) => {
      setList(l)
      setIndex(Math.max(0, l.findIndex((o) => o.id === current)))
    })
    const close = (e: MouseEvent): void => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (o: ShellOption): void => {
    setOpen(false)
    if (o.id !== 'auto' && o.id === current) return focusTab(tab.id)
    void switchShell(tab.id, o.id as TerminalShell)
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (!list?.length) return
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    const step = e.key === 'ArrowDown' || (ctrl && (e.code === 'KeyN' || e.code === 'KeyJ')) ? 1 : e.key === 'ArrowUp' || (ctrl && (e.code === 'KeyP' || e.code === 'KeyK')) ? -1 : 0
    if (step) setIndex((i) => (i + step + list.length) % list.length)
    else if (e.key === 'Enter') pick(list[index])
    else if (e.key === 'Escape') {
      setOpen(false)
      focusTab(tab.id)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div ref={boxRef} style={{ position: 'relative' }}>
      <button type="button" className="btn sm" title="셸을 바꿔요 (지금 셸은 끝나요)" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {meta?.info?.shell ?? '…'}
        <ChevronDown className="ico sm" />
      </button>
      {open && (
        <div className="menu" style={{ top: 32, left: 0 }} role="listbox" aria-label="셸 고르기" tabIndex={-1} data-keys-own="true" onKeyDown={onKey} ref={menuRef}>
          {!list && <div className="row">셸을 찾는 중…</div>}
          {list?.map((o, i) => {
            const on = o.id !== 'auto' && o.id === current
            return (
              <button key={o.id} type="button" role="option" aria-selected={on} className={`row ${i === index ? 'hi' : ''}`} onMouseMove={() => i !== index && setIndex(i)} onClick={() => pick(o)}>
                <span>{o.label}</span>
                {on && <span className="st sel">IN USE</span>}
                <span className="note" title={o.note}>
                  {o.note}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function FindBar({ tabId, onClose, leaving = false }: { tabId: string; onClose: () => void; leaving?: boolean }): React.JSX.Element {
  const [q, setQ] = useState('')
  const [result, setResult] = useState<{ index: number; count: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  useEffect(() => onFindResults(tabId, setResult), [tabId])
  useEffect(() => {
    if (q) findIn(tabId, q, 1, true)
    else {
      clearFind(tabId)
      setResult(null)
    }
  }, [q, tabId])

  const close = (): void => {
    onClose()
    requestAnimationFrame(() => focusTab(tabId))
  }

  return (
    <div className={`find ${leaving ? 'leaving' : ''}`} role="search" data-keys-own="true">
      <SearchIcon className="ico sm" />
      <input
        ref={inputRef}
        aria-label="터미널에서 찾기"
        placeholder="Find"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            findIn(tabId, q, e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
      />
      <span className="n">{q && result ? (result.count ? `${result.index + 1}/${result.count}` : 'NONE') : ''}</span>
      <button type="button" className="ibtn" onClick={() => findIn(tabId, q, -1)} disabled={!q} aria-label="이전 결과">
        <ChevronUp className="ico sm" />
      </button>
      <button type="button" className="ibtn" onClick={() => findIn(tabId, q, 1)} disabled={!q} aria-label="다음 결과">
        <ChevronDown className="ico sm" />
      </button>
      <button type="button" className="ibtn" onClick={close} aria-label="찾기 닫기">
        <XIcon className="ico sm" />
      </button>
    </div>
  )
}
