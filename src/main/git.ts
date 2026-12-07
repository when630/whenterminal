import { execFile } from 'node:child_process'
import type { BranchInfo } from '@shared/types'

const git = (cwd: string, ...args: string[]): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 10_000, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out.trim()))),
  )

/** 지금 브랜치(분리된 HEAD면 짧은 커밋)와 커밋 안 한 변경이 있는지. git 저장소가 아니면 null */
export async function branchOf(path: string): Promise<BranchInfo | null> {
  let branch: string
  try {
    branch = await git(path, 'symbolic-ref', '--short', '-q', 'HEAD')
  } catch {
    try {
      branch = await git(path, 'rev-parse', '--short', 'HEAD')
    } catch {
      return null
    }
  }
  let dirty = false
  try {
    dirty = (await git(path, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=no')).length > 0
  } catch {
    // 상태는 몰라도 된다
  }
  return { branch, dirty }
}
