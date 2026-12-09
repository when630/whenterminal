# WHENTERMINAL

개인용 상주 터미널 데스크톱 앱. 전역 키로 내려오는 키보드 중심 터미널에 프로젝트별 셸 탭·서비스 탭(늘 켜 두는 프로세스)·SSH 탭을 두고, MCP 서버로 외부 에이전트가 터미널을 읽고 쓰게 한다. 앱 안에 AI는 없다. 기획: `docs/기획서_v1.0.md`.

- 2026-12-07에 저장소를 비우고 다시 시작했다. 이전 앱(Claude 에이전트 앱, 기능은 whenchat으로 옮겨 감)의 코드는 main의 커밋 `5d48a33`(v0.59.1, 릴리즈·태그는 지움)에 있다. 가져올 파일 목록은 기획서 8장. 꺼낼 때는 `git show 5d48a33:<경로>`
- 지금 단계: M5 서비스 다듬기 — 순서(after)·PORT BUSY·MCP 기다리기·켤 때 로그 비우기. M4(셸 통합·강조색·e2e) 끝, 스트림덱 플러그인은 미정. M1 창·셸 탭·설정, M2 서비스·MCP 읽기, M3 SSH·MCP 쓰기·분할. 화면 시안: https://claude.ai/artifact/SjXXwYsn1mpsQyV5w9isME. 버전은 0.1.0부터

## 명령

