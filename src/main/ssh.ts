import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SshHost, SshHostDef } from '@shared/types'

// SSH 탭: 시스템 OpenSSH(ssh)를 pty로 띄운다. SSH를 직접 구현하지 않고, 비밀번호는 저장하지 않는다(키·ssh-agent).
// 호스트는 ~/.ssh/config의 Host 별칭(그대로 `ssh 별칭`)과 앱에서 더한 것(인자로 바꿔 띄운다) 두 곳에서 온다

/** ~/.ssh/config의 Host 줄들. 와일드카드(*·?·!)는 뺀다. Include는 따라가지 않는다 */
export function configHosts(): SshHost[] {
  const file = join(homedir(), '.ssh', 'config')
  if (!existsSync(file)) return []
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const hosts: SshHost[] = []
  let current: SshHost[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(\S+)\s*=?\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim().replace(/^"(.*)"$/, '$1')
    if (key === 'host') {
      current = value
        .split(/\s+/)
        .filter((a) => a && !/[*?!]/.test(a))
        .map((alias) => ({ alias, source: 'config' as const }))
      hosts.push(...current)
    } else if (key === 'match') {
      current = []
    } else {
      for (const h of current) {
        if (key === 'hostname') h.hostname ??= value
        else if (key === 'user') h.user ??= value
        else if (key === 'port' && /^\d+$/.test(value)) h.port ??= Number(value)
        else if (key === 'identityfile') h.identityFile ??= value
        else if (key === 'proxyjump') h.jump ??= value
      }
    }
  }
  return hosts
}

/** 화면·MCP가 보는 호스트 목록: config 다음 앱에서 더한 것. 같은 별칭이면 앱 쪽이 이긴다 */
export function listHosts(appHosts: SshHostDef[], tags: Record<string, string>): SshHost[] {
  const app = new Set(appHosts.map((h) => h.alias))
  return [...configHosts().filter((h) => !app.has(h.alias)), ...appHosts.map((h) => ({ ...h, source: 'app' as const }))].map((h) => (tags[h.alias] ? { ...h, tag: tags[h.alias] } : h))
}

/** ssh 인자. config 호스트는 별칭만 (설정은 ssh가 읽는다), 앱 호스트는 인자로 */
export function sshArgs(host: SshHost): string[] {
  const keepAlive = ['-o', 'ServerAliveInterval=30']
  if (host.source === 'config') return [...keepAlive, host.alias]
  return [
    ...keepAlive,
    ...(host.port ? ['-p', String(host.port)] : []),
    ...(host.identityFile ? ['-i', host.identityFile] : []),
    ...(host.jump ? ['-J', host.jump] : []),
    host.user ? `${host.user}@${host.hostname}` : host.hostname ?? host.alias,
  ]
}

let sshPath: string | null | undefined

/** ssh 실행 파일. Windows는 OpenSSH 클라이언트(System32\OpenSSH)가 기본으로 깔려 있다 */
export function sshExecutable(): string | null {
  if (sshPath !== undefined) return sshPath
  if (process.platform === 'win32') {
    const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
    if (existsSync(system)) return (sshPath = system)
    try {
      return (sshPath = execFileSync('where', ['ssh.exe'], { encoding: 'utf8', timeout: 3000, windowsHide: true }).split(/\r?\n/)[0].trim() || null)
    } catch {
      return (sshPath = null)
    }
  }
  for (const p of ['/usr/bin/ssh', '/usr/local/bin/ssh', '/opt/homebrew/bin/ssh']) if (existsSync(p)) return (sshPath = p)
  return (sshPath = 'ssh')
}

/** 화면에 보일 한 줄: user@host:port · via jump */
export function hostLine(h: SshHost): string {
  const target = `${h.user ? `${h.user}@` : ''}${h.hostname ?? h.alias}${h.port ? `:${h.port}` : ''}`
  return h.jump ? `${target} · via ${h.jump}` : target
}
