import { stripAnsi } from './text'

// 서비스 로그 줄의 수준: 오류·경고 줄에 색을 붙이고(렌더러 decoration) 수준으로 거른다.
// 오류는 서비스의 오류 패턴(errorPattern)을, 없으면 기본 패턴을 쓴다. 경고는 기본 패턴 하나 (대소문자 무시).
// 오류 패턴은 smart case: 대문자가 있으면 대소문자를 가린다('ERROR'는 로그 수준 표시만, 'this error' 같은 글은 안 걸린다).
// 앞에 (?i)를 붙이면 늘 무시한다. 줄에 INFO·DEBUG·TRACE·WARN 표시가 오류 표시보다 앞에 있으면 그 수준을 따른다
// 메인(alert·알림)과 렌더러(로그 색·거르기)가 같은 판정을 쓴다

export type LogLevel = 'error' | 'warn'
/** 로그 보기: 전부 · 경고 이상 · 오류만 */
export type LogFilter = 'all' | 'warn' | 'error'

export const LOG_FILTERS: { id: LogFilter; label: string }[] = [
  { id: 'all', label: 'ALL' },
  { id: 'warn', label: 'WARN+' },
  { id: 'error', label: 'ERROR' },
]

// 복수형(errors·warnings)은 넣지 않는다: 'Found 0 errors'·'0 warnings' 같은 요약 줄이 걸린다
export const DEFAULT_ERROR_PATTERN = '\\b(error|fatal|exception|traceback|panic)\\b|ERR!'
export const WARN_PATTERN = '\\b(warn|warning|deprecated)\\b'

/**
 * 앱이 서비스 로그에 적는 안내 줄 (services.ts note: '── 명령  (폴더)' · '── exited with code 1'). 명령 경로에 든 낱말(svc-warn.cjs)이
 * 걸리지 않게 수준을 매기지 않고, 거를 때는 늘 남긴다
 */
export const isNote = (line: string): boolean => line.startsWith('── ')

/**
 * 서비스 오류 패턴 → 정규식. 정규식이 아니면 null.
 * smart case(ripgrep과 같음): 글자로 쓴 대문자가 있으면 대소문자를 가리고, 없으면 무시한다 (\S·\W 같은 이스케이프는 세지 않는다).
 * 앞의 (?i)는 '늘 무시' (자바스크립트 정규식에는 없는 문법이라 떼고 플래그로)
 */
export function compileErrorPattern(pattern: string): RegExp | null {
  let src = pattern.trim()
  let flags = ''
  if (src.startsWith('(?i)')) {
    src = src.slice(4)
    flags = 'i'
  } else if (!/[A-Z]/.test(src.replace(/\\./g, ''))) flags = 'i'
  if (!src) return null
  try {
    return new RegExp(src, flags)
  } catch {
    return null
  }
}

/** 오류보다 낮은 수준 표시 (로그 라이브러리가 대문자로 찍는 것만) */
const QUIET = /\b(INFO|DEBUG|TRACE)\b/

/** 줄 수준 판정기. 오류 패턴이 정규식이 아니면 기본 패턴으로 */
export function levelMatcher(errorPattern?: string): (line: string) => LogLevel | null {
  const err = (errorPattern && compileErrorPattern(errorPattern)) || new RegExp(DEFAULT_ERROR_PATTERN, 'i')
  const warn = new RegExp(WARN_PATTERN, 'i')
  return (line) => {
    if (!line.trim() || isNote(line)) return null
    const e = err.exec(line)
    const w = warn.exec(line)
    if (!e) return w ? 'warn' : null
    // 수준 표시가 오류 표시보다 앞이면 그 수준: Spring 'WARN 123 --- … connection error' · '(node) Warning: … Error' ·
    // 'INFO … Error parsing HTTP request header'
    const q = QUIET.exec(line)
    if (q && q.index < e.index && (!w || q.index < w.index)) return null
    return w && w.index < e.index ? 'warn' : 'error'
  }
}

/** 거르기에 남는 수준인지 */
export function passes(level: LogLevel | null, filter: LogFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'warn') return level !== null
  return level === 'error'
}

/** 색이 섞인 원문 한 줄 → 판정용 글자 (색을 빼고, \r 덮어쓰기는 마지막 글만) */
export function plainLine(raw: string): string {
  const parts = stripAnsi(raw).split('\r').filter((p) => p.length > 0)
  return parts[parts.length - 1] ?? ''
}
