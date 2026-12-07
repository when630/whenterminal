import { useEffect, useRef, useState } from 'react'
import { SOFT, useGlide } from './motion'
import { ACCENTS, ACTIONS, DEFAULT_KEYMAP, DROPDOWN_HEIGHT, DROPDOWN_WIDTH, effectiveKeymap, THEMES, type ActionId, type Settings } from '@shared/keymap'
import type { AppInfo, McpInfo, McpLogEntry, ShellOption, SshHost, SshHostDef, UpdateState } from '@shared/types'
import { eventToBinding, formatBinding, IS_MAC } from './keys'
import { BrandMark, CopyIcon, EditIcon, GlobeIcon, PlusIcon, XIcon } from './icons'
import { tagClass } from './ssh-ui'

// 설정: 창을 꽉 채우는 층. Esc로 닫는다. OS 기본 고르기(<select>)·체크박스 대신 앱 부품(칸 고르기·스위치)만 쓴다

type Section = 'general' | 'window' | 'shortcuts' | 'ssh' | 'mcp' | 'about'
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'window', label: 'Window' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'ssh', label: 'SSH' },
  { id: 'mcp', label: 'MCP' },
  { id: 'about', label: 'About' },
]
const SECTION_KEY = 'wt-settings-section'

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }): React.JSX.Element {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }): React.JSX.Element {
  // 고른 칸의 알약이 옆으로 미끄러진다 (whendesk 탭 알약과 같은 길이·곡선)
  const ref = useRef<HTMLDivElement>(null)
  useGlide(ref, value, 'button.on', { duration: 260, easing: SOFT })
  return (
    <div className="seg" role="radiogroup" ref={ref}>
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

export function SettingsScreen({ section: initial, settings, info, update, onClose, leaving = false }: { section?: string; settings: Settings; info: AppInfo | null; update: UpdateState | null; onClose: () => void; leaving?: boolean }): React.JSX.Element {
  const [section, setSection] = useState<Section>(() => {
    if (SECTIONS.some((s) => s.id === initial)) return initial as Section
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
  const navRef = useRef<HTMLElement>(null)
  useGlide(navRef, section, '.row.on')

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
    if (leaving) return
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
  }, [recording, settings.keymap, leaving]) // eslint-disable-line react-hooks/exhaustive-deps

  const keymap = effectiveKeymap(settings.keymap)

  return (
    <div className={`settings ${leaving ? 'leaving' : ''}`} role="dialog" aria-label="설정" data-keys-own="true">
      <header className="head" style={{ paddingLeft: IS_MAC ? 84 : 12 }}>
        <BrandMark />
        <b style={{ marginLeft: 4 }}>Settings</b>
        <span className="sp" />
        <button type="button" className="ibtn" aria-label="설정 닫기" title="닫기" onClick={onClose}>
          <XIcon />
        </button>
      </header>
      <div className="body">
        <nav className="side" ref={navRef} aria-label="설정 묶음">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className={`row ${section === s.id ? 'on' : ''}`} onClick={() => setSection(s.id)}>
              <span className="name">{s.label}</span>
            </button>
          ))}
        </nav>
        <main className="pane card main">
          <div className="inner" key={section}>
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
                  <Row title="Accent" note="고른 것·지금 볼 것·주 버튼의 색 (when 시리즈와 같은 셋)">
                    <Seg value={settings.accent} options={ACCENTS} onChange={(accent) => void set({ accent })} />
                  </Row>
                  <Row title="Default shell" note="새 셸 탭이 이 셸로 떠요. 탭의 셸 이름을 눌러 바꿔도 이 값이 바뀌어요">
                    {shells ? <Seg value={settings.terminalShell} options={shells.map((s) => ({ id: s.id, label: s.label }))} onChange={(terminalShell) => void set({ terminalShell })} /> : <span className="muted">셸을 찾는 중…</span>}
                  </Row>
                  <Row title="Shell integration" note="pwsh·bash·zsh가 명령 시작·끝·종료 코드를 알려 줘요 (명령 끝남·실패 표시, 명령 사이 이동·출력 복사, MCP 종료 코드). 프로필은 그대로 읽고 표시만 덧붙여요. 새로 띄우는 셸부터">
                    <Switch on={settings.shellIntegration} label="셸 통합" onChange={(shellIntegration) => void set({ shellIntegration })} />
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

            {section === 'ssh' && <SshSection />}
            {section === 'mcp' && <McpSection settings={settings} set={(patch) => void set(patch)} />}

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

const MCP_TOOLS: [string, string, 'READ' | 'WRITE'][] = [
  ['list_projects', '프로젝트와 탭·서비스 수', 'READ'],
  ['list_tabs', '셸·SSH 탭 목록 (셸이 떠 있는지, 사람이 언제 쳤는지)', 'READ'],
  ['read_tab', '탭의 최근 출력. cursor로 새로 나온 것만', 'READ'],
  ['list_services', '서비스 상태·다시 띄운 횟수·오류 패턴에 걸린 줄', 'READ'],
  ['service_logs', '서비스 로그. grep으로 거르기', 'READ'],
  ['list_ssh_hosts', 'SSH 호스트 별칭과 표시만 (사용자·키는 주지 않음)', 'READ'],
  ['run_command', '탭에 명령을 넣고 프롬프트로 돌아올 때까지 기다려 출력을 돌려줘요', 'WRITE'],
  ['send_keys', '돌고 있는 프로그램에 글자·키 (y/n, Ctrl+C)', 'WRITE'],
  ['open_tab', 'MCP 셸 탭 열기 (보고 있는 탭은 그대로)', 'WRITE'],
  ['start/stop/restart_service', '서비스 켜고 끄기', 'WRITE'],
  ['add_project', '폴더를 프로젝트로 더하기 (보고 있는 프로젝트는 그대로)', 'WRITE'],
  ['add_service', '서비스 정의하기 (같은 이름이면 고침, 바로 켜기)', 'WRITE'],
]

const RESULT_CLASS: Record<McpLogEntry['result'], string> = { ok: 'ok', 'new-tab': 'warn', timeout: 'warn', blocked: 'bad', error: 'bad' }
const RESULT_LABEL: Record<McpLogEntry['result'], string> = { ok: 'OK', 'new-tab': 'NEW TAB', timeout: 'TIMEOUT', blocked: 'BLOCKED', error: 'ERROR' }

function McpSection({ settings, set }: { settings: Settings; set: (patch: Partial<Settings>) => void }): React.JSX.Element {
  const [mcp, setMcp] = useState<McpInfo | null>(null)
  const [log, setLog] = useState<McpLogEntry[]>([])
  const [copied, setCopied] = useState(false)
  useEffect(() => void window.api.mcpInfo().then(setMcp), [])
  useEffect(() => {
    void window.api.mcpLog().then(setLog)
    return window.api.onMcpLogged((e) => setLog((l) => [...l, e].slice(-200)))
  }, [])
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
        <p className="lead">Claude Code·whenchat 같은 에이전트가 이 앱의 탭과 서비스를 읽고, 허용하면 명령도 보내요. 앱이 켜져 있을 때만 동작해요.</p>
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
        <div className="ghead" style={{ paddingLeft: 0 }}>Permissions</div>
        <Row title="Read tabs and services" note="늘 켜져 있어요 (출력·로그·상태를 읽기만)">
          <span className="st ok">ON</span>
        </Row>
        <Row title="Run commands and control services" note="run_command·send_keys·open_tab·서비스 켜고 끄기·프로젝트와 서비스 더하기. 사람이 5초 안에 친 탭에는 넣지 않고 새 탭을 열어요">
          <Switch on={settings.mcpWrite} label="쓰기 허용" onChange={(mcpWrite) => set({ mcpWrite })} />
        </Row>
        <Row title="Allow writes to SSH tabs" note="원격 서버에 명령이 가요. 꼭 필요할 때만 켜세요">
          <Switch on={settings.mcpSshWrite} label="SSH 탭 쓰기 허용" onChange={(mcpSshWrite) => set({ mcpSshWrite })} />
        </Row>
      </div>
      <div className="set-group">
        <div className="ghead" style={{ paddingLeft: 0 }}>MCP log</div>
        {log.length === 0 ? (
          <span className="muted" style={{ padding: '8px 0' }}>아직 MCP가 쓰기 도구로 한 일이 없어요. 앱을 다시 켜면 지워져요.</span>
        ) : (
          <div className="mcp-log">
            {[...log].reverse().map((e, i) => (
              <div key={`${e.at}-${i}`} className="mcp-log-row">
                <span className="mono muted">{new Date(e.at).toLocaleTimeString([], { hour12: false })}</span>
                <span>{e.client}</span>
                <code>{e.tool}</code>
                <span className="mcp-log-target" title={`${e.target} · ${e.detail}${e.note ? ` — ${e.note}` : ''}`}>
                  {e.target} · <span className="mono">{e.detail}</span>
                </span>
                <span className={`st ${RESULT_CLASS[e.result]}`}>{RESULT_LABEL[e.result]}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="set-group">
        <div className="ghead" style={{ paddingLeft: 0 }}>Tools</div>
        {MCP_TOOLS.map(([name, note, kind]) => (
          <Row key={name} title={name} note={note}>
            <span className={`st ${kind === 'WRITE' ? (settings.mcpWrite ? 'warn' : '') : 'ok'}`}>{kind === 'WRITE' && !settings.mcpWrite ? 'OFF' : kind}</span>
          </Row>
        ))}
      </div>
    </>
  )
}

const EMPTY_HOST: Partial<SshHostDef> = { alias: '', hostname: '', user: '', identityFile: '', jump: '' }

/** SSH: ~/.ssh/config 호스트(보기·표시만)와 앱에서 더한 호스트(더하기·고치기·지우기) */
function SshSection(): React.JSX.Element {
  const [hosts, setHosts] = useState<(SshHost & { line: string })[]>([])
  const [editing, setEditing] = useState<{ prev?: string; def: Partial<SshHostDef> } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [armed, setArmed] = useState<string | null>(null)
  const reload = (): void => void window.api.sshHosts().then(setHosts)
  useEffect(reload, [])

  const save = async (): Promise<void> => {
    if (!editing) return
    const d = editing.def
    try {
      await window.api.sshSaveHost({ ...d, port: d.port ? Number(d.port) : undefined }, editing.prev)
      setEditing(null)
      setError(null)
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    }
  }
  const tag = (alias: string, current: string | undefined): void => {
    const order = ['', 'PROD', 'STAGING', 'DEV']
    const next = order[(order.indexOf(current ?? '') + 1) % order.length]
    void window.api.sshSetTag(alias, next).then(reload)
  }
  const field = (k: keyof SshHostDef, label: string, placeholder: string, note?: string): React.JSX.Element => (
    <label className="form-row">
      <span className="form-label">{label}</span>
      <span className="field">
        <input className="mono" value={String(editing?.def[k] ?? '')} placeholder={placeholder} onChange={(e) => setEditing((x) => (x ? { ...x, def: { ...x.def, [k]: e.target.value } } : x))} />
      </span>
      {note && <span className="form-note">{note}</span>}
    </label>
  )

  return (
    <>
      <div>
        <h1>SSH</h1>
        <p className="lead">SSH 탭은 시스템 OpenSSH(ssh)로 접속해요. 비밀번호는 저장하지 않아요. 키와 ssh-agent를 쓰세요.</p>
      </div>
      <div className="set-group">
        <div className="ghead" style={{ paddingLeft: 0 }}>
          Hosts
          <span className="sp" />
        </div>
        {hosts.length === 0 && <span className="muted" style={{ padding: '8px 0' }}>~/.ssh/config에도, 앱에도 호스트가 없어요.</span>}
        {hosts.map((h) => (
          <div key={h.alias} className="set-row">
            <GlobeIcon className="ico sm" />
            <div className="label">
              <b>{h.alias}</b>
              <span className="mono">
                {h.line} · {h.source === 'config' ? '~/.ssh/config' : 'app'}
              </span>
            </div>
            <button type="button" className={`st ${tagClass(h.tag)}`} title="누를 때마다 표시를 바꿔요 (없음 → PROD → STAGING → DEV)" onClick={() => tag(h.alias, h.tag)}>
              {h.tag ?? 'NO TAG'}
            </button>
            {h.source === 'app' && (
              <>
                <button type="button" className="ibtn" aria-label="고치기" title="고치기" onClick={() => setEditing({ prev: h.alias, def: { ...h } })}>
                  <EditIcon className="ico sm" />
                </button>
                <button
                  type="button"
                  className={`btn sm ${armed === h.alias ? 'armed' : ''}`}
                  onClick={() => {
                    if (armed !== h.alias) return setArmed(h.alias)
                    setArmed(null)
                    void window.api.sshRemoveHost(h.alias).then(reload)
                  }}
                >
                  {armed === h.alias ? 'Delete?' : 'Delete'}
                </button>
              </>
            )}
          </div>
        ))}
        {!editing && (
          <div style={{ paddingTop: 10 }}>
            <button type="button" className="btn sm" onClick={() => setEditing({ def: { ...EMPTY_HOST } })}>
              <PlusIcon className="ico sm" />
              Add host
            </button>
          </div>
        )}
      </div>
      {editing && (
        <div className="set-group card" style={{ padding: '14px 16px', gap: 10 }}>
          {field('alias', 'Alias', 'staging-api', '탭 이름과 MCP에 보이는 이름')}
          {field('hostname', 'Host', 'staging.example.internal')}
          {field('user', 'User', 'deploy')}
          {field('port', 'Port', '22')}
          {field('identityFile', 'Key file', '~/.ssh/id_ed25519')}
          {field('jump', 'Jump host', 'bastion', '-J로 거쳐 가요')}
          {error && <div className="set-error">{error}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn sm" onClick={() => (setEditing(null), setError(null))}>
              Cancel
            </button>
            <button type="button" className="btn sm primary" onClick={() => void save()}>
              Save
            </button>
          </div>
        </div>
      )}
    </>
  )
}
