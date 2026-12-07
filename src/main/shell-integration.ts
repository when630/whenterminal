import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/**
 * 셸 통합 (OSC 133): 셸 탭이 프롬프트 앞뒤와 명령 시작·끝에 표시를 내게 한다.
 *   ESC ] 133 ; A BEL  프롬프트 시작      ESC ] 133 ; B BEL  프롬프트 끝(입력 시작)
 *   ESC ] 133 ; C BEL  명령 실행 시작     ESC ] 133 ; D ; <종료 코드> BEL  명령 끝
 * VS Code·Windows Terminal과 같은 표시다. 렌더러(terminals.ts)는 명령 끝남·종료 코드·명령 위치를, 메인(pty.ts)은 MCP run_command의 끝남·종료 코드를 이것으로 안다. whencode에서 가져왔다.
 *
 * 사용자의 원래 프로필·rc는 그대로 읽고, 그 뒤에 표시를 덧붙인다.
 *   - pwsh·Windows PowerShell: 프로필을 읽은 뒤 `-EncodedCommand`로 prompt 함수를 감싼다 (파일이 아니라 실행 정책에 막히지 않는다)
 *   - bash·Git Bash: `--init-file`로 우리 rc를 읽고, 거기서 사용자 rc(로그인이면 /etc/profile·~/.bash_profile …)를 먼저 읽는다
 *   - zsh: ZDOTDIR을 우리 폴더로 바꾸고, 그 안의 .zshenv·.zprofile·.zshrc·.zlogin이 사용자 것을 읽는다
 *   - cmd·WSL·그 밖: 하지 않는다 (렌더러는 지금처럼 추측한다)
 * 스크립트 파일은 userData/shell-integration에 둔다 (내용이 바뀌었을 때만 다시 쓴다)
 */

export interface LaunchSpec {
  /** ShellOption.id */
  id: string
  file: string
  args: string[]
  env: Record<string, string>
}

export type IntegrationKind = 'pwsh' | 'bash' | 'zsh' | null

/** 어떤 셸인지 (통합할 수 없는 셸은 null). WSL은 경로가 달라 하지 않는다 */
export function integrationKind(id: string, file: string): IntegrationKind {
  if (id.startsWith('wsl:')) return null
  const name = basename(file.replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '')
  if (name === 'pwsh' || name === 'powershell') return 'pwsh'
  if (name === 'bash') return 'bash'
  if (name === 'zsh') return 'zsh'
  return null
}

// ── 스크립트 ────────────────────────────────────────────

/**
 * PowerShell: prompt를 감싸 D(종료 코드)·A·B를 내고, PSReadLine의 PSConsoleHostReadLine을 감싸 C를 낸다.
 * PSReadLine이 없으면 C가 없다 (렌더러가 Enter를 시작으로 본다). 명령이 실제로 돌았는지는 기록(Get-History) 번호로 안다
 */
export const PWSH_SCRIPT = `
if (-not $global:__WtSi) {
  $global:__WtSi = @{ Orig = $function:prompt; Hist = -1; Ran = $false; Wrapped = $false; First = $true }
  function global:prompt {
    $ok = $global:?
    $code = $global:LASTEXITCODE
    $s = $global:__WtSi
    $e = [char]27; $b = [char]7
    try {
      $h = Get-History -Count 1
      if ($s.First) {
        # 첫 프롬프트: 시작 명령(-EncodedCommand)이 기록에 남아 있다. 끝남이 아니다
        $s.First = $false
        if ($h) { $s.Hist = $h.Id }
      } elseif ($h -and $h.Id -ne $s.Hist) {
        $s.Hist = $h.Id
        $ec = if ($ok) { 0 } elseif ($code -is [int] -and $code -ne 0) { $code } else { 1 }
        [Console]::Write("$e]133;D;$ec$b")
      } elseif ($s.Ran) { [Console]::Write("$e]133;D$b") }
      $s.Ran = $false
      if (-not $s.Wrapped -and (Test-Path Function:\\PSConsoleHostReadLine)) {
        $s.Wrapped = $true
        $s.ReadLine = $function:PSConsoleHostReadLine
        function global:PSConsoleHostReadLine {
          $line = & $global:__WtSi.ReadLine
          $global:__WtSi.Ran = $true
          [Console]::Write("$([char]27)]133;C$([char]7)")
          $line
        }
      }
      [Console]::Write("$e]133;A$b")
    } catch {}
    $p = if ($s.Orig) { & $s.Orig } else { "PS $($executionContext.SessionState.Path.CurrentLocation)> " }
    $global:LASTEXITCODE = $code
    "$(-join $p)$e]133;B$b"
  }
}
`

