import { randomBytes } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// 로컬 통로: MCP 서버(mcp/server.ts, 별도 프로세스)가 켜져 있는 앱에 묻는 길. 127.0.0.1의 빈 포트에 띄우고
// 포트·토큰을 userData/bridge.json에 적는다 (MCP 서버가 읽는다. 개발본·설치판은 데이터 폴더가 달라 서로 섞이지 않는다).
// 막는 것: 토큰이 없거나 틀린 요청, Host가 127.0.0.1:포트가 아닌 요청(DNS 리바인딩), Origin이 붙은 요청(웹 페이지).
// 읽기는 GET, 쓰기는 POST(JSON 본문). 쓰기를 허용할지는 길 쪽(agent-tools.ts)이 설정을 보고 정한다

export type Query = Record<string, string | undefined>
export interface Ctx {
  /** MCP 클라이언트 이름 (X-WT-Client, MCP 서버가 initialize에서 받은 것) */
  client: string
}
export type Route = (q: Query, ctx: Ctx) => unknown
export type PostRoute = (body: Record<string, unknown>, ctx: Ctx) => unknown

const MAX_BODY = 1_000_000

export class Bridge {
  private server: Server | null = null
  private readonly token = randomBytes(24).toString('hex')
  port: number | null = null

  constructor(
    private readonly file: string,
    private readonly routes: Record<string, Route>,
    private readonly posts: Record<string, PostRoute> = {},
  ) {}

  start(): Promise<void> {
    return new Promise((resolve) => {
      const server = createServer((req, res) => void this.handle(req, res))
      // run_command는 오래 기다릴 수 있다 (MCP 서버의 요청 제한 시간이 먼저 끝난다)
      server.requestTimeout = 0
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

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown): void => {
      if (res.writableEnded) return
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.origin) return send(403, { error: 'origin not allowed' })
    if (req.headers.host !== `127.0.0.1:${this.port}`) return send(403, { error: 'bad host' })
    if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { error: 'bad token' })
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`)
    const client = String(req.headers['x-wt-client'] ?? 'mcp').slice(0, 60)
    try {
      if (req.method === 'GET') {
        const route = this.routes[url.pathname]
        if (!route) return send(404, { error: 'not found' })
        return send(200, await route(Object.fromEntries(url.searchParams), { client }))
      }
      if (req.method === 'POST') {
        const route = this.posts[url.pathname]
        if (!route) return send(404, { error: 'not found' })
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(415, { error: 'json only' })
        const body = await readBody(req)
        return send(200, await route(body, { client }))
      }
      send(405, { error: 'method not allowed' })
    } catch (err) {
      send(400, { error: err instanceof Error ? err.message : String(err) })
    }
  }
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {})
      } catch {
        reject(new Error('bad json'))
      }
    })
    req.on('error', reject)
  })
}
