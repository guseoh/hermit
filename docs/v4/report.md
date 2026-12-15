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