/**
 * bash: 사용자 rc를 읽은 뒤 PROMPT_COMMAND 맨 앞(종료 코드를 잡는다)·맨 뒤(PS1을 감싼다, 프롬프트를 매번 새로 만드는 도구가 있어서)에 붙인다.
 * C는 PS0 (bash 4.4+). 그보다 오래된 bash(macOS 기본 3.2)는 C가 없다
 */
export const BASH_SCRIPT = `# WHENTERMINAL shell integration (OSC 133). 사용자 rc를 먼저 읽는다
if [ -n "$WHENTERMINAL_SI_LOGIN" ]; then
  unset WHENTERMINAL_SI_LOGIN
  [ -r /etc/profile ] && . /etc/profile
  if [ -r ~/.bash_profile ]; then . ~/.bash_profile
  elif [ -r ~/.bash_login ]; then . ~/.bash_login
  elif [ -r ~/.profile ]; then . ~/.profile
  fi
else
  [ -r ~/.bashrc ] && . ~/.bashrc
fi
if [ -z "$__wt_si" ]; then
  __wt_si=1
  __wt_first=1
  __wt_precmd() {
    __wt_ec=$?
    if [ -z "$__wt_first" ]; then printf '\\033]133;D;%s\\007' "$__wt_ec"; fi
    __wt_first=
    return $__wt_ec
  }
  __wt_ps1() {
    case "$PS1" in
      *'133;B'*) ;;
      *) PS1='\\[\\033]133;A\\007\\]'"$PS1"'\\[\\033]133;B\\007\\]' ;;
    esac
    return $__wt_ec
  }
  if [ -n "$PROMPT_COMMAND" ]; then PROMPT_COMMAND="__wt_precmd;$PROMPT_COMMAND;__wt_ps1"
  else PROMPT_COMMAND="__wt_precmd;__wt_ps1"
  fi
  if [ "\${BASH_VERSINFO[0]}" -gt 4 ] || { [ "\${BASH_VERSINFO[0]}" -eq 4 ] && [ "\${BASH_VERSINFO[1]}" -ge 4 ]; }; then
    PS0="$PS0"'\\033]133;C\\007'
  fi
fi
`

/** zsh: ZDOTDIR의 파일마다 사용자 것을 먼저 읽는다 (사용자 파일이 ZDOTDIR을 바꾸면 따라간다) */
const zshSource = (file: string): string => `# WHENTERMINAL shell integration (OSC 133)
if [[ -f "\${WHENTERMINAL_USER_ZDOTDIR:-$HOME}/${file}" ]]; then
  __wt_zdotdir=$ZDOTDIR
  ZDOTDIR=\${WHENTERMINAL_USER_ZDOTDIR:-$HOME}
  . "$ZDOTDIR/${file}"
  WHENTERMINAL_USER_ZDOTDIR=$ZDOTDIR
  ZDOTDIR=$__wt_zdotdir
fi
`

