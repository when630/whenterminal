import type { ServiceState, ServiceStatus } from '@shared/types'

// 서비스 상태 표시 규칙 (탭·사이드바·아래 줄·목록이 같이 쓴다)

export const STATUS_LABEL: Record<ServiceStatus, string> = {
  stopped: 'STOPPED',
  starting: 'STARTING',
  running: 'RUNNING',
  restarting: 'RESTARTING',
  crashed: 'CRASHED',
}

/** 칩 꼴: 빨강은 사람이 봐야 할 것(CRASHED·오류 패턴)에만 */
export function chipClass(s: ServiceState | undefined): string {
  if (!s) return ''
  if (s.status === 'crashed' || s.alert) return 'bad'
  if (s.status === 'running') return 'ok'
  if (s.status === 'restarting') return 'warn'
  return ''
}

export function dotClass(s: ServiceState | undefined): string {
  if (!s || s.status === 'stopped') return 'off'
  const c = chipClass(s)
  // 뜨는 중·다시 띄우는 중은 맥동
  return c && c !== 'warn' ? c : 'warn busy'
}

/** 여러 서비스를 한 점으로: 하나라도 사람이 봐야 하면 빨강, 다 꺼져 있으면 빈 점 */
export function worstDot(states: (ServiceState | undefined)[]): string {
  if (states.some((s) => s && (s.status === 'crashed' || s.alert))) return 'bad'
  if (states.some((s) => s && (s.status === 'restarting' || s.status === 'starting'))) return 'warn'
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
