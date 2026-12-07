// SSH 호스트 표시 색: 운영(PROD)은 신호색 빨강 — 사람이 조심해야 하는 곳이라서. 그 밖에 STAGING·DEV 같은 표시는 주황, 나머지는 회색

export function tagClass(tag: string | undefined): string {
  if (!tag) return ''
  const t = tag.toUpperCase()
  if (t.startsWith('PROD') || t === 'LIVE') return 'bad'
  if (t.startsWith('STAG') || t === 'QA' || t === 'TEST') return 'warn'
  return ''
}
