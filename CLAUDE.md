# WHENTERMINAL

개인용 상주 터미널 데스크톱 앱. 전역 키로 내려오는 키보드 중심 터미널에 프로젝트별 셸 탭·서비스 탭(늘 켜 두는 프로세스)·SSH 탭을 두고, MCP 서버로 외부 에이전트가 터미널을 읽고 쓰게 한다. 앱 안에 AI는 없다. 기획: `docs/기획서_v1.0.md`.

- 2026-12-07에 저장소를 비우고 다시 시작했다. 이전 앱(Claude 에이전트 앱, 기능은 whenchat으로 옮겨 감)의 코드는 main의 커밋 `5d48a33`(v0.59.1, 릴리즈·태그는 지움)에 있다. 가져올 파일 목록은 기획서 8장. 꺼낼 때는 `git show 5d48a33:<경로>`
- 지금 단계: M1(뼈대) — 창(드롭다운·일반)·전역 키·트레이·프로젝트·셸 탭·셸 고르기·찾기·링크·복사·설정·FOG 밝게/어둡게·자동 업데이트. 화면 시안: https://claude.ai/artifact/SjXXwYsn1mpsQyV5w9isME. 버전은 0.1.0부터

## 명령

- `npm run dev` — 개발 실행 (데이터 폴더 `%APPDATA%\whenterminal-dev`, 설치판과 섞이지 않음)
- `npm run typecheck` — main/preload(`tsconfig.node.json`) + renderer(`tsconfig.web.json`)
- `npm run build` — `out/`으로 빌드
- `npm run icon` — `build/icon.svg` → 설치 파일·창·트레이 아이콘 (`scripts/render-icon.cjs`)
- `npm run dist:win` / `dist:mac` — 설치 파일 (`release/`)
- 임시 데이터로 띄우기: 환경 변수 `WT_USER_DATA=<폴더>` (테스트·데모용, `terminal.json`·`settings.json`을 미리 넣어 둔다)

## 구조

- `src/shared/types.ts` — 공용 타입·IPC 채널. 새 IPC는 여기 → `src/main/index.ts` → `src/shared/api.ts`(렌더러가 보는 모양) → `src/preload/index.ts` 순서로
- `src/shared/keymap.ts` — 동작(`ACTIONS`)·기본 키·설정 타입. 앱 키는 Ctrl+Shift / Ctrl+Alt / Ctrl+Tab만 (Ctrl+글자는 셸 것)
- `src/main/index.ts` — 앱 시작·IPC·전역 호출 키·트레이·macOS 메뉴
- `src/main/window.ts` — 창 하나를 두 모양으로: 드롭다운(커서가 있는 화면 위쪽 가운데, 늘 위, 작업 표시줄에서 빼고, 높이는 렌더러 아래 손잡이) / 일반 창(자리는 `window.json`). 숨기기는 포커스를 원래 창에 돌려주는 `hide()` 한 곳
- `src/main/store.ts` — `userData/terminal.json`: 프로젝트·탭 구성만 (셸 출력은 저장하지 않음). Home 프로젝트(`HOME_PROJECT_ID`)는 지울 수 없다
- `src/main/pty.ts` — 탭 하나 = node-pty 셸 하나(tabId). 셸 찾기(`availableShells`), 끝 20만 자 버퍼(렌더러를 새로 고치면 다시 그림, M2 MCP `read_tab`도 여기서). Windows는 `taskkill /T /F`로 끝낸다
- `src/main/settings.ts` — `userData/settings.json`. `version: 1`이 없으면 이전 에이전트 앱 설정으로 보고 셸·로그인 실행·작업 표시줄만 옮긴다
- `src/main/updater.ts` — GitHub 릴리즈 자동 업데이트(Windows 설치판은 받아서 설치, 나머지는 릴리즈 페이지 안내). `allowPrerelease = true`라 사전 릴리즈를 내면 바로 업데이트로 잡힌다. 이전 앱의 릴리즈·태그(v0.1.0~v0.59.1)는 2026-12-07에 모두 지웠다
- `src/renderer/src/terminals.ts` — 탭마다 xterm 화면 하나(탭을 옮겨도 다시 붙임), 명령 끝남 감지(셸 통합 없이 Enter → 0.8초 잠잠 + 프롬프트), 링크(Ctrl+클릭), 복사·붙여넣기, 앱 키는 셸로 보내지 않음. 떠 있는 창(`role="dialog"`)이 열려 있으면 터미널이 포커스를 가져가지 않는다
- `src/renderer/src/App.tsx` — 앱 키 처리(캡처 단계, `actionFor`)·배치·팔레트 항목. 두 번 눌러야 하는 동작은 `confirmTwice`(3초)
- 스타일: `styles/tokens.css`(FOG 토큰) · `base.css` · `app.css`(배치·부품)

## 규칙 (이전 앱에서 이어받음)

- 키보드: 사용자는 40% 배열 키보드를 쓴다. 단축키는 알파벳 + Ctrl/Alt/Shift만으로 되게 하고 숫자·방향키·F키·백틱은 보조로만 둔다. 터미널 앱이라 Ctrl+글자는 셸에 양보하고, 앱 키는 Ctrl+Shift / Alt / Ctrl+Alt로 잡는다. 단축키는 키맵 한 곳(`ACTIONS`)에 모으고 하드코딩하지 않는다
- UI 문구: 상태 칩은 영어 대문자(`RUNNING`), 버튼·메뉴·설정 항목은 영어 문장형(`Add service`), 문장(안내·오류·빈 화면)은 한국어 해요체. '-습니다'를 쓰지 않는다
- 디자인: when 시리즈 FOG(안개 + 라임). 토큰 원본은 whencode `src/renderer/src/styles/tokens.css`. 라임은 고른 것·지금 볼 것·주 버튼에만, 빨강(`--danger`)은 사람이 봐야 할 것에만. 화면 코드에 색을 직접 쓰지 않고 역할 토큰만 쓴다
- Windows·macOS 둘 다 고려한다: Windows는 머리 오른쪽 끝 ×, macOS는 머리 왼쪽 신호등. 단축키는 Ctrl 기반 그대로 두고 표기만 OS에 맞춘다
- 스크롤바는 `::-webkit-scrollbar` 디자인 하나로. `scrollbar-width`·`scrollbar-color`를 쓰면 OS 기본 막대가 그려지므로 쓰지 않는다
- 반복 애니메이션은 transform·opacity만. `el.animate()`로 건 무한 반복·`fill: 'forwards'` 애니메이션은 요소가 사라질 때 꼭 `cancel()` (안 하면 화면 전체가 메모리에 남는다)
- 창은 숨겨도 그리기를 멈추지 않게(`backgroundThrottling: false`) 하고, 숨은 동안 도는 것은 앱이 스스로 멈춘다
- Windows에서 셸을 끝낼 때는 `taskkill /T /F`로 프로세스 트리째. node-pty `kill()`만 하면 셸·conhost가 남는다
- node-pty는 `asarUnpack`에 넣고 `npmRebuild: false` (켜 두면 소스 빌드를 시도하다 실패한다)
- 로컬 통로(MCP·덱)는 127.0.0.1만, Host·Origin을 확인해 웹 페이지가 부르지 못하게 한다
- 렌더러에서만 쓰는 패키지는 devDependencies에 둔다 (번들에 들어가므로)
