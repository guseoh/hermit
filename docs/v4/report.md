# Hermit V4 검수 기록

## 0 기준선
Hermit 0.1.2 · Electron 45.3.3 · Node 22.17.1 · Windows. origin/main 5a13dc43a649af61899b942d18ecb302b1f87f0f와 설계 기준 동일. AGENT_WORKBENCH_PROFILE 격리. 설계서 §08의 node --test 10개 파일 63/63.
키맵은 keybindings.js와 renderer/core/keymap.mjs에서 Alt+1/2, Ctrl+Shift+F/G, Ctrl+B o 확인 대상. 설정은 앱 설정과 Local Storage, 결과는 renderer.js, 파일·검색·PR·메모는 workspace.js 및 기존 뷰, 분할·복원은 panels.js, 사용량은 #agent-usage에서 전후 비교한다. 단계 번호가 같은 PNG는 Electron capturePage 원본이다.
## 1 공통 스타일
저장 폭 우선, 기본 폭과 버튼·탭·상태 스타일 조정. panels.js 문법과 런처 Esc 확인. 1.png.
## 2 도크
2.png. Windows Electron에서 접힘 레일을 통해 실행·활동·결과·변경·파일·검색·PR을 각각 열어 실제 요소 높이 확인. 작업 메모는 별도. 저장값이 없으면 자동 모드.
## 3 실행과 활동
3.png. 실제 taskId·lane 연결과 실행 모델, turn 및 PowerShell 기록 사용. node --test test/review-progress.test.cjs 3/3. 승인 전송은 추가하지 않고 터미널과 기존 상세로 연결. 도구별 파일 이벤트와 개별 패치 발췌는 미완.
## 4 변경 검토
4.png. 별도 Git 폴더에서 스테이징과 추가 수정, Codex 네이티브 채팅 첨부, 재수정 뒤 기존 초안 보존 및 최신 변경 버튼 확인. 기존 노트는 생성 시점 해시가 없어 게시 확인 전후만 비교한다.
## 5 결과와 도구
5.png, 5-busy.png. node --test test/review-links.test.cjs 1/1. 전체 필터는 열린 패널 기록을 합산한다. 실패 위치는 filesRead로 경계·줄 수 확인 후 원본 탭을 연다. 기본 PowerShell 프롬프트에서만 재입력 가능하며 나머지는 복사로 제한한다.
## 6 입력과 모델
6.png. node --test test/model-switch.test.cjs test/selection.test.cjs test/pty-bridge.test.cjs 14/14. Codex 채팅 시작 제안 두 개를 연속 눌러도 첫 초안 보존, 턴 0. 확인창 취소 후 초안 유지. 문서와 채팅에서 이전 PTY 자동 선택 차단.
## 7 실제 앱 검수와 화면 보완

기준은 origin/main 5a13dc43a649af61899b942d18ecb302b1f87f0f이다. 초기 단계별 코드는 0부터 7까지 순서대로 55b0bbf, f2b66f2, bb2b54e, 96482a6, f218b78, 66c4d95, a1308a6, 55b3e37이다. 이후 같은 브랜치에서 화면과 검수 결함을 보완했다. [검수표](Hermit-V4-QA.csv) 44행 중 통과 26건, 부분 확인 또는 미검증 18건이다. 증빙 열은 해당 검수 시점의 코드 기준이며 모든 단계의 검사를 마지막 SHA에서 반복하지 않았다.

### 시안과 실제 화면

HTML과 PNG의 프로젝트 트리, 탭과 경로 줄, 도구 순서, 채팅 시작점, 입력창, 검토 영역을 기준으로 삼았다. 아래는 Windows Electron에서 실제 앱 화면을 캡처한 원본이다. 사용자 설정과 사용량 바는 유지했다. 창 제어와 명령 팔레트는 기존 제목 표시줄에 남겼다. TUI 본문은 실제 CLI 출력을 사용한다.

|화면|확인 내용|
|---|---|
|[작업 화면](v4-work.png)|실제 Codex TUI, 폴더 두 개, 현재 브랜치와 실제 Git diff|
|[새 채팅](v4-new.png)|선택한 터미널에서 별도 대화 생성. 기존 터미널로 왕복해 초안 유지, 전송 0건|
|[분할](v4-split.png) · [도크 포함](v4-panels.png)|왼쪽 Codex 초안과 오른쪽 PowerShell git log 출력. 좁은 패널은 도구 이름을 접근성 레이블로 유지|
|[결과](v4-results.png) · [변경](v4-changes.png)|git diff --stat과 원본 변경 두 줄 선택|
|[오류 위치](7-locations.png)|강제 줄바꿈 [수정 전](7-wrap-before.png)과 비교. 실제 폴더 안의 후보만 선택|

