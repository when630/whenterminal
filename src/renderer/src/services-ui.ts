import type { ServiceState, ServiceStatus } from '@shared/types'

// 서비스 상태 표시 규칙 (탭·사이드바·아래 줄·목록이 같이 쓴다)

export const STATUS_LABEL: Record<ServiceStatus, string> = {
  stopped: 'STOPPED',
  starting: 'STARTING',
  running: 'RUNNING',
  restarting: 'RESTARTING',
  crashed: 'CRASHED',
}

/** 사람이 봐야 할 것: CRASHED·PORT BUSY·오류 줄 (경고 줄 alert는 아니다) */
export const isBad = (s: ServiceState | undefined): boolean => !!s && (s.status === 'crashed' || !!s.portBusy || (!!s.alert && s.alert.level !== 'warn'))

/** alert 칩 글자 */
export const alertLabel = (s: ServiceState): string => (s.alert?.level === 'warn' ? 'WARN' : 'ERROR')

/** 칩 글자 (목록·아래 줄): PORT BUSY · WAITING(앞 서비스 기다림) · 돌면서 alert면 ERROR/WARN · 그 밖은 상태 */
export function statusLabel(s: ServiceState | undefined): string {
  if (!s) return STATUS_LABEL.stopped
  if (s.portBusy) return 'PORT BUSY'
  if (s.waiting?.length) return 'WAITING'
  if (s.alert && s.status === 'running') return alertLabel(s)
  return STATUS_LABEL[s.status]
}

/** 칩 꼴: 빨강은 사람이 봐야 할 것(CRASHED·오류 줄)에만, 경고 줄은 노랑 */
export function chipClass(s: ServiceState | undefined): string {
  if (!s) return ''
  if (isBad(s)) return 'bad'
  if (s.alert) return 'warn'
  if (s.status === 'running') return 'ok'
  if (s.status === 'restarting') return 'warn'
  return ''
}

export function dotClass(s: ServiceState | undefined): string {
  if (!s || s.status === 'stopped') return 'off'
  if (s.alert && !isBad(s)) return 'warn'
  const c = chipClass(s)
  // 뜨는 중·다시 띄우는 중은 맥동
  return c && c !== 'warn' ? c : 'warn busy'
}

/** 여러 서비스를 한 점으로: 하나라도 사람이 봐야 하면 빨강, 다 꺼져 있으면 빈 점 */
export function worstDot(states: (ServiceState | undefined)[]): string {
  if (states.some(isBad)) return 'bad'
  if (states.some((s) => s && (s.alert || s.status === 'restarting' || s.status === 'starting'))) return 'warn'
  if (states.some((s) => s?.status === 'running')) return 'ok'
  return 'off'
}

export function uptime(since: number | undefined, now: number): string {
  if (!since) return ''
  const m = Math.floor((now - since) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}
