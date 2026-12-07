import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 빌드한 앱이 있어야 한다 (npm run test:e2e가 먼저 빌드한다)
export default function globalSetup(): void {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  for (const f of ['out/main/index.js', 'out/mcp/server.cjs']) {
    if (!existsSync(join(root, f))) throw new Error(`${f}이 없어요. npm run build 뒤에 돌리세요`)
  }
}
