import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { tailLines } from '@shared/text'

/**
 * 셸·서비스 출력의 끝 부분. 렌더러를 새로 고치면 다시 그리고, MCP(read_tab·service_logs)가 읽는다.
 * total은 지금까지 나온 글자 수라 커서로 쓴다: since를 주면 그 뒤에 새로 나온 것만 읽는다
 */
export class OutputLog {
  text = ''
  total = 0

  constructor(private readonly limit: number) {}

  push(d: string): void {
    this.total += d.length
    this.text = (this.text + d).slice(-this.limit)
  }

  /** 글은 비우고 커서(total)는 그대로 (지난 cursor로 읽으면 truncated) */
  clear(): void {
    this.text = ''
  }

  /** 끝 n줄(색 뺌). since가 있으면 그 뒤의 출력에서. 너무 오래된 since면 남아 있는 것부터 (truncated) */
  read(lines: number, since?: number): { lines: string[]; cursor: number; truncated: boolean } {
    let raw = this.text
    let truncated = false
    if (since !== undefined) {
      const start = this.total - this.text.length
      if (since < start) truncated = true
      raw = this.text.slice(Math.max(0, since - start))
    }
    const all = tailLines(raw, Number.MAX_SAFE_INTEGER)
    if (all.length > lines) truncated = true
    return { lines: all.slice(-lines), cursor: this.total, truncated }
  }
}

/**
 * 프로세스 트리째 끝낸다. Windows는 node-pty kill이 자식 정리를 비동기로 미뤄 앱 종료 중이면 셸·conhost·자식이 남으므로
 * taskkill /T /F로 먼저 끝낸다
 */
export function killTree(pid: number): void {
  if (process.platform !== 'win32') return
  try {
    execFileSync('taskkill.exe', ['/T', '/F', '/PID', String(pid)], { timeout: 3000, windowsHide: true, stdio: 'ignore' })
  } catch {
    // 이미 끝났다
  }
}

/**
 * 앱 데이터 JSON 읽기. 깨져 있으면(손으로 고치다 실수 등) 옆에 `<이름>.broken-<시각>`으로 남기고 undefined.
 * 그냥 기본값으로 시작하면 다음 저장 때 깨진 파일을 덮어써 원래 내용(프로젝트 목록 등)을 잃는다
 */
export function readJson(file: string): unknown {
  if (!existsSync(file)) return undefined
  const text = readFileSync(file, 'utf8')
  try {
    return JSON.parse(text)
  } catch (err) {
    const keep = `${file}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`
    try {
      copyFileSync(file, keep)
      console.warn(`[data] ${file}을 읽지 못해 ${keep}로 남겼어요: ${err instanceof Error ? err.message : String(err)}`)
    } catch {
      // 남기지 못해도 시작은 한다
    }
    return undefined
  }
}
