import { useEffect, useState } from 'react'
import { ACTIONS, DEFAULT_KEYMAP, DROPDOWN_HEIGHT, DROPDOWN_WIDTH, effectiveKeymap, THEMES, type ActionId, type Settings } from '@shared/keymap'
import type { AppInfo, McpInfo, ShellOption, UpdateState } from '@shared/types'
import { eventToBinding, formatBinding, IS_MAC } from './keys'
import { BrandMark, CopyIcon, XIcon } from './icons'

// 설정: 창을 꽉 채우는 층. Esc로 닫는다. OS 기본 고르기(<select>)·체크박스 대신 앱 부품(칸 고르기·스위치)만 쓴다

type Section = 'general' | 'window' | 'shortcuts' | 'mcp' | 'about'
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'window', label: 'Window' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'mcp', label: 'MCP' },
  { id: 'about', label: 'About' },
]
const SECTION_KEY = 'wt-settings-section'

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }): React.JSX.Element {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }): React.JSX.Element {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Row({ title, note, children }: { title: string; note?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="set-row">
      <div className="label">
        <b>{title}</b>
        {note && <span>{note}</span>}
      </div>
      {children}
    </div>
  )
}

function Percent({ value, range, onChange }: { value: number; range: { min: number; max: number }; onChange: (n: number) => void }): React.JSX.Element {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = (): void => {
    const n = Number(text)
    if (Number.isFinite(n)) onChange(Math.min(range.max, Math.max(range.min, Math.round(n))))
    else setText(String(value))
  }
  return (
    <span className="num">
      <input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} aria-label="퍼센트" />
      <span className="muted">%</span>
    </span>
  )
}

