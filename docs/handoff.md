# 인수인계: Hermit (0.1.15)

2026-11-29 기준이다. 다음 작업자는 이 문서, `docs/design/hermit-master-plan.md`(Stage A~D 결정과 진행 기록), `docs/STYLEGUIDE.md`(디자인 규칙), `docs/release.md`(빌드·배포)를 먼저 읽는다. 0.1.7 이전의 개선 내역은 `docs/history.md`와 이 문서의 git 이력에 있다.

## 현재 상태

| 항목 | 값 |
|---|---|
| 배포 버전 | **0.1.15** ([릴리스](https://github.com/guseoh/hermit-releases/releases/tag/v0.1.15)) |
| 기준 커밋 | `5e668cc` Antigravity(agy 1.5+) 실전 E2E 수정 |
| 설치 위치 | `C:\Users\guseo\IdeaProjects\Hermit` (앱 설치 폴더, 소스 아님) |
| 소스 저장소 | `C:\Users\guseo\IdeaProjects\powershell-workbench` → `guseoh/hermit`(비공개). 릴리스는 공개 `guseoh/hermit-releases` |
| 앱 데이터 | `%APPDATA%\powershell-workbench` (`workbench-state.json`, `claude-history/`, `attachments/` 등). 경로와 appId(`com.guseoh.agent-workbench`), `asar: false`는 바꾸지 않는다 |
| 커밋 작성자 | `guseoh <81723538+guseoh@users.noreply.github.com>` (다른 이메일 사용 금지) |

## 제품 요약

Hermit은 Codex·Claude Code·Google Antigravity(`agy`)를 한 화면에서 함께 쓰는 Windows용 에이전트 작업대다. 정체성은 **Windows PowerShell 5.1 · 초경량 Electron · 로컬 BYOS CLI**이고, UI·UX는 Orca를 주 참고로 삼는다(단색 위주, 순수 CSS, Geist·Pretendard, Lucide 아이콘).

2026-11-28~29에 마스터 플랜의 Stage A~D를 모두 반영했다. 단계별 범위와 결정(Q1~Q5)은 마스터 플랜 2장에 있다.

| 단계 | 핵심 |
|---|---|
| A | 선행 결함(Codex 승인 격리, Claude 프로세스 트리 종료, TUI 대화 복원, 체크포인트 경합), 공용 확인 대화상자, 작업 런처, 분할 채팅 헤더, TUI 원클릭 종료, 탐색 단축키, 현황판 탭 |
| B | 승인 정책 엔진, 채팅·마크다운 고도화, 이미지 첨부·컨텍스트 사용률·프롬프트 템플릿, 파일 탐색·검색, diff 탭·Shift 범위 선택·squash 병합 감지·PR 줄 코멘트·PR 초안, 외부 편집기, agy TUI |
| C | worktree 자동화(`.worktreeinclude`, 정션, postCreate), 터미널(WebGL, PowerShell 7·WSL, 포트 감지)·업데이트 표시, 설정 허브·라이트/시스템 테마, 지식 검색·비용·포트 현황, AgentAdapter와 agy 채팅, 다단계 오케스트레이션 |
| D | 작업 고정·아카이브·태그, 프리뷰 스크린샷 첨부, 예약 작업, 디자인 토큰·보안 서피스 정비 |

## 구조 메모 (다음 작업자가 알아야 할 것)

- **점진적 모듈 분리**: 기존 전역 스크립트(`renderer.js`, `panels.js`, `workspace.js` 등)는 그대로 두고, 새 기능은 번들러 없는 ES 모듈로 둔다. `renderer/core`(상태 저장·탭 탐색·테마 등), `renderer/chat`(승인 정책·마크다운), `renderer/git`(diff 해석, 커밋 상자, 리뷰 노트), `renderer/orchestration`, `renderer/ui`(확인 대화상자), `renderer/views`(화면). 모듈은 `window.<이름>`으로 기존 스크립트에 함수를 내보낸다. 순수 로직은 DOM에 의존하지 않게 두고 `node --test`에서 `import()`로 검증한다. 기존 스크립트에서 구역을 옮길 때는 (1) 그 구역을 다루는 스모크 시나리오를 먼저 더해 통과시키고 (2) 바깥에서 쓰는 이름만 `window`로 내보내며, 바깥이 읽던 `let` 상태는 읽기 함수로 바꾼다(`currentCommitState()`처럼). 모듈은 strict 모드이고 `workspace.js` 바로 뒤에 둔다.
- **main 쪽**: 도메인 모듈은 `main/*.cjs`, 에이전트 어댑터는 `main/adapters/`. **새 IPC는 `main.cjs`에 넣지 말고 `main/ipc/<이름>.cjs`로 더한다**(이름순으로 자동 등록, `main/ipc/index.cjs` 참고). 렌더러에서 받은 경로는 main에서 다시 작업 폴더 안인지 확인한다(`main/files.cjs`의 `inside` 등).
- **탭 모델**: 분할 영역(`.workspace-panel`) → `workArea`(`tabs`, `tabOrder`, `current`) → 탭. 채팅 `tab.chatTask`, 셸 `tab.panes`, 노트 `tab.icon === 'note'`, 미리보기 `'web'`, diff `tab.diffEntry`, 소스 `tab.sourceFile`, 현황판 `tab.agentsBoard`. 새 탭 종류는 `saveChatLayout`의 `describeTab`과 `workbench-tools.js`의 `restoreContentTab`에 같이 넣어야 재시작 후 남는다. 아이콘 `'note'`는 Markdown 노트 전용이라 다른 탭에 쓰지 않는다.
- **승인**: Codex는 `acceptForSession`을 서버가 기억하고, Claude 세션 허용은 Hermit이 작업별로 기억한다. 규칙은 `agent-approval-policy-v1`(전역·프로젝트별, 거부 우선).
- **화면 갱신**: `scheduleChat()`은 requestAnimationFrame으로 묶어 그린다. **사용자가 누른 동작의 결과는 `renderChat()`처럼 바로 그린다.** 창이 가려지면 rAF가 멈춰, 스모크 테스트에서 시간 초과로 드러난 적이 있다.
- **Claude 모델**: 고정 별칭 목록을 쓰지 않는다. CLI 초기화 응답의 값을 그대로 보내야 `[1m]` 같은 옵션이 보존된다.

## 검증 현황

| 검증 | 결과 |
|---|---|
| `npm test` (159개) | 통과. 이 PC 전체 병렬 실행에서 가장 느린 테스트가 약 13초(`workbench-compare`), 체크포인트는 약 6초라 테스트별 60초 제한까지 여유가 있다(예전에 보던 48초는 2026-11-29에 재현되지 않았다) |
| `node test/ui-smoke.cjs` | 통과. 일회용 프로필로 Electron을 띄워 기본 흐름을 확인하고, 끝에서 기능별 시나리오 `test/smoke/*.cjs`를 이름순으로 이어서 돌린다. 창이 가려져도 rAF가 멈추지 않도록 Chromium 백그라운드 억제 플래그를 끄고 띄운다. 새 기능은 이 폴더에 시나리오 파일을 더한다. 릴리스 워크플로에서 빌드 전에 실행된다 |
| 실제 에이전트 | 격리 프로필에서 확인: Claude 채팅↔TUI 왕복과 대화 복원, Claude Code·Codex·agy TUI의 종료 키 순서, agy 채팅 어댑터 실전 E2E, VS Code CLI 실행 |
| 실제 확인하지 못한 것 | 이미지 첨부를 실제 Codex·Claude로 전송, 리뷰 노트의 실제 GitHub PR 게시, PR 초안 다시 쓰기, 실제 GitHub squash 병합 감지(모두 가짜 실행기·형식 검증만) |
| 리소스 | `npm run perf`(`test/perf-probe.cjs`): 일회용 프로필, 작업 2개 복원 기준. 2026-11-29 이 PC에서 준비까지 1.3~1.5초, 렌더러 JS 힙 10MB, Electron 프로세스 4개 합계 작업 집합 약 364MB, 유휴 CPU 0.4~0.9%(코어 1개 기준). Stage A 이전(`b12629b`)과 같은 수준(1.2~1.8초, 350~358MB, 0.7~0.9%)이라 화면 지연 로드는 아직 필요 없다 |
| 자동 업데이트 | 종료 시 설치 경로 확인(0.1.6 → 0.1.7). 업데이트 준비 배너·종료 안내는 C3에서 추가. 유휴 자동 설치는 PC 전체가 아니라 Hermit을 쓰지 않은 시간 기준(10분)이고, 확인은 1시간마다·창 포커스·절전 해제 때(15분 간격 이상) 한다. 실제 설치본에서 유휴 설치는 아직 확인하지 않았다 |

## 남은 일과 알려진 문제

우선순위 순이다.

1. **실사용 E2E 검증.** 위 "실제 확인하지 못한 것"을 격리 프로필에서 실제 계정으로 확인한다. GitHub 게시와 에이전트 할당량을 쓰므로 사용자 허락과 테스트용 PR이 필요하다.
2. **`workspace.js` 추가 분리.** 커밋 상자와 리뷰 노트를 옮겨 4,432줄 → 약 3,900줄이 됐다. 다음 후보는 PR 피드백 감시(약 400줄), 결과 비교, 이미지 첨부, 작업 머리줄 순이고, 채팅 피드·작업 사이드바는 얽힌 상태가 많아 마지막에 한다.
3. **사용량 누계의 범위.** 누계는 이 PC의 Hermit이 관측한 값이다. 계정 전체 기간 사용량은 제공자 API가 없으면 보여 줄 수 없다.
4. **코드 서명 없음.** 첫 설치 시 SmartScreen 경고가 뜬다(`docs/release.md` 코드 서명 절 참고).
5. **T3 Code 참고 항목.** 모델 정규화, 사용량 증가분 계산, 에이전트 응답 재생 테스트는 참고만 했고 코드는 가져오지 않았다. 가져오면 MIT 저작권·허가 고지를 유지한다([소스, 커밋 37b316a](https://github.com/pingdotgg/t3code/tree/37b316ac314ebb991c498492b5f1eb036a0eed6c)).
6. **정리 대상.** 저장소 루트의 `output/pdf/agent-workbench-prd.pdf`는 추적하지 않는 파일이다. 보관할지 정한다.

## 작업 방법

- 개발 확인은 설치 없이 `npm start` 후 F5로 한다. 설치 파일은 릴리스로만 만든다.
- main에 푸시하면 테스트 → Electron 스모크 → 빌드 → `guseoh/hermit-releases` 릴리스가 자동으로 진행된다. 버전은 `0.1.<실행 번호 + 2>`다. `docs/`와 `*.md`만 바꾼 푸시는 배포하지 않는다.
- 커밋은 기능 단위로 작게 나누고, 한국어 제목과 `Co-Authored-By` 꼬리말을 쓴다.
- 같은 PC에서 Electron 스모크를 여러 개 동시에 돌리지 않는다(포커스·입력이 섞인다). 병렬 작업은 git worktree를 나누되 스모크는 순서대로 돌린다.
- 이 PC의 Git Bash에서는 heredoc·`node -e` 안 문자열의 역슬래시 이스케이프가 풀리는 일이 잦다. 소스 수정은 편집 도구나 파일로 쓴 스크립트로 한다.
- 설치본을 재시작·교체하기 전에 Hermit에서 에이전트 턴이 진행 중인지 확인한다(현황판 또는 프로세스 CPU 사용).