- `npm run dev` — 개발 실행 (데이터 폴더 `%APPDATA%\whenterminal-dev`, 설치판과 섞이지 않음)
- `npm run typecheck` — main/preload(`tsconfig.node.json`) + renderer(`tsconfig.web.json`)
- `npm run build` — `out/`으로 빌드 (마지막에 `build:mcp`가 MCP 서버를 `out/mcp/server.cjs` 한 파일로 묶는다)
- `npm run icon` — `build/icon.svg` → 설치 파일·창·트레이 아이콘 (`scripts/render-icon.cjs`)
- `npm run dist:win` / `dist:mac` — 설치 파일 (`release/`)
- 임시 데이터로 띄우기: 환경 변수 `WT_USER_DATA=<폴더>` (테스트·데모용, `terminal.json`·`settings.json`을 미리 넣어 둔다)
- `npm run test:e2e:hidden` — e2e를 **숨은 데스크톱**에서 (창이 뜨지 않고 포커스를 뺏지 않는다, `scripts/e2e-hidden.ps1`). 인자는 playwright로: `-- -g "분할"`. 로그를 남기려면 `WT_E2E_LOG=<파일>`
- `npm run test:e2e` — 같은 것을 화면에서 (창이 뜬다). 빌드한 out/을 `tests/e2e/fixtures.ts` `launch`가 임시 데이터(`WT_USER_DATA`)로 띄우고 프로세스 트리째 끝낸다. MCP는 `mcp(dataDir)`가 Claude Code처럼 stdio로. 파일마다 앱 하나를 같이 쓰므로 `mode: serial`
  - 시험용 서비스 스크립트는 `.cjs` (저장소가 `"type": "module"`이라 `.js`는 ESM으로 읽혀 `require`가 없다). 시험 데이터 JSON은 파일 도구로 쓸 것 (셸 heredoc이 `\`를 바꿔 깨진 적이 있다)

## 구조

- `src/shared/types.ts` — 공용 타입·IPC 채널. 새 IPC는 여기 → `src/main/index.ts` → `src/shared/api.ts`(렌더러가 보는 모양) → `src/preload/index.ts` 순서로
- `src/shared/keymap.ts` — 동작(`ACTIONS`)·기본 키·설정 타입. 앱 키는 Ctrl+Shift / Ctrl+Alt / Ctrl+Tab만 (Ctrl+글자는 셸 것). 예외는 Ctrl+기호 `Ctrl+,`(설정)·`Ctrl+/`(단축키 도움말 `ShortcutsHelp.tsx`, 셸의 ^_는 앱이 가져간다)
- `src/main/index.ts` — 앱 시작·IPC·전역 호출 키·트레이·macOS 메뉴
- `src/main/window.ts` — 창 하나를 두 모양으로: 드롭다운(커서가 있는 화면 위쪽 가운데, 늘 위, 작업 표시줄에서 빼고, 높이는 렌더러 아래 손잡이) / 일반 창(자리는 `window.json`). Windows 드롭다운은 위는 각지고 아래만 둥글게: Windows 11은 네 모서리를 한꺼번에만 고를 수 있어 DWM 모서리·테두리를 끄고(koffi FFI `DwmSetWindowAttribute`, `win-native.ts` — `roundedCorners`는 만들 때만 정해진다) 창을 `setShape`로 자른다(`bottomRounded`, 크기가 바뀌면 `resize`에서 다시). 테두리는 앱이 그 모양을 따라(`.app.dropdown:not(.mac)`, 반지름 `DROPDOWN_RADIUS` = `--r-pop`). macOS는 OS 테두리·모서리 그대로(또 그리면 두 줄). 화면 위쪽을 잡은 늘 위 창(whendesk 상단 표시줄)이 있으면 드롭다운을 그 아래 층에 둬 막대 뒤에서 나오고 들어간다(`topBarAt`은 드롭다운이 그 자리를 덮기 전, `show()`의 `restore()` 전에 찾고 `placeBelow`는 `focus()` 뒤에). 창 위쪽을 화면 밖으로 올리는 방법은 위쪽 막대가 있으면 못 써서 버렸다. 숨기기는 포커스를 원래 창에 돌려주는 `hide()` 한 곳
- `src/main/store.ts` — `userData/terminal.json`: 프로젝트·탭 구성만 (셸 출력은 저장하지 않음). Home 프로젝트(`HOME_PROJECT_ID`)는 지울 수 없다
- `src/main/pty.ts` — 탭 하나 = node-pty 셸 하나(tabId). 셸 찾기(`availableShells`), 끝 20만 자 출력(`output.ts` `OutputLog`: 렌더러를 새로 고치면 다시 그림, MCP `read_tab`은 지금까지 나온 글자 수 `cursor`로 새로 나온 것만). Windows는 `killTree`(`taskkill /T /F`)로 끝낸다. 셸 통합(`shell-integration.ts`, whencode에서 가져옴)을 붙여 띄우고 출력에서 OSC 133 표시(A·B·C·D;종료 코드)를 위치와 함께 적는다(`marksSince`·`rawRange`, MCP `run_command`가 끝남·종료 코드·출력 범위에 쓴다). 사람 입력 시각(`sinceHuman`)은 터미널 자동 응답(커서 위치 등, `AUTO_REPLY`)을 세지 않는다
- `src/main/services.ts` — 서비스(늘 켜 두는 프로세스, 정의는 프로젝트의 `services`, 앱 데이터에만). **pty가 아니라 파이프로 띄운다**: ConPTY는 화면 크기가 바뀔 때마다 보이는 화면을 다시 보내 로그에 같은 줄이 쌓였다(MCP 로그가 실제와 달라짐). 색은 `FORCE_COLOR=1`, 버퍼링은 `PYTHONUNBUFFERED=1`, 입력은 stdin, 화면 xterm은 `convertEol`. Windows `cmd /d /s /c "…"`, 그 밖은 `$SHELL -l -c`(묶음째 끝내려고 detached). 포트가 열리면 RUNNING, on-crash면 1·5·15초로 세 번 다시 띄우고 CRASHED(60초 잘 돌면 횟수 0), 오류 패턴(대소문자 무시)에 처음 걸리면 alert + 알림. 화면 출력은 셸과 같은 `pty:data` 길에 id `svc:서비스 ID`(`serviceTermId`)로 순서: `after`(같은 프로젝트 서비스 id)가 RUNNING이 아니면 그것부터 켜고 `pending`·`waiting`(status starting, 칩 WAITING)으로 기다렸다가 모두 RUNNING이면 띄운다(포트 없는 서비스는 뜨자마자 RUNNING이라 바로 다음이 켜진다). 앞 서비스가 멈추거나 죽으면 그만두고, 서로 기다리면 그 순서는 건너뛴다. 띄우기는 늘 `launch`: 포트가 열려 있으면 0.4초 간격으로 네 번 더 보고(막 끈 자기 프로세스) 그래도면 잡은 프로세스(`port-owner.ts`, Windows netstat는 상태 글자가 언어마다 달라 상대 주소 `:0`으로 대기 중을 본다)를 찾아 `portBusy`(status stopped, PORT BUSY) + 알림, 사람이 Kill and start(두 번)로 `freePort`. 죽어서 다시 띄울 때도 `launch`. 사람·에이전트가 켜면(`start`) 로그를 비우고(`OutputLog.clear`, cursor는 이어짐) `serviceCleared`로 화면도 비운다. 죽어서 저절로 다시 띄운 것은 잇는다
- `src/main/bridge.ts` — MCP 서버가 앱에 묻는 로컬 통로. 127.0.0.1 빈 포트, 포트·토큰은 `userData/bridge.json`(앱을 켤 때마다 새 토큰). 토큰·Host(127.0.0.1:포트)·Origin 없음을 확인한다. 읽기는 GET(`index.ts`의 `bridgeRoutes`), 쓰기는 POST JSON(`agent-tools.ts`). 클라이언트 이름은 `X-WT-Client`
- `src/mcp/server.ts` — stdio MCP 서버(`@modelcontextprotocol/server` 2.4, whendesk와 같은 꼴). 읽기 8개(list_projects·list_tabs·read_tab·list_services·service_logs·list_ssh_hosts·wait_for_service·wait_for_log — 기다리기는 `ServiceManager.waitStatus`·`waitLog`, 통로 GET이 제한 시간까지 붙잡는다) + 쓰기 8개(run_command·send_keys·open_tab·start/stop/restart_service·add_project·add_service). 앱 실행 파일을 `ELECTRON_RUN_AS_NODE=1`로 띄워 `out/mcp/server.cjs`(패키징하면 `app.asar.unpacked`)를 돌리고, 데이터 폴더는 `WHENTERMINAL_DATA_DIR`. 등록 명령은 설정 MCP 화면(`mcpInfo`)
- `src/main/agent-tools.ts` — MCP 쓰기 도구와 안전장치: 설정 `mcpWrite`가 꺼져 있으면 모두 거절(기본 꺼짐), SSH 탭은 `mcpSshWrite`를 따로, 사람이 5초 안에 친 탭(`PtyManager.sinceHuman`, 화면 입력은 `write`·MCP는 `writeAgent`)에는 넣지 않고 같은 프로젝트의 MCP 탭(`TabDef.by: 'mcp'`, 보고 있는 탭은 안 바꿈)에서 돌린다. `run_command`의 끝남은 셸 통합 없이 출력 0.8초 잠잠 + 마지막 줄 프롬프트(`@shared/text` `PROMPT_END`, 렌더러 명령 끝남과 같은 규칙)라 종료 코드는 null. 한 일은 MCP 기록(메모리 200개, `mcpLogged` 이벤트 → 아래 줄 안내·설정 MCP 화면). `add_project`(폴더 절대 경로, 같은 폴더면 그것, 보고 있는 프로젝트는 그대로)·`add_service`(같은 이름이면 고침, 서비스 탭이 없으면 만들되 지금 탭은 그대로, `start`면 바로 켬)도 `mcpWrite`를 따른다. 프로젝트는 id·이름·폴더 경로로 찾는다(`findProject`)
- `src/main/ssh.ts` — SSH 탭: 시스템 OpenSSH를 pty로(`PtyManager.openSsh`). 호스트는 `~/.ssh/config`의 Host 별칭(와일드카드·Include 제외, 별칭으로 ssh)과 앱에서 더한 것(`AppState.sshHosts`, 인자로 바꿔 띄움). 표시(PROD·STAGING)는 `sshTags`, 비밀번호는 저장하지 않는다. MCP에는 별칭·표시만
- `src/main/settings.ts` — `userData/settings.json`. `version: 1`이 없으면 이전 에이전트 앱 설정으로 보고 셸·로그인 실행·작업 표시줄만 옮긴다. 앱 데이터 JSON이 깨져 있으면 `output.ts` `readJson`이 `<이름>.broken-<시각>`으로 남기고 기본값으로 시작한다(그냥 덮어쓰면 프로젝트 목록을 잃는다)
- `src/main/updater.ts` — GitHub 릴리즈 자동 업데이트(Windows 설치판은 받아서 설치, 나머지는 릴리즈 페이지 안내). `allowPrerelease = true`라 사전 릴리즈를 내면 바로 업데이트로 잡힌다. 이전 앱의 릴리즈·태그(v0.1.0~v0.59.1)는 2026-12-07에 모두 지웠다
- `src/renderer/src/terminals.ts` — 탭마다 xterm 화면 하나(탭을 옮겨도 다시 붙임), 명령 끝남 감지(셸 통합 없이 Enter → 0.8초 잠잠 + 프롬프트), 링크(Ctrl+클릭), 복사·붙여넣기, 앱 키는 셸로 보내지 않음. 떠 있는 창(`role="dialog"`)이 열려 있으면 터미널이 포커스를 가져가지 않는다. 셸 통합 표시(`registerOscHandler(133)`, 판정은 `@shared/osc133`)로 명령 끝남·실패(경고 점·COMMAND FAILED), 명령마다 xterm marker(스크롤 막대 옆 점), 명령 글자는 B~C 사이 화면에서 읽는다(Enter 순간 화면은 덜 그려져 잘렸다). 명령 사이 이동·마지막 출력 복사·다시 실행(`jumpCommand`·`lastOutput`·`rerunLast`)
- `src/renderer/src/App.tsx` — 앱 키 처리(캡처 단계, `actionFor`)·배치·팔레트 항목. 두 번 눌러야 하는 동작은 `confirmTwice`(3초)
- `src/renderer/src/ServicesPane.tsx` — 프로젝트의 서비스 탭(프로젝트마다 하나, `TabDef.kind: 'services'`): 위 목록(포커스가 있으면 J/K·S 켜기/끄기·R·E·A·F 거르기·Enter 로그로) + 아래 고른 서비스 로그. 더하기·고치기는 `ServiceForm.tsx`. 상태 표시 규칙은 `services-ui.ts` 한 곳(경고 줄 alert는 노랑 WARN, `isBad`는 CRASHED·오류만). 알림 칸에 Copy(오류 줄, CRASHED면 로그 끝 50줄)
- 서비스 로그 수준(`@shared/log-level`, 메인 alert와 렌더러가 같은 판정): 오류는 서비스 `errorPattern`(없으면 기본), 경고는 기본 패턴. 오류 패턴은 smart case(`compileErrorPattern`: 대문자가 있으면 대소문자를 가린다 — `ERROR`가 Tomcat `… this error will be logged at DEBUG level` 같은 글에 걸렸다, `(?i)`로 시작하면 늘 무시. 저장·MCP·폼 검사도 이 함수로). 줄에 INFO·DEBUG·TRACE(대문자)·WARN 표시가 오류 표시보다 앞이면 그 수준(Spring `WARN … error`·`INFO … Error parsing`). 앱 안내 줄(`── `)은 판정하지 않는다. 렌더러는 로그 글자를 바꾸지 않고 xterm decoration으로 줄 배경·왼쪽 띠·스크롤 막대 점(`terminals.ts` `scanLevels`, 다 그려진 논리 줄만). 거르기(ALL·WARN+·ERROR)는 xterm이 줄을 숨기지 못해 출력 기록을 받아 맞는 줄만 다시 그린다(`loadLog`·`writeLog`). 경고 줄 alert·알림은 설정 `serviceAlertWarnings`(기본 꺼짐)
- 분할(App `split`): 탭 둘을 나란히, 최대 둘. 활성 칸 = 프로젝트의 지금 탭, 옆 칸 = `split.other`. 옆 칸을 누르거나 고르면(`selectTab`) 두 칸을 맞바꾼다. 맞바꾸는 동안 잠깐 옆 칸 = 지금 탭이 되므로, 분할은 옆 칸의 탭이 프로젝트에서 사라졌을 때만 푼다. 끝난 셸·SSH는 다시 붙일 때 저절로 띄우지 않는다(`attach`, 사람이 Enter·Restart)
- 스타일: `styles/tokens.css`(FOG 토큰) · `base.css` · `app.css`(배치·부품) · `motion.css`(움직임). `.app`·`.settings` 그리드는 `grid-template-columns: minmax(0, 1fr)`: 빼면 긴 명령·경로의 글자 폭만큼 칸이 늘어 창 오른쪽이 잘린다
- 움직임(`motion.ts` + `styles/motion.css`, when 시리즈 말투: whencode ui/motion·whendesk glide.js·whencommand panel에서): 나타남 240ms `--ease-out`(위에서 조금 내려오거나 조금 커지며), 사라짐 160ms `--ease-soft`(열 때보다 짧게), 상태 색 120ms `--ease-io`, 자리 이동 260ms. 고른 표시가 옮겨 가는 것은 `useGlide`(탭·사이드바·팔레트·설정 nav·세그먼트·셸 목록·서비스 줄), 줄이 생기거나 순서가 바뀌는 것은 `useFlip`(`data-flip`), 닫히는 것은 `usePresence`(`.leaving`, `gen`을 key로 써서 사라지는 중에 다시 열어도 새로 그린다). 둘 다 `group`이 바뀌면(다른 프로젝트) 움직이지 않는다. 퇴장 keyframe은 등장의 reverse가 아니라 따로. 움직임 줄이기면 JS는 돌리지 않고 CSS는 base.css가 1ms. 사라지는 중인 덮개(`[role=dialog].leaving`)는 터미널 포커스를 막지 않는다
- 드롭다운 창 등장·퇴장(`window.ts` show·hide ↔ 렌더러 App): 창 자체가 화면 위쪽 바깥에서 미끄러져 내려오고(220ms, 빠르게 출발해 부드럽게 섬) 숨길 때 위로 빨려 올라간다(160ms, 점점 빨라짐). 메인이 `slideTo`로 120Hz `setBounds`(크기 고정) — `setPosition`은 이 창에서 몇 번 옮기다 메인 프로세스째 멈췄다. 처음 보일 때는 위쪽 바깥에 둔 채 보이고 `windowPainted`(안 오면 120ms) 뒤 출발, 렌더러는 `windowEnter {slide: true}`면 안 내용을 따로 움직이지 않는다. 사라지는 중에 전역 키를 다시 누르면 그 자리에서 다시 내려온다. 미끄러질 수 없으면(macOS·움직임 줄이기·바로 위에 다른 모니터, `canSlide`) 예전처럼 `setOpacity(0)` + `.entering`(panel-in 280ms) → `windowPainted`, 숨기기는 `.leaving-window`(150ms) → `windowLeft`(안 오면 400ms). 일반 창은 제자리에서 메인이 창 밝기를 바꾸고(`fadeTo`, 나타남 200ms·사라짐 150ms) 렌더러가 안 내용을 `.app.window.entering`/`.leaving-window`(scale 0.985)로, 최소화에서 돌아올 때도 투명한 채 restore 뒤 밝아진다. 움직임 줄이기면 둘 다 바로
- 실제 앱 확인: 숨은 데스크톱(메모리 `hidden-desktop-test`)에 `WT_USER_DATA`로 띄우고 CDP로 조작. MCP는 `electron.exe out/mcp/server.cjs`를 `ELECTRON_RUN_AS_NODE=1`·`WHENTERMINAL_DATA_DIR`로 띄워 stdio JSON-RPC로 확인

## 규칙 (이전 앱에서 이어받음)

- 키보드: 사용자는 40% 배열 키보드를 쓴다. 단축키는 알파벳 + Ctrl/Alt/Shift만으로 되게 하고 숫자·방향키·F키·백틱은 보조로만 둔다. 터미널 앱이라 Ctrl+글자는 셸에 양보하고, 앱 키는 Ctrl+Shift / Alt / Ctrl+Alt로 잡는다. 단축키는 키맵 한 곳(`ACTIONS`)에 모으고 하드코딩하지 않는다
- UI 문구: 상태 칩은 영어 대문자(`RUNNING`), 버튼·메뉴·설정 항목은 영어 문장형(`Add service`), 문장(안내·오류·빈 화면)은 한국어 해요체. '-습니다'를 쓰지 않는다
- 디자인: when 시리즈 FOG(안개 + 라임). 토큰 원본은 whencode `src/renderer/src/styles/tokens.css`. 라임은 고른 것·지금 볼 것·주 버튼에만, 빨강(`--danger`)은 사람이 봐야 할 것에만. 화면 코드에 색을 직접 쓰지 않고 역할 토큰만 쓴다
- Windows·macOS 둘 다 고려한다: Windows는 머리 오른쪽 끝 ×, macOS는 머리 왼쪽 신호등. 단축키는 Ctrl 기반 그대로 두고 표기만 OS에 맞춘다
- 스크롤바는 `::-webkit-scrollbar` 디자인 하나로. `scrollbar-width`·`scrollbar-color`를 쓰면 OS 기본 막대가 그려지므로 쓰지 않는다
- 반복 애니메이션은 transform·opacity만. `el.animate()`로 건 무한 반복·`fill: 'forwards'` 애니메이션은 요소가 사라질 때 꼭 `cancel()` (안 하면 화면 전체가 메모리에 남는다)
- 창은 숨겨도 그리기를 멈추지 않게(`backgroundThrottling: false`) 하고, 숨은 동안 도는 것은 앱이 스스로 멈춘다
- Windows에서 셸을 끝낼 때는 `taskkill /T /F`로 프로세스 트리째. node-pty `kill()`만 하면 셸·conhost가 남는다
- node-pty·koffi(`node_modules/koffi`·`@koromix/*`, 미리 빌드된 바이너리가 플랫폼별 선택 의존성)는 `asarUnpack`에 넣고 `npmRebuild: false` (켜 두면 소스 빌드를 시도하다 실패한다). koffi 설치 스크립트는 npm이 막아도 된다(바이너리를 `@koromix/koffi-<플랫폼>`에서 바로 찾는다)
- 로컬 통로(MCP·덱)는 127.0.0.1만, Host·Origin을 확인해 웹 페이지가 부르지 못하게 한다
- 렌더러에서만 쓰는 패키지는 devDependencies에 둔다 (번들에 들어가므로)