export function SettingsScreen({ settings, info, update, onClose }: { settings: Settings; info: AppInfo | null; update: UpdateState | null; onClose: () => void }): React.JSX.Element {
  const [section, setSection] = useState<Section>(() => {
    try {
      const v = localStorage.getItem(SECTION_KEY) as Section | null
      return SECTIONS.some((s) => s.id === v) ? v! : 'general'
    } catch {
      return 'general'
    }
  })
  const [error, setError] = useState<string | null>(null)
  const [shells, setShells] = useState<ShellOption[] | null>(null)
  const [recording, setRecording] = useState<ActionId | null>(null)

  useEffect(() => void window.api.shells().then(setShells), [])
  useEffect(() => {
    try {
      localStorage.setItem(SECTION_KEY, section)
    } catch {
      // 기억하지 못해도 된다
    }
  }, [section])

  const set = async (patch: Partial<Settings>): Promise<void> => {
    const res = await window.api.setSettings(patch)
    setError(res.error ?? null)
  }

  // Esc로 닫기, 키 기록
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (recording) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') return setRecording(null)
        if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
          void set({ keymap: { ...settings.keymap, [recording]: '' } })
          return setRecording(null)
        }
        const b = eventToBinding(e)
        // 수정 키 없이 누른 글자는 셸 입력과 겹치므로 받지 않는다
        if (!b || !/^(Ctrl|Alt|Meta)\+/.test(b)) return
        void set({ keymap: { ...settings.keymap, [recording]: b } })
        setRecording(null)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, settings.keymap]) // eslint-disable-line react-hooks/exhaustive-deps

  const keymap = effectiveKeymap(settings.keymap)

  return (
    <div className="settings" role="dialog" aria-label="설정" data-keys-own="true">
      <header className="head" style={{ paddingLeft: IS_MAC ? 84 : 12 }}>
        <BrandMark />
        <b style={{ marginLeft: 4 }}>Settings</b>
        <span className="sp" />
        <button type="button" className="ibtn" aria-label="설정 닫기" title="닫기" onClick={onClose}>
          <XIcon />
        </button>
      </header>
      <div className="body">
        <nav className="side" aria-label="설정 묶음">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className={`row ${section === s.id ? 'on' : ''}`} onClick={() => setSection(s.id)}>
              <span className="name">{s.label}</span>
            </button>
          ))}
        </nav>
        <main className="pane card main">
          <div className="inner">
            {error && <div className="set-error">{error}</div>}

            {section === 'general' && (
              <>
                <div>
                  <h1>General</h1>
                  <p className="lead">테마와 셸, 켜고 끄는 방식을 정해요.</p>
                </div>
                <div className="set-group">
                  <Row title="Theme" note="System이면 OS의 밝게·어둡게를 따라가요">
                    <Seg value={settings.theme} options={THEMES} onChange={(theme) => void set({ theme })} />
                  </Row>
                  <Row title="Default shell" note="새 셸 탭이 이 셸로 떠요. 탭의 셸 이름을 눌러 바꿔도 이 값이 바뀌어요">
                    {shells ? <Seg value={settings.terminalShell} options={shells.map((s) => ({ id: s.id, label: s.label }))} onChange={(terminalShell) => void set({ terminalShell })} /> : <span className="muted">셸을 찾는 중…</span>}
                  </Row>
                  <Row title="Open at login" note="로그인하면 창 없이 트레이에서 시작해요">
                    <Switch on={settings.openAtLogin} label="로그인할 때 열기" onChange={(openAtLogin) => void set({ openAtLogin })} />
                  </Row>
                  <Row title="Notify when a long command finishes" note="10초 넘게 돈 명령이 끝났는데 그 탭을 보고 있지 않으면 알려요">
                    <Switch on={settings.notifyDone} label="명령 끝남 알림" onChange={(notifyDone) => void set({ notifyDone })} />
                  </Row>
                  <Row title="Notify when a service fails" note="서비스가 오류 패턴에 걸리거나 CRASHED가 되면 알려요">
                    <Switch on={settings.notifyServices} label="서비스 알림" onChange={(notifyServices) => void set({ notifyServices })} />
                  </Row>
                  {info?.platform === 'win32' && (
                    <Row title="Hide from taskbar" note="일반 창도 작업 표시줄에 버튼을 두지 않아요 (드롭다운은 늘 숨겨요)">
                      <Switch on={settings.hideTaskbar} label="작업 표시줄에서 숨기기" onChange={(hideTaskbar) => void set({ hideTaskbar })} />
                    </Row>
                  )}
                </div>
              </>
            )}

            {section === 'window' && (
              <>
                <div>
                  <h1>Window</h1>
                  <p className="lead">전역 키로 내려오는 드롭다운과 보통 창, 두 모양을 오가요.</p>
                </div>
                <div className="set-group">
                  <Row title="Start as" note="앱을 켤 때의 모양">
                    <Seg value={settings.startMode} options={[{ id: 'dropdown', label: 'Dropdown' }, { id: 'window', label: 'Window' }]} onChange={(startMode) => void set({ startMode })} />
                  </Row>
                  <Row title="Dropdown width" note={`화면 폭의 ${DROPDOWN_WIDTH.min}~${DROPDOWN_WIDTH.max}%`}>
                    <Percent value={settings.dropdownWidth} range={DROPDOWN_WIDTH} onChange={(dropdownWidth) => void set({ dropdownWidth })} />
                  </Row>
                  <Row title="Dropdown height" note={`화면 높이의 ${DROPDOWN_HEIGHT.min}~${DROPDOWN_HEIGHT.max}%. 드롭다운 아래 가장자리를 끌어도 돼요`}>
                    <Percent value={settings.dropdownHeight} range={DROPDOWN_HEIGHT} onChange={(dropdownHeight) => void set({ dropdownHeight })} />
                  </Row>
                  <Row title="Sidebar in window mode" note="드롭다운에는 사이드바가 없어요">
                    <Switch on={settings.sidebar} label="사이드바" onChange={(sidebar) => void set({ sidebar })} />
                  </Row>
                </div>
              </>
            )}

            {section === 'shortcuts' && (
              <>
                <div>
                  <h1>Shortcuts</h1>
                  <p className="lead">칸을 누르고 새 키를 눌러요. Backspace는 키를 비우고, Esc는 취소해요. Ctrl·Alt가 들어간 키만 받아요 (나머지는 셸 입력이라서).</p>
                </div>
                <div className="set-group">
                  {ACTIONS.map((a) => {
                    const value = keymap[a.id]
                    const changed = value !== DEFAULT_KEYMAP[a.id]
                    return (
                      <Row key={a.id} title={a.label} note={a.scope === 'system' ? '앱 밖에서도 동작해요' : undefined}>
                        {changed && (
                          <button type="button" className="btn sm" onClick={() => void set({ keymap: { ...settings.keymap, [a.id]: DEFAULT_KEYMAP[a.id] } })}>
                            Reset
                          </button>
                        )}
                        <button type="button" className={`keyrec ${recording === a.id ? 'rec' : ''}`} onClick={() => setRecording(recording === a.id ? null : a.id)}>
                          {recording === a.id ? '키를 누르세요…' : value ? formatBinding(value) : '—'}
                        </button>
                      </Row>
                    )
                  })}
                  <Row title="Fixed keys" note="바꿀 수 없어요">
                    <span className="muted">F11 전체 화면 · 선택이 있을 때 Ctrl+C 복사 · Ctrl+V 붙여넣기</span>
                  </Row>
                </div>
              </>
            )}

            {section === 'mcp' && <McpSection />}

            {section === 'about' && (
              <>
                <div>
                  <h1>About</h1>
                  <p className="lead">WHENTERMINAL {info?.version}{info?.dev ? ' (dev)' : ''}</p>
                </div>
                <div className="set-group">
                  <Row title="Updates" note={updateNote(update)}>
                    {update?.status === 'ready' || update?.status === 'available' ? (
                      <button type="button" className="btn sm primary" onClick={() => void window.api.applyUpdate()}>
                        {update.status === 'ready' ? 'Restart to update' : 'Open release page'}
                      </button>
                    ) : (
                      <button type="button" className="btn sm" disabled={update?.status === 'checking' || update?.status === 'downloading'} onClick={() => void window.api.checkUpdate()}>
                        Check
                      </button>
                    )}
                  </Row>
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

function updateNote(u: UpdateState | null): string {
  if (!u) return ''
  switch (u.status) {
    case 'checking':
      return '확인하는 중이에요'
    case 'latest':
      return '최신 버전이에요'
    case 'available':
      return `새 버전 ${u.latest}이 있어요`
    case 'downloading':
      return `새 버전 ${u.latest}을 받는 중이에요 (${u.percent ?? 0}%)`
    case 'ready':
      return `새 버전 ${u.latest}을 받았어요. 다시 켜면 설치돼요`
    case 'error':
      return `확인하지 못했어요: ${u.error}`
    default:
      return u.autoInstall ? '새 버전을 스스로 받아 설치해요' : '새 버전이 있으면 릴리즈 페이지로 안내해요'
  }
}

const MCP_TOOLS: [string, string][] = [
  ['list_projects', '프로젝트와 탭·서비스 수'],
  ['list_tabs', '셸 탭 목록 (셸이 떠 있는지)'],
  ['read_tab', '셸 탭의 최근 출력. cursor로 새로 나온 것만'],
  ['list_services', '서비스 상태·다시 띄운 횟수·오류 패턴에 걸린 줄'],
  ['service_logs', '서비스 로그. grep으로 거르기'],
]

function McpSection(): React.JSX.Element {
  const [mcp, setMcp] = useState<McpInfo | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => void window.api.mcpInfo().then(setMcp), [])
  const copy = (): void => {
    if (!mcp) return
    void navigator.clipboard.writeText(mcp.command).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  return (
    <>
      <div>
        <h1>MCP</h1>
        <p className="lead">Claude Code·whenchat 같은 에이전트가 이 앱의 셸 탭과 서비스를 읽어요. 앱이 켜져 있을 때만 동작하고, 지금은 읽기만 해요.</p>
      </div>
      <div className="set-group">
        <Row title="Register in Claude Code" note="터미널에서 한 번 실행하면 모든 폴더에서 써요. 이미 등록했다면 claude mcp remove --scope user whenterminal 뒤에 다시">
          <button type="button" className="btn sm" onClick={copy} disabled={!mcp}>
            <CopyIcon className="ico sm" />
            {copied ? 'Copied' : 'Copy command'}
          </button>
        </Row>
        {mcp && (
          <div className="field mono" style={{ height: 'auto', padding: '10px 12px', fontSize: 12, wordBreak: 'break-all', userSelect: 'text', color: 'var(--text2)' }}>
            {mcp.command}
          </div>
        )}
        {mcp && !mcp.ready && <div className="set-error">서버 파일이 아직 없어요. 개발 실행이면 npm run build가 out/mcp/server.cjs를 만들어요.</div>}
        <Row title="Bridge" note="MCP 서버가 앱에 묻는 길 (127.0.0.1, 토큰은 앱을 켤 때마다 새로)">
          <span className={`st ${mcp?.port ? 'ok' : 'bad'}`}>{mcp?.port ? `ON :${mcp.port}` : 'OFF'}</span>
        </Row>
      </div>
      <div className="set-group">
        <div className="ghead" style={{ paddingLeft: 0 }}>Tools</div>
        {MCP_TOOLS.map(([name, note]) => (
          <Row key={name} title={name} note={note}>
            <span className="st">READ</span>
          </Row>
        ))}
      </div>
    </>
  )
}
