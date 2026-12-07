import { randomBytes } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// 로컬 통로: MCP 서버(mcp/server.ts, 별도 프로세스)가 켜져 있는 앱에 묻는 길. 127.0.0.1의 빈 포트에 띄우고
// 포트·토큰을 userData/bridge.json에 적는다 (MCP 서버가 읽는다. 개발본·설치판은 데이터 폴더가 달라 서로 섞이지 않는다).
// 막는 것: 토큰이 없거나 틀린 요청, Host가 127.0.0.1:포트가 아닌 요청(DNS 리바인딩), Origin이 붙은 요청(웹 페이지)
// M2는 읽기만. 쓰기(run_command 등)는 M3에서 설정 스위치와 함께

export type Query = Record<string, string | undefined>
export type Route = (q: Query) => unknown

export class Bridge {
  private server: Server | null = null
  private readonly token = randomBytes(24).toString('hex')
  port: number | null = null

  constructor(
    private readonly file: string,
    private readonly routes: Record<string, Route>,
  ) {}

  start(): Promise<void> {
    return new Promise((resolve) => {
      const server = createServer((req, res) => this.handle(req, res))
      server.on('error', (err) => {
        console.warn('[bridge]', err)
        resolve()
      })
      server.listen(0, '127.0.0.1', () => {
        this.port = (server.address() as AddressInfo).port
        this.server = server
        try {
          writeFileSync(this.file, JSON.stringify({ port: this.port, token: this.token, pid: process.pid }))
        } catch (err) {
          console.warn('[bridge] bridge.json', err)
        }
        resolve()
      })
    })
  }

  stop(): void {
    this.server?.close()
    this.server = null
    try {
      rmSync(this.file, { force: true })
    } catch {
      // 없어도 된다
    }
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.origin) return send(403, { error: 'origin not allowed' })
    if (req.headers.host !== `127.0.0.1:${this.port}`) return send(403, { error: 'bad host' })
    if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { error: 'bad token' })
    if (req.method !== 'GET') return send(405, { error: 'method not allowed' })
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`)
    const route = this.routes[url.pathname]
    if (!route) return send(404, { error: 'not found' })
    try {
      send(200, route(Object.fromEntries(url.searchParams)))
    } catch (err) {
      send(400, { error: err instanceof Error ? err.message : String(err) })
    }
  }
}
