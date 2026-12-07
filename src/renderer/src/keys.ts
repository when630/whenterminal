import { ACTIONS, type ActionId, type Keymap } from '@shared/keymap'

// 키 판정. 글자 키는 물리 키(e.code)로 봐서 한글 입력 상태에서도 같은 키로 동작한다

export const IS_MAC = /Mac/i.test(navigator.platform)

const CODE_TOKEN: Record<string, string> = {
  BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'",
  Backquote: '`', Minus: '-', Equal: '=', Backslash: '\\', Space: 'Space', Tab: 'Tab', Enter: 'Enter',
  Escape: 'Esc', Backspace: 'Backspace', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End',
}

/** e.code가 비어 오는 입력(합성 키 입력 등)은 keyCode로 대신 계산한다 */
function physicalCode(e: KeyboardEvent): string {
  if (e.code) return e.code
  const k = e.keyCode
  if (k >= 65 && k <= 90) return `Key${String.fromCharCode(k)}`
  if (k >= 48 && k <= 57) return `Digit${k - 48}`
  return ''
}

/** 눌린 물리 키를 키맵 표기로 ('KeyL' → 'L', 'Comma' → ','). 수정 키만 눌렸으면 '' */
export function keyToken(e: KeyboardEvent): string {
  const code = physicalCode(e)
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit\d$/.test(code)) return code.slice(5)
  if (/^F\d{1,2}$/.test(code)) return code
  return CODE_TOKEN[code] ?? ''
}

/** 이벤트를 키맵 표기로 ('Ctrl+Shift+L'). 수정 키만 눌렸으면 null */
export function eventToBinding(e: KeyboardEvent): string | null {
  const key = keyToken(e)
  if (!key) return null
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+')
}

/** 이 키가 고른 동작 (전역 호출 키는 메인이 받으므로 뺀다). 없으면 null */
export function actionFor(e: KeyboardEvent, keymap: Keymap): ActionId | null {
  const b = eventToBinding(e)
  if (!b) return null
  return ACTIONS.find((a) => a.scope === 'app' && keymap[a.id] === b)?.id ?? null
}

/** 화면 표기: Windows는 'Ctrl+Shift+T', macOS는 기호 */
export function formatBinding(binding: string): string {
  if (!binding) return ''
  if (!IS_MAC) return binding
  const MAC: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘', Enter: '↩', Tab: '⇥', Esc: '⎋', Space: 'Space' }
  return binding
    .split('+')
    .map((k) => MAC[k] ?? k)
    .join('')
}
