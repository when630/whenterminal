// node-pty의 macOS 미리 빌드한 spawn-helper가 실행 권한 없이 풀려 셸이 `posix_spawnp failed`로 뜨지 않는다.
// 설치 뒤 권한을 붙인다 (패키징도 이 권한을 그대로 담는다). whencode와 같음
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const dir = join('node_modules', 'node-pty', 'prebuilds')
if (process.platform !== 'win32' && existsSync(dir)) {
  for (const d of readdirSync(dir)) {
    const helper = join(dir, d, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}
