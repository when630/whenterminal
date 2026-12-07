import { useEffect, useMemo, useRef, useState } from 'react'
import { formatBinding } from './keys'
import { SearchIcon } from './icons'
import { useGlide } from './motion'

// 명령 팔레트: 동작·프로젝트·탭·셸·테마를 이름으로 찾아 실행한다. 줄 오른쪽에 같은 일을 하는 단축키를 보인다(키를 익히는 곳).
// 프로젝트 고르기(Switch project)도 같은 창에 프로젝트 묶음만 보인다

export interface PaletteItem {
  id: string
  group: string
  label: string
  /** 찾을 때 더 볼 글자 (경로 등) */
  detail?: string
  keys?: string
  icon?: React.ReactNode
  run: () => void
}

const RECENT_KEY = 'wt-palette-recent'
function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
function saveRecent(id: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...loadRecent().filter((x) => x !== id)].slice(0, 6)))
  } catch {
    // 기억하지 못해도 된다
  }
}

export function Palette({ items, placeholder, onClose, leaving = false }: { items: PaletteItem[]; placeholder: string; onClose: () => void; leaving?: boolean }): React.JSX.Element {
  const [q, setQ] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) {
      const recent = loadRecent()
        .map((id) => items.find((i) => i.id === id))
        .filter((i): i is PaletteItem => !!i)
        .map((i) => ({ ...i, group: 'Recent' }))
      return [...recent, ...items.filter((i) => !recent.some((r) => r.id === i.id))]
    }
    return items.filter((i) => {
      const hay = `${i.group} ${i.label} ${i.detail ?? ''}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [q, items])

  useEffect(() => setIndex(0), [q])
  // 고른 줄 표시가 미끄러진다 (찾는 글을 바꾸면 미끄러지지 않고 맨 위에서 새로)
  useGlide(listRef, index, '.row.hi', { group: q })
  useEffect(() => {
    listRef.current?.querySelector('.hi')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const run = (item: PaletteItem | undefined): void => {
    if (!item) return
    saveRecent(item.id)
    onClose()
    // 팔레트가 닫힌 뒤에 실행한다 (포커스를 가져가는 동작이 팔레트 칸에 막히지 않게)
    requestAnimationFrame(() => item.run())
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (leaving) return
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    const step = e.key === 'ArrowDown' || (ctrl && (e.code === 'KeyN' || e.code === 'KeyJ')) ? 1 : e.key === 'ArrowUp' || (ctrl && (e.code === 'KeyP' || e.code === 'KeyK')) ? -1 : 0
    if (step) setIndex((i) => (shown.length ? (i + step + shown.length) % shown.length : 0))
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) run(shown[index])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  let lastGroup = ''
  return (
    <>
      <div className={`scrim ${leaving ? 'leaving' : ''}`} onMouseDown={leaving ? undefined : onClose} />
      <div className={`pop ${leaving ? 'leaving' : ''}`} role="dialog" aria-label="명령 팔레트" data-keys-own="true">
        <div style={{ padding: '12px 12px 4px' }}>
          <label className="field">
            <SearchIcon />
            <input autoFocus value={q} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} />
          </label>
        </div>
        <div className="list" ref={listRef} role="listbox">
          {shown.length === 0 && <div className="none">맞는 게 없어요</div>}
          {shown.map((item, i) => {
            const head = item.group !== lastGroup ? item.group : null
            lastGroup = item.group
            return (
              <div key={`${item.group}:${item.id}`} style={{ display: 'contents' }}>
                {head && <div className="ghead">{head}</div>}
                <button type="button" role="option" aria-selected={i === index} className={`row ${i === index ? 'hi' : ''}`} onMouseMove={() => i !== index && setIndex(i)} onClick={() => run(item)}>
                  {item.icon}
                  <span className="name" style={{ color: 'var(--text)' }}>
                    {item.label}
                  </span>
                  {item.detail && <span className="meta mono" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.detail}</span>}
                  {item.keys && (
                    <span className="keys">
                      <span className="kbd">{formatBinding(item.keys)}</span>
                    </span>
                  )}
                </button>
              </div>
            )
          })}
        </div>
        <div className="foot">
          <span>
            <span className="kbd">↑↓</span> 고르기
          </span>
          <span>
            <span className="kbd">Enter</span> 실행
          </span>
          <span>
            <span className="kbd">Esc</span> 닫기
          </span>
        </div>
      </div>
    </>
  )
}
