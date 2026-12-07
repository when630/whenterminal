/**
 * 명령 끝남 판정 (순수). 셸 통합(OSC 133, 메인 shell-integration.ts)의 표시와, 표시가 없는 셸의 추측을 섞는다.
 *   - 표시가 한 번이라도 온 셸(integrated)은 추측을 끄고 표시만 믿는다: C = 시작, D;코드 = 끝
 *   - 표시가 없는 셸(cmd·WSL·통합 실패)은 지금처럼: Enter로 시작 → 출력이 잠잠하고 커서 줄이 프롬프트면 끝
 * C를 못 내는 셸(PSReadLine 없는 PowerShell, bash 4.4 전)은 Enter를 시작으로 보고 D로 끝낸다
 */

export interface Mark {
  kind: 'A' | 'B' | 'C' | 'D'
  /** D의 종료 코드 (없으면 모른다) */
  code?: number
}

/** `133;…`의 뒤쪽 (`D;1`, `A`, `C;…`). 모르는 표시는 null */
export function parseMark(data: string): Mark | null {
  const [kind, arg] = data.split(';')
  if (kind !== 'A' && kind !== 'B' && kind !== 'C' && kind !== 'D') return null
  if (kind !== 'D') return { kind }
  const code = arg !== undefined && /^-?\d+$/.test(arg.trim()) ? Number(arg.trim()) : undefined
  return code === undefined ? { kind } : { kind, code }
}

export interface CmdState {
  /** 이 셸에서 표시를 받은 적이 있다 (그 뒤로 추측하지 않는다) */
  integrated: boolean
  /** 돌고 있는 것으로 보는 명령. running: C를 받았다 (그 사이의 Enter는 명령이 아니라 프로그램에 준 입력) */
  cmd?: { text: string; at: number; running?: boolean }
}

export interface Done {
  text: string
  ms: number
  /** 종료 코드 (셸 통합으로만 안다) */
  code?: number
}

export const initialCmdState = (): CmdState => ({ integrated: false })

/** 프롬프트에서 Enter. text: 프롬프트 뒤 명령 글자 (빈 글이면 명령이 아니다) */
export function enterPressed(s: CmdState, text: string, now: number): CmdState {
  if (s.integrated && s.cmd?.running) return s
  return { ...s, cmd: text ? { text, at: now } : undefined }
}

/** 표시 하나를 반영한다. replay: 화면을 다시 그리는 중의 지난 출력 (셸 통합 여부만 배운다) */
export function applyMark(s: CmdState, m: Mark, now: number, replay = false): { state: CmdState; done?: Done } {
  if (replay) return { state: s.integrated ? s : { ...s, integrated: true } }
  if (m.kind === 'C') return { state: { integrated: true, cmd: { text: s.cmd?.text ?? '', at: now, running: true } } }
  if (m.kind === 'D') {
    const c = s.cmd
    const done = c ? { text: c.text, ms: Math.max(0, now - c.at), ...(m.code === undefined ? {} : { code: m.code }) } : undefined
    return { state: { integrated: true }, done }
  }
  return { state: s.integrated ? s : { ...s, integrated: true } }
}

/** 추측을 쓸지 (표시가 없는 셸에서 명령이 돌고 있을 때만) */
export const guessing = (s: CmdState): boolean => !s.integrated && !!s.cmd

/**
 * 추측: 출력이 quietMs 동안 잠잠해졌을 때. promptLike: 커서 줄이 프롬프트처럼 보인다.
 * 끝났으면 걸린 시간은 잠잠히 기다린 시간을 뺀다
 */
export function quietSettled(s: CmdState, promptLike: boolean, now: number, quietMs: number): { state: CmdState; done?: Done } {
  if (!guessing(s) || !promptLike) return { state: s }
  const c = s.cmd!
  return { state: { ...s, cmd: undefined }, done: { text: c.text, ms: Math.max(0, now - c.at - quietMs) } }
}

/** 종료 코드가 0이 아니다 (경고색. 모르면 실패로 보지 않는다) */
export const failed = (d: Done): boolean => d.code !== undefined && d.code !== 0
