# WHENTERMINAL

개인용 상주 터미널 데스크톱 앱. 전역 키로 내려오는 키보드 중심 터미널에 프로젝트별 셸 탭·서비스 탭(늘 켜 두는 프로세스)·SSH 탭을 두고, MCP 서버로 외부 에이전트가 터미널을 읽고 쓰게 한다. 앱 안에 AI는 없다. 기획: `docs/기획서_v1.0.md`.

- 2026-12-07에 저장소를 비우고 다시 시작했다. 이전 앱(Claude 에이전트 앱, 기능은 whenchat으로 옮겨 감)의 코드는 태그 `v0.59.1`에 있다. 가져올 파일 목록은 기획서 8장. 꺼낼 때는 `git show v0.59.1:<경로>`
- 지금 단계: 결정 반영 끝(기획서 10장), 화면 시안(https://claude.ai/artifact/SjXXwYsn1mpsQyV5w9isME)을 확인한 뒤 M1(뼈대)을 시작한다. 버전은 0.1.0부터

## 명령

아직 없음 (M1에서 electron-vite로 만든다)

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