export const ZSH_FILES: Record<string, string> = {
  '.zshenv': zshSource('.zshenv'),
  '.zprofile': zshSource('.zprofile'),
  '.zshrc': `${zshSource('.zshrc')}
if [[ -z "$__wt_si" ]]; then
  __wt_si=1
  __wt_ran=
  __wt_precmd() {
    local ec=$?
    [[ -n "$__wt_ran" ]] && print -n "\\e]133;D;$ec\\a"
    __wt_ran=
    return $ec
  }
  __wt_preexec() {
    __wt_ran=1
    print -n "\\e]133;C\\a"
  }
  __wt_ps1() {
    [[ "$PS1" == *'133;B'* ]] || PS1=$'%{\\e]133;A\\a%}'"$PS1"$'%{\\e]133;B\\a%}'
  }
  precmd_functions=(__wt_precmd $precmd_functions __wt_ps1)
  preexec_functions+=(__wt_preexec)
fi
# 로그인 셸이 아니면 .zlogin이 없으니 여기서 ZDOTDIR을 돌린다
if [[ ! -o login ]]; then
  ZDOTDIR=\${WHENTERMINAL_USER_ZDOTDIR:-$HOME}
  unset WHENTERMINAL_USER_ZDOTDIR
fi
`,
  // .zlogin은 .zshrc 뒤에 읽힌다. 끝나면 ZDOTDIR을 사용자 것으로 돌린다 (안에서 띄우는 zsh가 우리 파일을 읽지 않게)
  '.zlogin': `${zshSource('.zlogin')}
ZDOTDIR=\${WHENTERMINAL_USER_ZDOTDIR:-$HOME}
unset WHENTERMINAL_USER_ZDOTDIR
`,
}

// ── 붙이기 ──────────────────────────────────────────────

/** 내용이 다를 때만 쓴다 */
function put(path: string, text: string): void {
  try {
    if (readFileSync(path, 'utf8') === text) return
  } catch {
    // 없다
  }
  writeFileSync(path, text)
}

/** PowerShell -EncodedCommand (UTF-16LE base64) */
export const encodePwsh = (script: string): string => Buffer.from(script, 'utf16le').toString('base64')

/**
 * 셸을 띄우는 방법에 셸 통합을 붙인다. 할 수 없는 셸이거나 꺼 두었거나 스크립트를 쓰지 못하면 그대로.
 * dir: 스크립트를 둘 폴더 (userData/shell-integration)
 */
export function withShellIntegration(spec: LaunchSpec, enabled: boolean, dir: string): LaunchSpec {
  const kind = enabled ? integrationKind(spec.id, spec.file) : null
  if (!kind) return spec
  try {
    if (kind === 'pwsh') {
      // 프로필은 그대로 읽힌다 (-NoProfile이 아니다). -NoExit: 스크립트를 돌린 뒤 대화형으로 남는다
      return { ...spec, args: [...spec.args.filter((a) => !/^-(NoExit|Command|EncodedCommand)$/i.test(a)), '-NoExit', '-EncodedCommand', encodePwsh(PWSH_SCRIPT)] }
    }
    mkdirSync(dir, { recursive: true })
    if (kind === 'bash') {
      const rc = join(dir, 'bashrc.sh')
      put(rc, BASH_SCRIPT)
      // --login이면 --init-file이 무시되므로 로그인 셸 읽기를 우리 rc가 대신한다
      const login = spec.args.some((a) => a === '--login' || a === '-l')
      const rest = spec.args.filter((a) => a !== '--login' && a !== '-l' && a !== '-i')
      const env = { ...spec.env }
      if (login) env.WHENTERMINAL_SI_LOGIN = '1'
      // Git Bash도 C:/… 꼴 경로를 읽는다
      return { ...spec, args: [...rest, '--init-file', rc.replace(/\\/g, '/'), '-i'], env }
    }
    const zdot = join(dir, 'zsh')
    mkdirSync(zdot, { recursive: true })
    for (const [name, text] of Object.entries(ZSH_FILES)) put(join(zdot, name), text)
    const env: Record<string, string> = { ...spec.env, ZDOTDIR: zdot }
    const user = spec.env.ZDOTDIR || spec.env.HOME
    if (user) env.WHENTERMINAL_USER_ZDOTDIR = user
    return { ...spec, env }
  } catch {
    return spec
  }
}
