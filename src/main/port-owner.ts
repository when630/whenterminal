import { execFile } from 'node:child_process'
import { killTree } from './output'

// 포트를 잡고 있는 프로세스 찾기·끝내기 (서비스 PORT BUSY). 다른 개발 서버가 남아 있어 서비스가 EADDRINUSE로 죽는 일이 잦다.
// Windows: netstat -ano를 읽는다. 상태 글자는 언어마다 달라(한국어는 '수신 대기') 상대 주소가 :0인 줄을 대기 중으로 본다.
// 이름은 tasklist. macOS·Linux: lsof

export interface PortOwner {
  pid: number
  name: string | null
}

const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 5000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) => resolve(String(stdout ?? '')))
  })

/** netstat -ano 한 줄 → 대기 중인 TCP면 { port, pid } */
export function parseNetstatLine(line: string): { port: number; pid: number } | null {
  const cols = line.trim().split(/\s+/)
  if (cols.length < 5 || cols[0].toUpperCase() !== 'TCP') return null
  const local = cols[1]
  const remote = cols[2]
  if (!/:0$/.test(remote)) return null
  const port = Number(local.slice(local.lastIndexOf(':') + 1))
  const pid = Number(cols[cols.length - 1])
  return Number.isInteger(port) && Number.isInteger(pid) && pid > 0 ? { port, pid } : null
}

export async function portOwner(port: number): Promise<PortOwner | null> {
  if (process.platform === 'win32') {
    const out = await run('netstat.exe', ['-ano', '-p', 'TCP']).then(async (v4) => v4 + (await run('netstat.exe', ['-ano', '-p', 'TCPv6'])))
    const hit = out
      .split(/\r?\n/)
      .map(parseNetstatLine)
      .find((x) => x?.port === port)
    if (!hit) return null
    // "node.exe","1234","Console","1","45,000 K"
    const row = await run('tasklist.exe', ['/FI', `PID eq ${hit.pid}`, '/FO', 'CSV', '/NH'])
    const name = /^"([^"]+)","(\d+)"/m.exec(row)
    return { pid: hit.pid, name: name && Number(name[2]) === hit.pid ? name[1] : null }
  }
  // p1234 \n cnode
  const out = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'])
  const pid = Number(/^p(\d+)/m.exec(out)?.[1])
  if (!Number.isInteger(pid) || pid <= 0) return null
  return { pid, name: /^c(.+)$/m.exec(out)?.[1] ?? null }
}

/** 그 프로세스를 끝낸다 (Windows는 트리째). 이 앱 자신은 끝내지 않는다 */
export function killPid(pid: number): void {
  if (pid === process.pid) return
  if (process.platform === 'win32') return killTree(pid)
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    // 이미 끝났다
  }
}
