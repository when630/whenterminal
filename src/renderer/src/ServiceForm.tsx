import { useEffect, useRef, useState } from 'react'
import type { ServiceDef } from '@shared/types'
import { compileErrorPattern } from '@shared/log-level'
import { XIcon } from './icons'
import { IS_MAC } from './keys'

// 서비스 더하기·고치기. 떠 있는 창이라 Esc로 닫는다. 지우기는 두 번 눌러야 한다

const envText = (env: Record<string, string> | undefined): string =>
  Object.entries(env ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')

function parseEnv(text: string): { env: Record<string, string>; bad?: string } {
  const env: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const at = line.indexOf('=')
    const key = at > 0 ? line.slice(0, at).trim() : ''
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return { env, bad: line }
    env[key] = line.slice(at + 1)
  }
  return { env }
}

export function ServiceForm({ projectId, projectPath, services, initial, onClose }: {
  projectId: string
  projectPath: string
  /** 같은 프로젝트의 서비스들 (Start after 고르기) */
  services: ServiceDef[]
  initial: ServiceDef | null
  onClose: (savedId?: string) => void
}): React.JSX.Element {
  const [name, setName] = useState(initial?.name ?? '')
  const [cmd, setCmd] = useState(initial?.cmd ?? '')
  const [cwd, setCwd] = useState(initial?.cwd ?? '')
  const [port, setPort] = useState(initial?.port ? String(initial.port) : '')
  const [pattern, setPattern] = useState(initial?.errorPattern ?? '')
  const [env, setEnv] = useState(envText(initial?.env))
  const [autostart, setAutostart] = useState(initial?.autostart ?? false)
  const [restart, setRestart] = useState<ServiceDef['restart']>(initial?.restart ?? 'on-crash')
  const others = services.filter((s) => s.id !== initial?.id)
  const [after, setAfter] = useState<string[]>(() => (initial?.after ?? []).filter((id) => others.some((s) => s.id === id)))
  const toggleAfter = (id: string): void => setAfter((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]))
  const [error, setError] = useState<string | null>(null)
  const [armed, setArmed] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => nameRef.current?.focus(), [])
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(t)
  }, [armed])

  const save = async (): Promise<void> => {
    if (!name.trim() || !cmd.trim()) return setError('이름과 명령을 적어 주세요')
    const p = port.trim() ? Number(port) : undefined
    if (p !== undefined && !(Number.isInteger(p) && p > 0 && p < 65536)) return setError('포트는 1~65535 숫자예요')
    if (pattern.trim()) {
      try {
        if (!compileErrorPattern(pattern)) throw new Error('bad pattern')
      } catch {
        return setError('오류 패턴이 정규식으로 읽히지 않아요')
      }
    }
    const parsed = parseEnv(env)
    if (parsed.bad) return setError(`환경 변수 줄을 읽지 못했어요: ${parsed.bad}`)
    try {
      const id = await window.api.saveService(projectId, {
        ...(initial ? { id: initial.id } : {}),
        name,
        cmd,
        cwd: cwd || undefined,
        port: p,
        errorPattern: pattern || undefined,
        env: parsed.env,
        autostart,
        restart,
        after,
      })
      onClose(id)
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    }
  }

  const remove = (): void => {
    if (!initial) return
    if (!armed) return setArmed(true)
    void window.api.removeService(initial.id).then(() => onClose())
  }

  const field = (label: string, value: string, set: (v: string) => void, opts: { placeholder?: string; mono?: boolean; ref?: React.Ref<HTMLInputElement>; note?: string } = {}): React.JSX.Element => (
    <label className="form-row">
      <span className="form-label">{label}</span>
      <span className="field">
        <input ref={opts.ref} value={value} placeholder={opts.placeholder} className={opts.mono ? 'mono' : undefined} onChange={(e) => set(e.target.value)} />
      </span>
      {opts.note && <span className="form-note">{opts.note}</span>}
    </label>
  )

  return (
    <>
      <div className="scrim" onMouseDown={() => onClose()} />
      <div
        className="pop form"
        role="dialog"
        aria-label={initial ? '서비스 고치기' : '서비스 더하기'}
        data-keys-own="true"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            void save()
          }
        }}
      >
        <div className="pbar">
          <b>{initial ? `Edit ${initial.name}` : 'Add service'}</b>
          <span className="sp" />
          <button type="button" className="ibtn" aria-label="닫기" onClick={() => onClose()}>
            <XIcon className="ico sm" />
          </button>
        </div>
        <div className="form-body">
          {field('Name', name, setName, { placeholder: 'dev', ref: nameRef })}
          {field('Command', cmd, setCmd, { placeholder: 'npm run dev', mono: true, note: IS_MAC ? '로그인 셸로 돌려요' : 'cmd /c로 돌려요' })}
          {field('Folder', cwd, setCwd, { placeholder: '(project folder)', mono: true, note: `비우면 ${projectPath}. 상대 경로는 그 아래` })}
          {field('Port', port, setPort, { placeholder: '5173', mono: true, note: '열리면 RUNNING으로 봐요. 비우면 띄우자마자 RUNNING' })}
          {field('Error pattern', pattern, setPattern, { placeholder: 'ERROR|Exception', mono: true, note: '출력 줄에 나오면 빨강으로 알려요. 대문자가 있으면 대소문자를 가려요 (늘 무시하려면 앞에 (?i))' })}
          <label className="form-row">
            <span className="form-label">Environment</span>
            <textarea className="field mono area" value={env} placeholder={'PORT=5173\nNODE_ENV=development'} onChange={(e) => setEnv(e.target.value)} rows={3} />
          </label>
          <div className="form-row">
            <span className="form-label">Start with app</span>
            <button type="button" role="switch" aria-checked={autostart} aria-label="앱을 켤 때 띄우기" className={`switch ${autostart ? 'on' : ''}`} onClick={() => setAutostart(!autostart)} />
          </div>
          <div className="form-row">
            <span className="form-label">When it exits</span>
            <div className="seg" role="radiogroup">
              <button type="button" role="radio" aria-checked={restart === 'on-crash'} className={restart === 'on-crash' ? 'on' : ''} onClick={() => setRestart('on-crash')}>
                Restart (3 times)
              </button>
              <button type="button" role="radio" aria-checked={restart === 'never'} className={restart === 'never' ? 'on' : ''} onClick={() => setRestart('never')}>
                Leave it
              </button>
            </div>
          </div>
          {others.length > 0 && (
            <div className="form-row">
              <span className="form-label">Start after</span>
              <div className="seg wrap" role="group" aria-label="먼저 켤 서비스">
                {others.map((s) => (
                  <button key={s.id} type="button" aria-pressed={after.includes(s.id)} className={after.includes(s.id) ? 'on' : ''} onClick={() => toggleAfter(s.id)}>
                    {s.name}
                  </button>
                ))}
              </div>
              <span className="form-note">고른 서비스가 RUNNING이 된 뒤에 켜요. 안 돌고 있으면 그것부터 켜요</span>
            </div>
          )}
          {error && <div className="set-error">{error}</div>}
        </div>
        <div className="foot" style={{ justifyContent: 'flex-end' }}>
          {initial && (
            <button type="button" className={`btn sm ${armed ? 'armed' : ''}`} onClick={remove} title={armed ? '한 번 더 누르면 지워요' : undefined}>
              {armed ? 'Delete?' : 'Delete'}
            </button>
          )}
          <span className="sp" />
          <button type="button" className="btn sm" onClick={() => onClose()}>
            Cancel
          </button>
          <button type="button" className="btn sm primary" onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
    </>
  )
}
