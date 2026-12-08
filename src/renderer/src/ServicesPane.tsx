import { useEffect, useRef, useState } from 'react'
import { serviceTermId, type Project, type ServiceDef, type ServiceState } from '@shared/types'
import { LOG_FILTERS, type LogFilter } from '@shared/log-level'
import { attach, focusTab, setLogFilter, setServiceLog, useTabMetas } from './terminals'
import { useFlip, useGlide, usePresence } from './motion'
import { FindBar } from './TerminalPane'
import { ServiceForm } from './ServiceForm'
import { Seg } from './Seg'
import { chipClass, dotClass, isBad, statusLabel, uptime } from './services-ui'
import { tailLines } from '@shared/text'
import { AlertIcon, CopyIcon, EditIcon, PlayIcon, PlusIcon, RestartIcon, SearchIcon, StopIcon, TerminalIcon } from './icons'

// 프로젝트의 서비스 탭: 위는 서비스 목록, 아래는 고른 서비스의 로그(xterm, 입력도 받는다).
// 목록에 포커스가 있으면 J/K(↑↓) 고르기 · S 켜기/끄기 · R 다시 띄우기 · E 고치기 · F 로그 거르기(ALL→WARN+→ERROR) · Enter 로그로.
// 로그의 오류·경고 줄에는 색이 붙는다 (terminals.ts)

const pickedKey = (projectId: string): string => `wt-svc-picked:${projectId}`
function loadPicked(projectId: string): string | null {
  try {
    return localStorage.getItem(pickedKey(projectId))
  } catch {
    return null
  }
}

function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

const running = (s: ServiceState | undefined): boolean => !!s && s.status !== 'stopped' && s.status !== 'crashed'

