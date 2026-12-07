// 터미널 출력(색·커서 이동이 섞인 원문)을 사람·모델이 읽을 글로. 메인(MCP 통로)과 렌더러가 함께 쓴다

// CSI(ESC [ … 끝 글자) · OSC(ESC ] … BEL 또는 ESC \) · 그 밖의 두 글자 ESC 꼴
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|\x1b[()][0-9A-Za-z]/g

export function stripAnsi(s: string): string {
  return s.replace(ANSI, '')
}

/**
 * 원문 → 줄 목록. 색을 빼고, 한 줄 안의 \r(진행 막대처럼 덮어쓰기)은 마지막에 쓴 글만 남긴다.
 * 화면과 똑같지는 않지만(커서를 위로 옮겨 다시 그리는 프로그램) 로그·명령 출력에는 충분하다
 */
export function toLines(raw: string): string[] {
  return stripAnsi(raw)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const parts = line.split('\r').filter((p) => p.length > 0)
      // eslint-disable-next-line no-control-regex
      return (parts[parts.length - 1] ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    })
}

/** 끝 n줄 (끝의 빈 줄은 뺀다) */
export function tailLines(raw: string, n: number): string[] {
  const lines = toLines(raw)
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.slice(-n)
}

/** 줄 끝이 프롬프트 기호 (PS C:\x> · C:\x> · user@host:~$ · % · ❯ …). 셸 통합 없이 명령이 끝났는지 볼 때 (렌더러 명령 끝남 알림·MCP run_command) */
export const PROMPT_END = /[>$#%❯➜λ»]$/