e19b91a 화면과 18774b8 실행 그래프 보완에 이어 57b824b에서 결과 링크를 수정했다. 7- 접두사의 이전 캡처는 각 검수 시점의 화면이다. 7-scope는 미커밋 화면만 보여 준다. 비교 범위 검사는 실제 Git 기준 1ae98de..5a13dc4의 63개 파일 +6286 −213과 일치했다. Q34는 PR 60 조회, 검색 12개 파일 21건, review-links.mjs 첫 줄 노트 작성 후 게시 직전 취소를 동작으로 확인했다. 해당 대화상자의 캡처는 이전 화면이 남아 제외했다.

### 확인 범위와 남은 작업

- 실제 실행 노드의 상태, 공급자, 인접 단계 간 의존선과 SHA 기반 변경 발췌를 연결했다. 긴 의존 관계는 텍스트로 표시한다. 실제 병렬 재시도·게이트·대규모 그래프·만료와 승인 경합, 도구별 이벤트 및 스크롤은 검증하지 못했다. 도크 직접 승인과 노드별 조치는 미완이며 기존 상세와 터미널을 이용한다. 외부 에이전트 요청을 자동 전송하거나 신뢰를 승인하지 않았다.
- 실제 응답이 있는 GUI 대화의 코드 카드와 진행 표시, Windows 고대비·IME·100/150% 배율, 기존 프로필 전체 복원, 설치 전환은 검증하지 않았다. 실제 125%에서 요청한 세 너비의 좌우 패널은 각각 288/369, 304/432, 304/484px였다.
- 5a13dc4와 e19b91a에서 1600×960, 실제 PowerShell 1만 줄 출력 중 오른쪽 패널 접기와 펴기를 한 쌍으로 20회씩 두 번 측정했다. 두 프레임을 포함한 중앙값/p95/최대 ms는 기준 87.5/121/121 및 80.5/93/146, 변경 후 78/101/114 및 66/107/128이다. 변경 후 refreshGit 호출은 1회와 0회, GC 후 리스너 수는 682→682 및 680→680이었다. 직접 입력 지연은 측정하지 않았다.
- 55b3e37에서 npm test 805건 중 803건 통과. agent-probe의 프로세스 시간 초과와 임시 폴더 정리 EBUSY 발생. node --test test/agent-probe.test.cjs 단독 재검사 3/3. 전체 통과로 간주하지 않는다. 이후 UI 관련 call-map, composer-rules, glyphs, review-progress, sidebar-model, terminal-model, review-links 40/40, 그래프 관련 review-progress, run-card, glyphs 16/16, 최종 review-links 2/2. 일부 중복이다.
- 제품 빌드 SHA 57b824b07b122bf8cc02d8a80211a2d919d5eaed. electron-builder --win --dir --publish never Windows x64 빌드 성공. 미서명, 배포하지 않음. 격리 프로필에서만 기능을 검사했다. 실행·활동 탭을 끄려면 해당 프로필의 localStorage에 hermit-disable-progress 값을 true로 저장하고 재시작한다. 전체 UI의 롤백은 검증하지 않았다.

## 8 시각 리디자인 및 재검증 (Redesign R0–R6 + 좌측 패널 재정비)

시안(Hermit-V4-Final)과 `oh-my-hermes`의 솔리드 매트 밀도를 결합해 CSS 4계층(`tokens.css` → `primitives.css` → `shell.css` → `sidebar.css`/`workspace.css`/`dock.css`/`overlays.css`)을 재구축하고, Phase 7 후속 기능(`070e6f0`) 및 좌측 패널 재정비를 반영했다.

