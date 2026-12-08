import { app } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readJson } from './output'
import { ACCENTS, ACTIONS, DEFAULT_SETTINGS, DROPDOWN_HEIGHT, DROPDOWN_WIDTH, THEMES, type Keymap, type Settings } from '@shared/keymap'
import type { TerminalShell } from '@shared/types'

// userData/settings.json. 예전 에이전트 앱(0.59 이하)과 파일 이름이 같으므로 version이 없으면 예전 형식으로 보고
// 새 앱에서도 뜻이 같은 값(셸·로그인 자동 실행·작업 표시줄 숨김)만 옮기고 나머지는 버린다

const SHELLS: TerminalShell[] = ['auto', 'pwsh', 'powershell', 'gitbash', 'cmd', 'wsl', 'zsh', 'bash', 'fish']
const ACTION_IDS = new Set(ACTIONS.map((a) => a.id))

const clamp = (n: unknown, { min, max }: { min: number; max: number }, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback

export function sanitize(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  const bool = (k: keyof Settings): boolean => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (d[k] as boolean))
  const shell = SHELLS.includes(r.terminalShell as TerminalShell) ? (r.terminalShell as TerminalShell) : d.terminalShell
  if (r.version !== 1) {
    // 예전 에이전트 앱의 설정
    return { ...d, terminalShell: shell, openAtLogin: bool('openAtLogin'), hideTaskbar: bool('hideTaskbar') }
  }
  const keymap: Partial<Keymap> = {}
  if (r.keymap && typeof r.keymap === 'object') {
    for (const [k, v] of Object.entries(r.keymap as Record<string, unknown>)) {
      if (ACTION_IDS.has(k as keyof Keymap) && typeof v === 'string') keymap[k as keyof Keymap] = v
    }
  }
  return {
    version: 1,
    theme: THEMES.some((t) => t.id === r.theme) ? (r.theme as Settings['theme']) : d.theme,
    accent: ACCENTS.some((a) => a.id === r.accent) ? (r.accent as Settings['accent']) : d.accent,
    shellIntegration: bool('shellIntegration'),
    terminalShell: shell,
    startMode: r.startMode === 'window' ? 'window' : 'dropdown',
    dropdownWidth: clamp(r.dropdownWidth, DROPDOWN_WIDTH, d.dropdownWidth),
    dropdownHeight: clamp(r.dropdownHeight, DROPDOWN_HEIGHT, d.dropdownHeight),
    sidebar: bool('sidebar'),
    openAtLogin: bool('openAtLogin'),
    hideTaskbar: bool('hideTaskbar'),
    notifyDone: bool('notifyDone'),
    notifyServices: bool('notifyServices'),
    serviceAlertWarnings: bool('serviceAlertWarnings'),
    mcpWrite: bool('mcpWrite'),
    mcpSshWrite: bool('mcpSshWrite'),
    keymap,
  }
}

export class SettingsStore {
  private readonly file = join(app.getPath('userData'), 'settings.json')
  private value: Settings

  constructor() {
    const raw = readJson(this.file)
    this.value = sanitize(raw)
  }

  get(): Settings {
    return this.value
  }

  set(patch: Partial<Settings>): Settings {
    this.value = sanitize({ ...this.value, ...patch, version: 1 })
    writeFileSync(this.file, JSON.stringify(this.value, null, 2))
    return this.value
  }
}
