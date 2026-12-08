import { ACTIONS, type Keymap } from '@shared/keymap'
import { formatBinding, IS_MAC } from './keys'

// 단축키 도움말 (Ctrl+/): 키맵의 앱 키(바꾼 키 그대로) + 터미널·서비스 목록·팔레트 안에서만 쓰는 키. Esc나 같은 키로 닫는다

interface Row {
  keys: string[]
  label: string
}

const mod = IS_MAC ? 'Meta' : 'Ctrl'

const LOCAL: { title: string; rows: Row[] }[] = [
  {
    title: 'Terminal',
    rows: [
      { keys: ['Ctrl+Shift+C'], label: 'Copy (Ctrl+C when text is selected)' },
      { keys: [IS_MAC ? 'Meta+V' : 'Ctrl+V', 'Ctrl+Shift+V'], label: 'Paste' },
      { keys: [`${mod}+Click`], label: 'Open link · insert path' },
    ],
  },
  {
    title: 'Service list',
    rows: [
      { keys: ['J', 'K'], label: 'Select service' },
      { keys: ['S'], label: 'Start / stop' },
      { keys: ['R'], label: 'Restart' },
      { keys: ['E'], label: 'Edit service' },
      { keys: ['A'], label: 'Add service' },
      { keys: ['F'], label: 'Filter log: ALL → WARN+ → ERROR' },
      { keys: ['Enter'], label: 'Go to log' },
    ],
  },
  {
    title: 'Palette',
    rows: [
      { keys: ['↑', '↓'], label: 'Select' },
      { keys: ['Enter'], label: 'Run' },
      { keys: ['Esc'], label: 'Close' },
    ],
  },
]

function Keys({ keys }: { keys: string[] }): React.JSX.Element {
  return (
    <span className="keys">
      {keys.map((k) => (
        <span key={k} className="kbd">
          {formatBinding(k)}
        </span>
      ))}
    </span>
  )
}

export function ShortcutsHelp({ keymap, leaving, onClose }: { keymap: Keymap; leaving: boolean; onClose: () => void }): React.JSX.Element {
  // 키가 없는 동작(팔레트로만)은 빼고, 바꾼 키는 바꾼 대로
  const app = ACTIONS.filter((a) => keymap[a.id]).map((a) => ({ keys: [keymap[a.id]], label: a.label }))
  const onKey = (e: React.KeyboardEvent): void => {
    if (leaving || e.key !== 'Escape') return
    e.preventDefault()
    onClose()
  }
  return (
    <>
      <div className={`scrim ${leaving ? 'leaving' : ''}`} onMouseDown={leaving ? undefined : onClose} />
      <div className={`pop help ${leaving ? 'leaving' : ''}`} role="dialog" aria-label="단축키" data-keys-own="true" tabIndex={-1} ref={(el) => el?.focus()} onKeyDown={onKey}>
        <div className="help-body">
          <section>
            <div className="ghead">App</div>
            {app.map((r) => (
              <div key={r.label} className="help-row">
                <span>{r.label}</span>
                <Keys keys={r.keys} />
              </div>
            ))}
          </section>
          <section>
            {LOCAL.map((g) => (
              <div key={g.title}>
                <div className="ghead">{g.title}</div>
                {g.rows.map((r) => (
                  <div key={r.label} className="help-row">
                    <span>{r.label}</span>
                    <Keys keys={r.keys} />
                  </div>
                ))}
              </div>
            ))}
          </section>
        </div>
        <div className="foot">
          <span>
            <span className="kbd">Esc</span> 닫기
          </span>
          <span>키는 설정 Shortcuts에서 바꿔요</span>
        </div>
      </div>
    </>
  )
}