export function ServicesPane({ project, states, finding, onFindOpen, onFindClose, adding, onAddDone }: {
  project: Project
  states: Record<string, ServiceState>
  finding: boolean
  onFindOpen: () => void
  onFindClose: () => void
  /** 팔레트 등 바깥에서 '서비스 더하기'를 눌렀다 */
  adding: boolean
  onAddDone: () => void
}): React.JSX.Element {
  const [picked, setPicked] = useState<string | null>(() => loadPicked(project.id))
  const [editing, setEditing] = useState<ServiceDef | 'new' | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const now = useNow(30_000)
  const svc = project.services.find((s) => s.id === picked) ?? project.services[0]
  const st = svc ? states[svc.id] : undefined
  // 고른 서비스 표시는 미끄러지고, 서비스가 생기거나 지워지면 줄이 자리를 옮겨 간다
  useGlide(listRef, svc?.id, '.svc-row.on', { group: project.id })
  useFlip(listRef, project.services.map((x) => x.id).join(','), project.id)
  const find = usePresence(finding && svc ? serviceTermId(svc.id) : null)
  const metas = useTabMetas()
  const [copied, setCopied] = useState(false)
  // PORT BUSY의 Kill and start: 남의 프로세스를 끝내므로 두 번 눌러야 한다 (3초)
  const [killArmed, setKillArmed] = useState(false)
  useEffect(() => {
    if (!killArmed) return
    const t = setTimeout(() => setKillArmed(false), 3000)
    return () => clearTimeout(t)
  }, [killArmed])
  useEffect(() => setKillArmed(false), [svc?.id, st?.portBusy?.pid])
  const killAndStart = (): void => {
    if (!svc) return
    if (!killArmed) return setKillArmed(true)
    setKillArmed(false)
    void window.api.freeServicePort(svc.id)
  }
  // 알림 칸의 Copy: 오류 줄이 있으면 그 줄, CRASHED면 로그 끝 50줄
  const copyAlert = async (): Promise<void> => {
    if (!svc) return
    const text = st?.alert ? st.alert.line : tailLines(await window.api.serviceBuffer(svc.id), 50).join('\n')
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  const copyButton = (
    <button type="button" className="btn sm" onClick={() => void copyAlert().catch(() => {})}>
      <CopyIcon className="ico sm" />
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
  const filter: LogFilter = (svc && metas[serviceTermId(svc.id)]?.logFilter) || 'all'

  useEffect(() => {
    if (adding) setEditing('new')
  }, [adding])
  useEffect(() => {
    if (!svc) return
    try {
      localStorage.setItem(pickedKey(project.id), svc.id)
    } catch {
      // 기억하지 못해도 된다
    }
  }, [svc?.id, project.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // 탭을 열면 목록에 포커스 (한 글자 키를 바로 받게)
  useEffect(() => {
    requestAnimationFrame(() => {
      if (!document.querySelector('[role="dialog"]:not(.leaving)')) listRef.current?.focus()
    })
  }, [project.id])

  const toggle = (s: ServiceDef): void => void (running(states[s.id]) ? window.api.stopService(s.id) : window.api.startService(s.id))

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    const list = project.services
    const i = Math.max(0, list.findIndex((s) => s.id === svc?.id))
    const step = e.key === 'ArrowDown' || e.code === 'KeyJ' ? 1 : e.key === 'ArrowUp' || e.code === 'KeyK' ? -1 : 0
    if (step && list.length) setPicked(list[(i + step + list.length) % list.length].id)
    else if (e.code === 'KeyS' && svc) toggle(svc)
    else if (e.code === 'KeyR' && svc) void window.api.restartService(svc.id)
    else if (e.code === 'KeyE' && svc) setEditing(svc)
    else if (e.code === 'KeyA') setEditing('new')
    else if (e.code === 'KeyF' && svc) setLogFilter(svc.id, LOG_FILTERS[(LOG_FILTERS.findIndex((f) => f.id === filter) + 1) % LOG_FILTERS.length].id)
    else if (e.key === 'Enter' && svc) focusTab(serviceTermId(svc.id))
    else return
    e.preventDefault()
  }

  const closeForm = (savedId?: string): void => {
    setEditing(null)
    onAddDone()
    if (savedId) setPicked(savedId)
    requestAnimationFrame(() => listRef.current?.focus())
  }

  const running_ = project.services.filter((s) => running(states[s.id])).length

  return (
    <div className="pane svc-pane">
      <section className="card svc-list" aria-label="서비스 목록">
        <div className="pbar">
          <b>{project.name}</b>
          <span>
            서비스 {project.services.length}개{project.services.length ? ` · ${running_}개 도는 중` : ''}
          </span>
          <span className="sp" />
          {project.services.length > 0 && (
            <>
              <button type="button" className="btn sm" onClick={() => project.services.forEach((s) => !running(states[s.id]) && void window.api.startService(s.id))}>
                <PlayIcon className="ico sm" />
                Start all
              </button>
              <button type="button" className="btn sm" onClick={() => project.services.forEach((s) => running(states[s.id]) && void window.api.stopService(s.id))}>
                <StopIcon className="ico sm" />
                Stop all
              </button>
            </>
          )}
          <button type="button" className="btn sm" onClick={() => setEditing('new')}>
            <PlusIcon className="ico sm" />
            Add service
          </button>
        </div>
        {project.services.length === 0 ? (
          <div className="empty" style={{ padding: '28px 16px' }}>
            <b>서비스가 없어요</b>
            <span>개발 서버·감시 스크립트처럼 늘 켜 두는 명령을 더하면 여기서 켜고 끄고, 죽으면 다시 띄워요.</span>
            <button type="button" className="btn primary" onClick={() => setEditing('new')}>
              <PlusIcon className="ico sm" />
              Add service
            </button>
          </div>
        ) : (
          <div className="svc-rows" role="listbox" aria-label="서비스" tabIndex={0} ref={listRef} onKeyDown={onKey}>
            {project.services.map((s) => {
              const state = states[s.id]
              const on = s.id === svc?.id
              return (
                <div key={s.id} data-flip={s.id} role="option" aria-selected={on} className={`row svc-row ${on ? 'on' : ''} ${isBad(state) ? 'bad' : ''}`} onClick={() => setPicked(s.id)} onDoubleClick={() => setEditing(s)}>
                  <span className={`dot ${dotClass(state)}`} />
                  <span className="svc-name">{s.name}</span>
                  <code className="svc-cmd">{s.cmd}</code>
                  <span className="svc-port mono">{s.port ? `:${s.port}` : ''}</span>
                  <span className="svc-meta">
                    {state?.waiting?.length
                      ? `waiting for ${state.waiting.map((id) => project.services.find((x) => x.id === id)?.name ?? id).join(', ')}`
                      : state?.status === 'running'
                        ? uptime(state.since, now)
                        : state?.restarts
                          ? `${state.restarts}번 다시 띄움`
                          : s.after?.length
                            ? `after ${s.after.map((id) => project.services.find((x) => x.id === id)?.name).filter(Boolean).join(', ')}`
                            : s.autostart
                              ? 'autostart'
                              : ''}
                  </span>
                  <span className={`st ${chipClass(state)} svc-st`}>{statusLabel(state)}</span>
                  <button type="button" className="ibtn" title={running(state) ? '끄기' : '켜기'} aria-label={running(state) ? '끄기' : '켜기'} onClick={(e) => (e.stopPropagation(), toggle(s))}>
                    {running(state) ? <StopIcon className="ico sm" /> : <PlayIcon className="ico sm" />}
                  </button>
                  <button type="button" className="ibtn" title="다시 띄우기" aria-label="다시 띄우기" onClick={(e) => (e.stopPropagation(), void window.api.restartService(s.id))}>
                    <RestartIcon className="ico sm" />
                  </button>
                  <button type="button" className="ibtn" title="고치기" aria-label="고치기" onClick={(e) => (e.stopPropagation(), setEditing(s))}>
                    <EditIcon className="ico sm" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {svc && (
        <section className="card pane" aria-label={`${svc.name} 로그`}>
          <div className="pbar">
            <TerminalIcon className="ico sm" />
            <b>{svc.name}</b>
            <span className="path mono">{svc.cmd}</span>
            <span className="sp" />
            <Seg size="sm" label="로그 거르기" value={filter} options={LOG_FILTERS} onChange={(f) => setLogFilter(svc.id, f)} />
            <button type="button" className="ibtn" title="찾기" aria-label="로그에서 찾기" onClick={onFindOpen}>
              <SearchIcon className="ico sm" />
            </button>
            <button type="button" className={`btn sm ${running(st) ? '' : 'primary'}`} onClick={() => toggle(svc)}>
              {running(st) ? <StopIcon className="ico sm" /> : <PlayIcon className="ico sm" />}
              {running(st) ? 'Stop' : 'Start'}
            </button>
          </div>
          {st?.portBusy && (
            <div className="svc-alert" role="alert">
              <AlertIcon className="ico" />
              <span>
                {st.portBusy.port} 포트를 {st.portBusy.name ?? '다른 프로세스'}
                {st.portBusy.pid ? ` (PID ${st.portBusy.pid})` : ''}가 쓰고 있어서 띄우지 않았어요
              </span>
              {st.portBusy.pid && (
                <button type="button" className={`btn sm ${killArmed ? 'armed' : ''}`} onClick={killAndStart} title={killArmed ? '한 번 더 누르면 끝내고 켜요' : undefined}>
                  {killArmed ? `Kill ${st.portBusy.name ?? 'process'}?` : 'Kill and start'}
                </button>
              )}
              <button type="button" className="btn sm" onClick={() => void window.api.clearServiceAlert(svc.id)}>
                Dismiss
              </button>
            </div>
          )}
          {st?.alert && (
            <div className={`svc-alert ${st.alert.level === 'warn' ? 'warn' : ''}`} role="alert">
              <AlertIcon className="ico" />
              <span className="mono">{st.alert.line}</span>
              {copyButton}
              <button type="button" className="btn sm" onClick={() => void window.api.clearServiceAlert(svc.id)}>
                Dismiss
              </button>
            </div>
          )}
          {st?.status === 'crashed' && !st.alert && (
            <div className="svc-alert" role="alert">
              <AlertIcon className="ico" />
              <span>{svc.restart === 'on-crash' ? '세 번 다시 띄웠는데 모두 끝났어요. 로그를 확인하고 Start로 다시 켜세요.' : `코드 ${st.exitCode ?? '?'}로 끝났어요.`}</span>
              {copyButton}
            </div>
          )}
          {find.item && <FindBar key={find.gen} tabId={find.item} leaving={find.leaving} onClose={onFindClose} />}
          <ServiceLog key={svc.id} id={svc.id} errorPattern={svc.errorPattern} />
        </section>
      )}

      {editing && <ServiceForm projectId={project.id} projectPath={project.path} services={project.services} initial={editing === 'new' ? null : editing} onClose={closeForm} />}
    </div>
  )
}

function ServiceLog({ id, errorPattern }: { id: string; errorPattern?: string }): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  // 오류 패턴을 먼저 알려 준 뒤 붙인다 (처음 그릴 때부터 그 패턴으로 색을 붙이게)
  useEffect(() => setServiceLog(id, errorPattern), [id, errorPattern])
  useEffect(() => {
    if (!hostRef.current) return
    return attach(serviceTermId(id), hostRef.current, false)
  }, [id])
  return <div className="term-host" ref={hostRef} />
}