### 주요 시각·구조 개선
- **토큰·상태색 통일**: `--agent-working`(#7db4ff 파랑)과 `--agent-question`(#f0b866 황색) 역전 수정, Windows `titleBarOverlay` 높이를 44px(`#141416`)로 동기화, 하단 사용량 바(`#agent-usage`, SHD-0002)는 기존 기능·표시 유지.
- **3열 수평 정렬**: `#panel-tree` 4px 패딩과 1px 테두리 오차를 제거해 좌·중·우 Row 1(`44px`)과 Row 2(`84px`) 경계선을 0px 오차로 정렬.
- **좌측 패널 재정비**: `프로젝트 | 에이전트 | 셸`을 음각 세그먼트 필 컨트롤로 교체하고, 프로젝트 브랜치 필·원형 세션 카운트, 26px 스쿼클 아이콘 배지·분리형 트리 가이드선·상태색 인셋 바를 적용한 세션 카드, 실패 시 중복 배너(`#session-attention-filter`) 숨김, 하단 `기록` 유니코드(`☷`) 제거 후 SVG 아이콘 적용.
- **중앙 런처·모델 팝오버·도크**: `#new-tab-menu`를 중앙 모달(480×680, 검색창 아이콘 패딩 34px)로 개편하고, 모델·추론 강도 팝오버를 30px 파랑 필 슬라이더·모노크롬 SVG 번개·접힘형 `실행 상세 ▾` 카드로 압축. 우측 도크에 5칸 diff 미터, 1줄 패치 툴바(45px), 1줄 작업 헤더(`.review-follow-state` 정리), GUI 채팅 줄번호 diff 미리보기 카드를 적용.

### 실측 검증 결과 (Windows Electron 격리 프로필)
- **단위 테스트**: `node --test` UI·그래프·승인·채팅·사이드바 15개 파일 **80/80 통과**(`0 fail`).
- **1600×960 레이아웃 실측**: `row1Bottoms: [44, 44, 44]`, `row2Bottoms: [84, 84, 84]`, `rightEdgeAligned: true`, `taskHeaderHeight: 35px`.
- **핵심 상호작용 실측**:
  - 런처 모달(`Q07`): `480×680`, 검색 입력 `padding-left: 34px`, 열림·닫힘 확인.
  - 변경→채팅 초안 첨부(`Q28`): 5칸 diff 미터 8개, 패치 툴바 `45px`, 2줄 선택 후 Codex 채팅 첨부 시 `draftLen: 102`, `diff` 코드 펜스 및 `전송 전 변경 미리보기` 카드 1개 생성, 자동 전송 0건.
  - 모델 슬라이더(`Q39`): 키보드 `End` → `매우 높음`, `Home + 2×Right` → `낮음` 전환 확인.
  - 결과·활동·검색(`Q30`/`Q23`/`Q34`): 실제 PowerShell `git status --short` 및 `Write-Error 'index.html:12 sample failure'` 실행 후 결과 카드 2개(`index.html:12` 위치 칩 1개), 활동 세로 타임라인 2건, `diffMeterCounts` 검색 `파일 3개 · 8곳` 확인.
  - 분할·레일(`Q10`) 및 1366×768(`Q42`): 2패인 분할 + 36px 7탭 도크 레일 뷰포트 내 정렬 확인, 1366×768에서 `304 / 631 / 432px`(가로 넘침 없음, 중복 확인 배너 미노출) 확인.
- **여전히 BLOCKED(12건)**: 유료 외부 CLI(Claude/Codex) 실세션 호출이 필요한 다중 DAG·승인 경합·만료(`Q16`~`Q22`, 7건)와 사용자 PC 원본 프로필·OS 전역 설정·설치기를 건드려야 하는 항목(`Q02`, `Q06`, `Q35`, `Q42` 100/150%, `Q44`, 5건)은 실환경 미검증 상태로 유지한다.

### 추가 격리 실측 및 결함 수정 (PASS 26 → 32, BLOCKED 18 → 12)
- **`Q08` 결함 발견 및 수정 (`PASS`)**: `renderer/views/shell-profiles.mjs`가 `#shell-launch-menu.replaceChildren(...)` 호출 시 `#menu-launch-dialog` 버튼을 지우던 문제를 발견해 `index.html`의 도구 그룹으로 이동하고 검색 키워드를 등록했다. 격리 임시 Git 저장소에서 런처 검색(`Codex`·`Markdown`) 및 새 Worktree 생성(`agent/qa-wt-repo-v3-...`, 단일 실행 `delta: 1`, `gitWorktreeCount: 2`)을 실측 통과했다.
- **`Q23` (`PASS`)**: 활동 탭 24건 스크롤(`scrollTop: 231`) 상태에서 중복(`rec-5`)·역순·신규 2건 주입 시 스크롤 유지(`270`) 및 `새 활동 2개` 배너 노출, 클릭 후 중복 0건(`rec5Matches: 1`)·역순 보존·총 27건 렌더를 확인했다.
- **`Q36` (`PASS`)**: 2패인 분할에서 활성 면 단독 입력·채팅 초안 왕복 유지·`65:35` 폭 조절 후 실제 Electron 재시작에서 2패인·`0.65` 비율·터미널 스크롤백 복원을 확인했다.
- **`Q38` (`PASS`)**: 로컬 `agy 1.5.31` 실측에서 네이티브 채팅 거부 토스트, 터미널 실행 줄 `--effort` 6단계(`none`~`max`, `--effort max` 미리보기), 비지원 재개 안내(`agy는 대화 재개를 지원하지 않습니다 · 새로 시작 + 인계 사용`) 및 스크롤백 `sessionId` 공백 유지를 확인했다.
- **`Q40` (`PASS`)**: 재시작 확인창 취소 후 미전송 초안·대기열 1건 유지와 실제 재시작 후 대기열 복원(`1건`)·타 세션 비누출(`0건`)을 확인했다.
- **`Q41` (`PASS`)**: 스크래치 메모·Markdown 노트·웹 미리보기·활성 작업 메모·최근 화면 미리보기·`hermit-presets` 가져오기 확인창·키맵 저장 후 실제 Electron 재시작에서 작업 메모·키맵·저장 배치 복원을 확인했다.
- **회귀 테스트**: 최종 수정 포함 22개 테스트 파일 **98 / 98 PASS**(`0 fail`).


