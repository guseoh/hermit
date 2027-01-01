# 인수인계: Hermit

2026-12-24 기준이다. 버전과 릴리스는 [`guseoh/hermit-releases`](https://github.com/guseoh/hermit-releases/releases)가 정본이다. 12-04 이후의 변경은 아래 "개편과 후속(PR #17~)" 절에 있고, 그 앞 절("UI 개편" 등)은 당시 기준 그대로 둔다. 다음 작업자는 이 문서, `hermit-master-plan.md`(2026-12-21 docs 정리로 삭제)(Stage A~D 결정과 진행 기록), `docs/STYLEGUIDE.md`(디자인 규칙), `docs/release.md`(빌드·배포)를 먼저 읽는다. 0.1.7 이전의 개선 내역은 이 문서와 `docs/history.md`(2026-12-31 정리로 삭제)의 git 이력에 있다. 지금 남은 일은 `docs/design/hermit-redesign-progress.md` 맨 아래에 있다.

## 현재 상태

| 항목 | 값 |
|---|---|
| 배포 버전 | [최신 릴리스](https://github.com/guseoh/hermit-releases/releases/latest) |
| 설치 위치 | `%LOCALAPPDATA%\Programs\Hermit` (사용자 단위 NSIS 설치, 소스 아님) |
| 소스 저장소 | `C:\Users\guseo\IdeaProjects\powershell-workbench` → `guseoh/hermit`(공개, 옛 이름 `powershell-workbench` 주소는 GitHub가 넘겨 준다). 릴리스는 공개 `guseoh/hermit-releases` |
| 앱 데이터 | `%APPDATA%\powershell-workbench` (`workbench-state.json`, `claude-history/`, `attachments/` 등). 경로와 appId(`com.guseoh.agent-workbench`), `asar: false`는 바꾸지 않는다 |
| 커밋 작성자 | `guseoh <81723538+guseoh@users.noreply.github.com>` (다른 이메일 사용 금지) |

## 재설계 v3 (2026-12-24, 브랜치 `redesign/v3`, 병합·릴리스 전)

| 묶음 | 핵심 | 어디 |
|---|---|---|
| 판정 | 모르는 PR·검사 상태를 통과로 보지 않는다. 실행기·검증기가 없으면 시작 전에 막는다 | `core/pull-model.mjs`, `core/goal-verification.mjs`, `main/service/workflow-engine.cjs` |
| 상태 | 12개 대표 상태를 한 곳에서 정하고, 새 판정과 옛 판정의 차이를 집계한다(글은 남기지 않음) | `core/work-state.mjs`, `core/work-store.mjs`, `core/state-observer.mjs` |
| 화면 | 너비 정책, 승인 상세 창, 시작 창, 관제 겹침, 분할 지도, 결과와 셸 기록 나누기 | `views/start-dialog.mjs`, `views/approval-detail.mjs`, `views/control.mjs` |
| 실행 | CLI 인자를 한 곳에서 만든다. 에이전트는 PowerShell 없이 바로 띄우고(기본 켜짐, 콘솔은 `chcp 65001`로 UTF-8), 안 되면 PowerShell로 연다 | `main/terminal-launch.cjs`, `main/cli-executable.cjs` |
| 선택 기능 | 작업 묶기·같은 파일 경고·지침 보기·참고 자료는 켜짐, 재우기·한도 회복 알림은 꺼짐 | `core/optional-features.mjs` |

이전 화면(`classic`)은 2026-12-25에 지웠다(일주일 관찰은 건너뛰기로 함). `isNext()` 분기, `:root[data-ui=next]` 규칙, 설정에서 화면을 바꾸는 줄이 없고, 저장된 `hermit-ui-v1`은 읽지 않는다.

남은 일: 실행 서비스(`main/service/entry.cjs`)에는 실행기·Git·검증기가 아직 연결되지 않아 창 없이 시작한 워크플로는 까닭을 적고 막힌다.

## 8단계 정비 (2026-12-22, PR #86~)

| PR | 핵심 |
|---|---|
| #86 | 핵심 스모크를 PR 검사로(`test/smoke-core.cjs`), 에이전트 TUI 스크롤 |
| #87 | 화면 결함 6건과 화면 검사(`zzzz-visual-layout`) |
| #88 | 렌더러 복구, 오류 로그, 앱 진단 내보내기 |
| #89 | 터미널 다시 그리기와 시작 직후 조회 비용 |
| #90 | 지난 대화 보기(`main/transcripts.cjs`, `renderer/views/transcripts.mjs`) |
| #91 | `workspace.js`·채팅 그리기·세대 CSS 분리, ESLint, 타입 검사 |
| #92 | 같은 이름 탭 구분, 오른쪽 패널 중복 제거, 설정의 '고급' 묶음, 현황판 프로젝트 요약, 한도 기반 추천, README |

남은 확장 후보: 작업 템플릿, 에이전트 성과 기록, 웹 채팅 왕복.

## 제품 요약

Hermit은 Codex·Claude Code·Google Antigravity(`agy`)를 한 화면에서 함께 쓰는 Windows용 에이전트 작업대다. 정체성은 **Windows PowerShell 5.1 · 초경량 Electron · 로컬 BYOS CLI**이고, UI·UX는 Orca를 주 참고로 삼는다(단색 위주, 순수 CSS, Geist·Pretendard, Lucide 아이콘).

2026-11-28~29에 마스터 플랜의 Stage A~D를 모두 반영했다. 단계별 범위와 결정(Q1~Q5)은 마스터 플랜 2장에 있다.

| 단계 | 핵심 |
|---|---|
| A | 선행 결함(Codex 승인 격리, Claude 프로세스 트리 종료, TUI 대화 복원, 체크포인트 경합), 공용 확인 대화상자, 작업 런처, 분할 채팅 헤더, TUI 원클릭 종료, 탐색 단축키, 현황판 탭 |
| B | 승인 정책 엔진, 채팅·마크다운 고도화, 이미지 첨부·컨텍스트 사용률·프롬프트 템플릿, 파일 탐색·검색, diff 탭·Shift 범위 선택·squash 병합 감지·PR 줄 코멘트·PR 초안, 외부 편집기, agy TUI |
| C | worktree 자동화(`.worktreeinclude`, 정션, postCreate), 터미널(WebGL, PowerShell 7·WSL, 포트 감지)·업데이트 표시, 설정 허브·라이트/시스템 테마, 지식 검색·비용·포트 현황, AgentAdapter와 agy 채팅, 다단계 오케스트레이션 |
| D | 작업 고정·아카이브·태그, 프리뷰 스크린샷 첨부, 예약 작업, 디자인 토큰·보안 서피스 정비 |

## UI 개편 (feat/ui, PR #6, 2026-11-30~12-01)

UI/UX 개선안(`hermit_ui_redesign_analysis.md`, `implementation_plan.md`)을 12단계로 한 PR에 반영했다. 채팅 UI를 없애고 에이전트는 모두 터미널(TUI) 세션으로 돌린다.

| 단계 | 핵심 |
|---|---|
| 1~3 | P0 결함, 디자인 토큰·라이트 테마 하나로 정리(`test/styles.test.cjs`), `renderer/core`의 `markdown.mjs`·`text-utils.mjs`·`pty-bridge.mjs`(패널 → 활성 터미널 bracketed paste) |
| 4~6 | 채팅 제거와 세션 모델(Claude `--session-id`/`--resume`, Codex `resume <thread>`), 단일 분할 트리와 균일한 32px 탭 바, 죽은 CSS 208개 제거와 재발 방지 테스트 |
| 7~10 | xterm 애드온(검색·링크·유니코드), 색 구성 10종·터미널 설정·키맵 레지스트리, 셸 프로필(PowerShell·pwsh·WSL·Git Bash·cmd·사용자 지정), 설정 허브 7탭 |
| 11 | 터미널 파일 드롭·이미지 붙여넣기, 스니펫 팔레트(Ctrl+Shift+S, `@`파일), Claude Code CLI 사용량(`main/claude-usage-scanner.cjs`, `~/.claude/projects` JSONL 증분 집계), 스크래치 터미널 머리줄 칩, 명령어·출력 검색과 "활성 터미널에서 다시 실행" |
| 12 | 상태바 위젯 켜고 끄기(`renderer/core/statusbar-config.mjs`, 상태바 우클릭), 리소스 줄 → 터미널 이동, diff 크게 보기는 diff 탭으로(hunk 이동 F7/Shift+F7), 노트·실행 프로필·예약 작업 삭제 확인, worktree 공유 폴더 선택, 포트 배너 +N 메뉴·미리보기 탭 재사용·주소 복사, 관측성 탭·포트 프로세스 끝내기(`kill-port-process`), 팔레트 최근 명령, 용어 통일(새로고침·외부 브라우저·Hermit), 트리·메뉴 방향키, 사이드바 바로가기 정적 마크업, 프로젝트 접기 시 재렌더 없음, 안 쓰는 아이콘 정리 |

- 저장 키는 `/^(?:agent-|workbench[.-]|collapsed-|hermit-)/`에 맞아야 `workbench-state.json`에 남는다. 새 키: `hermit-terminal-config-v1`, `hermit-profiles-v1`, `hermit-keybindings-v1`, `hermit-snippets-v1`, `hermit-statusbar-v1`, `hermit-palette-recent-v1`, 배치 `agent-workspace-layout-v3`(v2는 읽을 때 올린다).
- Claude 사용량은 이 PC의 CLI 기록만 센다. 스모크는 `CLAUDE_CONFIG_DIR`을 빈 폴더로 줘서 실제 기록을 읽지 않는다.

## 개편과 후속 (PR #17~, 2026-12-04~05)

| PR | 핵심 |
|---|---|
| #17 | 개편 1~6단계: 왼쪽 패널 = 열린 터미널 목록(`renderer/core/terminal-model.mjs`), WebGL 문맥 해제·PTY 출력 펌프(`main/pty-pump.cjs`), 오케스트레이션 한 화면·저장·복원(`renderer/agents/orchestrator.mjs`, `main/pipelines.cjs`), 앱 밖 `hermit` 명령과 상태 파이프(`main/status-pipe.cjs`) |
| #18 | CI 스모크의 8.3 짧은 경로 문제 |
| #19 | 유휴 자동 업데이트가 작업 세션만 세던 문제: 열린 터미널 전체·셸 명령·진행 중인 파이프라인(`busy`)과 main 실행 기록으로 판정 |
| #20 | 「Hermit ADE 종합 재분석 V2」를 코드와 대조해 나온 결함: 종료 우선 상태 판정, 프로젝트를 폴더로 묶기, 늦은 ACK, WebGL 내부 경로 감지, 대기열 요청 유실, 병렬 결과 반영 근거, 파이프라인 저장·복원 실패 알림, 검증 출력 끝 보존, 폴더 경로 정규화(`main/ipc/folder-key.cjs`) |
| #21 | #20에서 미룬 정책 2건: 이어받은 첫 요청 보내기/붙여 넣기만 설정, 외부 제어에서 에이전트 터미널은 따로 허용 |
| #23 | 재분석 V2 로드맵 Phase 1(실행·검증 안정화, 아래 "Phase 1" 참고) |
| #24 | Phase 1 실제 에이전트 확인에서 나온 결함: Codex가 긴 붙여 넣기를 받는 동안 보낸 Enter가 사라짐 → 화면에 다 들어간 표시를 확인한 뒤 보내기. 실제 확인 스크립트 `npm run agent:live` |
| #25 | 재분석 V2 로드맵 Phase 2(터미널 UI/UX, 아래 "Phase 2" 참고) |
| #26 | 재분석 V2 로드맵 Phase 3(Git·Worktree·리뷰, 아래 "Phase 3" 참고) |
| #27 | 재분석 V2 로드맵 Phase 4(협업·성능·구조, 아래 "Phase 4" 참고) |
| #28 | 결과 기록: 명령 줄이 터미널 폭에 꼭 맞으면 ConPTY가 줄바꿈 없이 출력을 잇고 xterm이 이어진 줄로 봐서 '출력만'에 프롬프트가 섞이던 것(#27 릴리스 CI의 9t 실패. 실패한 빌드도 버전 번호를 써서 0.1.37은 없다) |
| #29 | 재분석 V2 로드맵 Phase 5(선택 확장, 아래 "Phase 5" 참고) |
| #30 | Phase 5 뒤 `agent:live`(새 협업 장면)에서 나온 Codex 0.174 결함: 붙여 넣은 글의 줄바꿈('
')을 Enter로 세어 Codex 턴 시작을 일찍 남김 → Enter 하나만 센다(자동 제출 Enter도 같게 알린다). Codex가 답을 `output_text`·`task_complete`로 쓰고 첫 줄(session_meta)이 길어 답장·위임 반환이 빈 결과 → 기록 읽기 고침. 여러 줄 글을 Claude·Codex에 붙여 넣기 전에 bracketed paste 모드가 켜지길 기다림(켜기 전엔 줄바꿈이 Enter로 들어가 앞부분만 보내짐, 첫 요청은 모드가 켜진 뒤 보냄, 5초 안에 안 켜지면 클립보드로) |

- 코드 주석의 `설계 §N`(§3.x, §7.2, §14 등)과 `main/runs.cjs`가 가리키는 `terminal-workspace-implementation-plan.md`(2026-12-21 docs 정리로 삭제)는 **저장소에 없다**(PR #17의 설계 문서가 커밋되지 않음). 원본을 찾으면 그 이름으로 넣는다. 그 전까지 절 번호는 PR #17 본문의 단계 구분으로 읽는다.
- #20에서 미뤘던 정책 두 가지는 #21에서 이렇게 정했다.
  1. **첫 요청 자동 제출**: 이어받기(인계) 첫 요청은 설정(에이전트 탭 > 한도 소진 시 에이전트 이어받기 > 이어받은 에이전트의 첫 요청, 키 `hermit-initial-prompt-v1`)에서 '붙여 넣기만'(#23부터 기본, 붙여 넣고 초점만 옮김, 사용자가 Enter)과 '준비되면 보내기' 중 고른다. 파이프라인 단계는 사용자가 시작한 자동화이고 승인 게이트가 있으므로 설정과 무관하게 보낸다(`openTaskSession`의 `submit`).
  2. **외부 제어와 에이전트 터미널**: 토큰 파일(`status\connection.json`)은 같은 사용자의 프로세스면 읽을 수 있어(Windows에서 `mode: 0o600`은 효과 없음) 파일 권한으로는 막지 못한다. 대신 대상을 나눴다: 외부 제어를 켜도 에이전트 터미널(에이전트로 띄운 터미널, 또는 셸에서 에이전트 실행 기록이 열린 터미널)은 '에이전트 터미널도 허용'(기본 꺼짐, `hermit-status-control-agents-v1`)을 켜야 `input`·`close`를 받는다. 거절하면 `agent-pane` 오류. 판정 함수가 없으면 막는다(`main/status-pipe.cjs`). 셸 터미널은 앱 안 에이전트도 계속 제어할 수 있지만, 에이전트가 직접 셸 명령을 돌릴 수 있는 것과 같은 수준이라 그대로 둔다.

## 구조 메모 (다음 작업자가 알아야 할 것)

- **점진적 모듈 분리**: 기존 전역 스크립트(`renderer.js`, `panels.js`, `renderer/workspace/*.js` 등)는 그대로 두고, 새 기능은 번들러 없는 ES 모듈로 둔다. `renderer/core`(상태 저장·탭 탐색·테마 등), `renderer/chat`(승인 정책·마크다운), `renderer/git`(diff 해석, 커밋 상자, 리뷰 노트), `renderer/orchestration`, `renderer/ui`(확인 대화상자), `renderer/views`(화면). 모듈은 `window.<이름>`으로 기존 스크립트에 함수를 내보낸다. 순수 로직은 DOM에 의존하지 않게 두고 `node --test`에서 `import()`로 검증한다. 기존 스크립트에서 구역을 옮길 때는 (1) 그 구역을 다루는 스모크 시나리오를 먼저 더해 통과시키고 (2) 바깥에서 쓰는 이름만 `window`로 내보내며, 바깥이 읽던 `let` 상태는 읽기 함수로 바꾼다(`currentCommitState()`처럼). 모듈은 strict 모드이고 `workspace.js` 바로 뒤에 둔다.
- **main 쪽**: 도메인 모듈은 `main/*.cjs`, 에이전트 어댑터는 `main/adapters/`. **새 IPC는 `main.cjs`에 넣지 말고 `main/ipc/<이름>.cjs`로 더한다**(이름순으로 자동 등록, `main/ipc/index.cjs` 참고). 렌더러에서 받은 경로는 main에서 다시 작업 폴더 안인지 확인한다(`main/files.cjs`의 `inside` 등).
- **탭 모델**: 분할 영역(`.workspace-panel`) → `workArea`(`tabs`, `tabOrder`, `current`) → 탭. 작업 세션·셸 `tab.panes`(작업은 `tab.task`), 노트 `tab.icon === 'note'`, 미리보기 `'web'`, diff `tab.diffEntry`, 소스 `tab.sourceFile`, 현황판 `tab.agentsBoard`. 새 탭 종류는 `renderer/workspace/layout.js`의 `describeWorkTab`과 `workbench-tools.js`의 `restoreContentTab`에 같이 넣어야 재시작 후 남는다. 아이콘 `'note'`는 Markdown 노트 전용이라 다른 탭에 쓰지 않는다.
- **승인**: Codex는 `acceptForSession`을 서버가 기억하고, Claude 세션 허용은 Hermit이 작업별로 기억한다. 규칙은 `agent-approval-policy-v1`(전역·프로젝트별, 거부 우선).
- **화면 갱신**: `scheduleChat()`은 requestAnimationFrame으로 묶어 그린다. **사용자가 누른 동작의 결과는 `renderChat()`처럼 바로 그린다.** 창이 가려지면 rAF가 멈춰, 스모크 테스트에서 시간 초과로 드러난 적이 있다.
### Phase 1 (#23): 실행·검증 안정화

재분석 V2 PDF의 통합 로드맵을 따른다. 순서는 Phase 1(P0 안정화) → 2(터미널 UI/UX) → 3(Git·Worktree·리뷰) → 4(협업·구조) → 5(선택 확장)이고, Phase 하나가 PR 하나다.

- **자동 제출(FN-01·F04)**: `renderer/core/pty-bridge.mjs`는 붙여 넣은 뒤 고정 120ms로 Enter를 보내지 않는다. 붙여 넣은 다음 그 터미널에 출력이 오고, 화면(뷰포트)에 다 들어간 표지(글 끝 8자 또는 `[Pasted …]` 자리표시, `countPasteMarks`)가 붙여 넣기 전보다 많이 보이고, 250ms 멈추면(`submitDecision`) Enter를 보낸다(#24). 출력만 보면 안 된다: Codex는 Windows에서 긴 글을 한 글자씩 받으며 첫 글자만 그리고 다 받은 뒤 `[Pasted Content N chars]`로 묶는데(600자 0.6초, 4,000자 3.5초, 9,000자 7.8초), 그 사이 Enter는 사라진다. 4~30초(`submitTimeout`, 1,000자마다 1초) 안에 확인하지 못하거나 한글 조합 중(`pane.composing`)이거나 대상이 닫혔으면 보내지 않고 알린다(다시 보내지 않는다). 대상은 `panes`에 있는 바로 그 객체여야 한다. `pane.outputCount`는 `renderer.js`의 출력 수신에서 센다.
- **오케스트레이션(OR-06·07·09, 인계 근거)**: "이 단계 중단"(끊김 상태, 재개·다시 실행 가능, 늦게 온 완료·검증 결과는 버림)과 "전체 중단"(확인 후 aborted)을 나눴다. 작업 근거는 `main/ipc/work-evidence.cjs`(HEAD·브랜치·작업 트리 지문, 체크포인트와 같은 임시 인덱스 방식)로 남긴다: 검증 단계는 실행 직전 상태와 실행 중 변화를 `step.evidence`에, 파이프라인이 끝날 때 그 뒤 파일이 바뀌었으면 "이전 상태"로 표시한다. agent 단계는 시도마다 시작·끝 지문(`step.history`)을 남겨 재시도가 파일을 바꿨는지 본다. 병렬 고르기는 단계 시작 때 지문(`baseEvidence`)과 비교해 실제로 폴더가 바뀌었는지 확인하고, 후보 기준 커밋(`lane.base`)이 다르면 적는다.
- **복원 보호**: 턴 되돌리기는 `checkpoint-preview`로 다시 쓸·지울 파일과 이 폴더의 터미널을 먼저 보여 주고, 미리 본 지문을 `checkpoint-restore`에 넘겨 그 뒤 파일이 바뀌었으면 아무것도 쓰지 않는다. 되돌린 뒤 알림에서 직전 상태로 돌아갈 수 있다. worktree를 "변경을 버리고 정리"하면 지우기 전에 `refs/workbench/discarded/<이름>/<시각>`으로 백업한다(작업 체크포인트를 지워도 남는다).
- **성능 회귀 점검**: `npm run perf:regression`(`test/perf-regression.cjs`, 통과·실패 판정)이 셸 탭 50회 열고 닫기(남은 터미널·캔버스·셸, 힙 증가), 셸 4개 동시 출력 중 줄 유실·다른 셸 입력 응답, main 비정상 종료 뒤 셸 잔류를 본다. 장시간(1·4·8시간)은 `node test/perf-memory.cjs --soak <분>`으로 따로 돌린다.

### Phase 2 (#25): 터미널 UI/UX

- **상태 거르기·다음 실패(UI-L03)**: 왼쪽 목록 위 칩(전체·주의·실패·작업 중, 개수, `hermit-terminal-state-filter-v1`). 주의 = 입력 대기·실패·확인하지 않은 완료. 칩 줄 끝 단추와 `Ctrl+Shift+J`(거꾸로 `Ctrl+Alt+Shift+J`, 팔레트에도 있음)는 분할·탭 어디에 있든 실패 → 입력 대기 → 안 본 완료 순으로 다음 터미널로 간다(`terminal-model.mjs`의 `nextAttention`, 거르기·검색과 무관).
- **목록 부분 갱신(UI-L01)**: `tasksSidebar`는 줄을 새로 만들되 화면의 같은 줄(`data-terminal-row`·`data-pipeline-group`)과 `isEqualNode`로 같으면 화면 것을 그대로 두고, 바뀐 줄만 갈아 끼우며 순서가 다른 줄만 옮긴다(`syncSidebarRows`, 횟수는 `window.hermitSidebarStats`). 포커스·호버가 갱신 때마다 흔들리지 않는다. 줄의 단추 처리기는 처음 만든 줄의 것을 계속 쓰므로, 줄 단추가 쓰는 값은 화면에 보이는 값(같으면 같은 줄)이나 pane·tab·task 객체처럼 바뀌지 않는 것만 잡는다.
- **목록 키보드(UI-L05)**: 목록에서 위·아래·Home·End로 줄 사이를 옮기고 Enter로 연다.
- **활성 강조(UI-L04·T02·T10)**: 분할돼 있으면 지금 패널에 목록 줄(왼쪽 선)·탭(위 선)과 같은 색 테두리.
- **읽음 동기화(UI-B04)**: 터미널을 실제로 보면(패널 선택·탭 전환·창 포커스, `markPaneSeen` → `window.hermitSeePane`) 셸 결과뿐 아니라 작업·실행 기록의 '확인하지 않은 완료'도 함께 지운다. 예전에는 목록에서 고를 때만 지워 목록·탭·현황판이 어긋났다.
- **배치 되돌리기**: 배치 프리셋을 적용하면 이전 분할 모양·비율·패널별 탭 순서·앞 탭·포커스를 기억하고(`captureLayout`, 탭 객체 그대로라 PTY를 새로 띄우지 않음), 알림의 '되돌리기'나 팔레트 '배치 되돌리기'(`window.undoLayout`)로 돌린다. 그 사이 닫은 탭은 빼고 새로 연 탭은 포커스 패널에 둔다. 배치 저장은 기존 '현재 배치 저장'을 쓴다.
- **결과 복사·실패 범위(UI-R01·R03·R05)**: 결과 줄마다 복사 메뉴(명령만, 출력만(ANSI 제거), 전체 = 명령·상태·시각·폴더·출력 Markdown, `resultCopyText`). 결과 범위에 '실패'.
- **보낼 대상 표시(UI-R07·B05)**: '터미널에 붙여넣기' 단추(결과·diff, `data-paste-target`)에 지금 붙여 넣을 터미널 이름을 보인다(`ptyBridge.refreshTargetLabels`, 포커스·마우스 올림·붙여 넣기 때 갱신). 결과를 고르고 단추 한 번이면 붙여 넣어진다(3회 이내).
- **125%·150% 배율**: 9t 스모크가 창 CSS 크기 1024×680·853×567에서 페이지·목록·상태바 가로 넘침과 상태 칩 한 줄을 본다. 화면 흉내(Emulation)에는 제목 표시줄 너비(`env(titlebar-area-width)`)가 따라오지 않으므로 시험이 창 막대 너비를 "창 너비 − 창 단추 영역"으로 맞춘다.

### Phase 3 (#26): Git·Worktree·리뷰

- **검토 범위**: 변경 탭 위 '미커밋 | 기준 대비'(`renderer/views/review-scope.mjs`, `hermit-review-scope-v1`). 미커밋은 기존 스테이징·작업 트리 묶음 그대로이고, 기준 대비는 기준 브랜치(origin/HEAD, 없으면 main·master)와의 공통 조상 → 지금 작업 트리(커밋한 변경 + 미커밋 + 새 파일)다. 파일을 누르면 diff 탭이 `kind: 'base'`(기준 커밋 → 작업 트리, `review-diff`)로 열리고 재시작 뒤에도 복원된다. 아래 줄에 기준 커밋·HEAD·대상 폴더를 보인다. main 쪽은 `main/review-scope.cjs`(+ `main/ipc/review-scope.cjs`), 작업 트리는 체크포인트와 같은 임시 인덱스 방식이라 사용자 인덱스를 건드리지 않는다.
- **변경 지문·다시 검토**: 파일 지문 = 기준 쪽 blob + 작업 트리 쪽 blob 해시(`diff --raw`). 행의 ✓로 '검토함'을 표시하면 지문을 저장하고(`hermit-review-marks-v1`, 키 = worktree 경로·범위·기준·파일, 최대 4,000개), 그 뒤 파일이 바뀌면 '다시'로 바뀐다. 진행은 '검토 n/m · 다시 검토 k', '남은 것만'은 검토한 파일을 숨긴다. 조회(add -A)는 수백 ms라 진행 중에 또 불리면 끝난 뒤 한 번만 다시 돈다(매번 앞 조회를 버리면 감시 이벤트가 몰릴 때 결과가 반영되지 않았다).
- **검증 근거·유효성(검증 셀)**: 검토 머리줄 '검증 실행'은 실행 ID·worktree·브랜치·HEAD·작업 트리 지문을 남기고(툴팁, '검증 근거 복사'), 그 뒤 작업 트리가 바뀌면 '이전 코드 — 다시 실행 필요'로 표시한다(10초마다 지문 비교). 실패하면 알림과 메뉴의 '에이전트에 보내기'가 근거와 출력 끝 4,000자를 그 작업의 에이전트 터미널에 붙여 넣는다. '같은 worktree에서 PowerShell 열기'로 에이전트와 같은 폴더의 셸을 연다. 결과 비교의 '모든 작업에서 실행'도 같은 근거를 남긴다.
- **worktree 준비 단계**: `worktree-readiness`가 브랜치(·원본 브랜치와의 기준 커밋)·Worktree·정션(맨 위 링크, 끊김, `node_modules`를 공유하면 lockfile이 원본과 같은지)·환경(원본에만 있는 `.env*`, example·sample·template 제외)을 ok·warn·none으로 돌려준다. worktree 작업이면 검토 머리줄에 단계 줄로 보이고(30초 캐시, 메뉴에서 다시 확인), 만든 직후 경고가 있으면 알린다.
- **후보 비교 기준**: 결과 비교의 각 후보 머리에 기준(시작) 커밋을 보이고, 후보끼리 다르면 '같은 조건의 비교가 아닙니다'로 경고한다.
- 하지 않은 것: PR 상세를 가운데 탭으로 여는 것(지금은 오른쪽 PR 탭과 GitHub), 복원 방식(파일만·대화만·둘 다) 구분, 턴 중 관찰된 변경·커밋 단위 범위, worktree 정리와 탭 닫기 분리 화면. 9u 스모크가 두 worktree에서 범위·표시 분리, 기준 대비 diff, 준비 상태, 비교 기준 경고를 본다.

### Phase 4 (#27): 협업·성능·구조

- **전달 확인(OR-03·F12)**: `renderer/agents/deliveries.mjs`. 인계·위임·결과 반환·검증 실패·PR 피드백을 보낼 때 기록하고(`hermit-deliveries-v1`, 최근 200건), 실행 기록(run-update)만 보고 전달됨 → 확인됨(대상이 **전달 뒤 시작한** 턴, `turnStartedAt`) → 실행됨/실행 실패(확인된 그 턴이 끝남)로 올린다. 화면 글로 추측하지 않는다. 끝난 실행에는 시작 시각이 없으므로 끝남은 확인됨에서만 센다. 터미널 ID는 그 실행 동안만이라 재시작 뒤에는 작업 ID로만 맞춘다. 검토 머리줄에 가장 최근 전달 한 줄, 메뉴 '전달 기록'에 단계별 시각.
- **동적 위임(OR-01·F11)**: `renderer/agents/delegate.mjs`. 머리줄 메뉴 '다른 에이전트에 위임…' → 받을 에이전트와 계약 칸(목표·대상 파일·제약·검증) → 같은 폴더에 새 작업 세션(`task.delegateOf`, `createPipelineTaskSession`의 `submit`으로 '첫 요청' 설정을 따름). 첫 요청 끝에 인계 형식(`contractRequest`)을 붙인다. 위임받은 작업 메뉴의 '결과를 원래 작업에 전달'은 그 세션 기록의 마지막 답(`handoff-context`)에서 인계 칸을 읽어 원래 작업 터미널에 붙여 넣는다(답을 읽지 못하면 보내지 않음). DAG 편집기는 만들지 않았다.
- **실행 타임라인(OR-14·F20)**: `orchestrator.mjs`의 `notify`가 직전 상태(`stateOf`)와 비교해 단계 시작·완료·실패·고르기·승인 대기·끊김·중단을 `run.events`(최근 80, 저장·복원됨)로 남긴다(`diffEvents`, 단계 코드마다 기록 호출을 넣지 않음). 오케스트레이션 화면 실행 카드의 '타임라인'에 시각·시작부터 지난 시간·단계 걸린 시간.
- **외부 읽기 조회·터미널별 권한(OR-13·F18·F19)**: `hermit pipelines`, `hermit pipeline <ID 앞부분> [-Json]`(상태 파이프 `pipeline` op, status와 같은 읽기 권한, 진행 중 전부 + 최근 끝난 5개, 단계·최근 사건 15개). 외부 제어를 켜면 터미널 메뉴에 '이 터미널 외부 제어 허용/차단/기본'(실행 동안만, main의 `statusPaneRules`): 허용은 에이전트 터미널이어도 받고, 차단은 늘 `pane-denied`.
- **한도 의미(UI-U02·U03·U06)**: 사용량 상세에 출처(Codex app-server·Claude OAuth 공식 값, agy /usage 또는 소진 감지)와 표시 방향(남음/사용, 모든 에이전트 같음)을 적고, 15분 넘은 조회 값은 상태바에서 흐리게·툴팁에 '몇 분 전 조회'. Claude 로컬 토큰은 '이 PC 기록, 한도와 별개'로 표기.
- **다국어 출력 무결성(PF-06)**: `npm run perf:regression`에 multibyte 장면(셸 2개 × 8,000줄, 한글·이모지 서로게이트 쌍·ANSI 색). 출력 펌프가 문자열 길이로 잘라도 글자가 깨지거나 줄이 빠지지 않는지 본다. 측정할 때 ConPTY가 공백을 커서 전진(`ESC[nC`)으로 보내므로 공백으로 되돌리고 OSC(창 제목)도 지운다(처음엔 이를 깨짐으로 잘못 셌다).
- **대형 모듈 분리(F17)**: 결과 비교(`openCompare`, 163줄)를 `renderer/views/compare.mjs`로 옮겼다(`window.openCompare`). `workspace.js`는 2,768줄.
- 하지 않은 것: Provider 계약 분리(F16), 공통 작업 컨텍스트(OR-04), 장시간 soak와 WebGL 100회(기존 `--cycles 100`으로 가능), 실제 에이전트로 전달 확인·위임 왕복(가짜 실행 기록과 없는 CLI로만 확인, `agent:live`에 장면 없음). 9v 스모크가 전달 확인·터미널별 권한·위임·타임라인·`hermit pipeline`을 본다.

### Phase 5 (#29): 선택 확장

사용자가 고른 넷(CLI 진단, 배치·프리셋 공유, 리뷰 산출물, 에이전트 간 메시지)만 넣었다. ACP 단일 Provider 실험과 지속 PTY 호스트 PoC는 로드맵의 보류 판단(새 프로세스·프로토콜, 필요성 미확인)대로 하지 않았다.

- **CLI 진단**: `main/agent-diagnose.cjs`(`agent-diagnose` IPC). 에이전트마다 실행 파일과 찾은 곳(PATH/알려진 설치 위치/프로필), 버전, 로그인 확인 방법과 결과(Claude `auth status`, Codex `auth.json`·`OPENAI_API_KEY`, agy는 확인 명령 없음), 상태 알림 연결 방식(Claude `--settings`, Codex `-c notify`, agy hooks.json), 대화 재개 방식. 판정은 경로 오류(프로필·직접 고른 실행 파일이 없거나 실행 안 됨) → 설치 안 됨 → 훅 미연결(파이프 없음, agy 묶음 없음) → 훅 미수신(이번 실행에서 2번 이상 돌렸는데 알림 0번) → 로그인 필요 → 정상. 이번 실행의 실행·알림 횟수는 렌더러(`settings-hub.mjs`)가 센다. 설정 › 지침 & MCP의 '에이전트 CLI 진단'(줄을 펼치면 세부).
- **배치 프리셋**: 2행·3열·3×2·왼쪽 큰 1+오른쪽 3을 더했다(`panels.js` `presetTree`가 칸 수에 맞춰 줄인다). 팔레트 항목은 `layoutPresets`에서 만든다.
- **프리셋 공유(F21)**: `renderer/core/preset-bundle.mjs`(묶음 만들기·검사·합치기), `renderer/views/preset-share.mjs`, `main/ipc/presets.cjs`(파일 고르기·읽기·쓰기, 1MB). 파이프라인 프리셋·역할, 저장된 터미널 배치, 사용자 터미널 프로필. 내보낼 때 프로필 환경 변수는 뺀다(개수를 묶음에 적음). 가져오기는 개수와 가져오는 프로필의 실행 파일을 확인창에 보이고, 같은 ID·같은 폴더는 가져온 것으로 바꾼다. 설정 › 작업공간의 '프리셋 공유', 팔레트 '프리셋 내보내기/가져오기'.
- **리뷰 산출물**: `main/artifacts.cjs`(`userData/artifacts`, 색인 `index.json`), `renderer/views/artifacts.mjs`. 머리줄 검증 실행이 로그를, 미리보기 탭 스크린샷이 고른 작업의 캡처를 그때의 작업 트리 지문·HEAD와 함께 남긴다. 한도 30일·작업당 40개·전체 300개·200MB(넘으면 오래된 것부터), 로그 256KB, 캡처는 첨부 폴더의 PNG만. 머리줄 메뉴 '리뷰 산출물'이 코드 상태별로 묶고, 캡처를 열면 앞 코드 상태의 캡처를 '수정 전'으로 나란히 보인다.
- **에이전트 간 메시지(F23)**: `renderer/agents/messages.mjs`(`hermit-messages-v1`, 300건). 머리줄 메뉴 '다른 작업에 메시지…' → 받을 작업의 에이전트 터미널에 붙여 넣기만 한다(Enter는 사용자). 전달 기록 종류 message·reply. 답을 바란 메시지는 받은 쪽 전달이 실행됨(전달 뒤 시작한 턴이 끝남)이 되면 '받은 메시지에 답장'이 그 턴의 마지막 답(`handoff-context`)을 보낸 작업에 붙여 넣는다(답을 읽지 못하면 보내지 않음). '메시지 기록'에 단계와 답장 여부.
- 하지 않은 것: ACP 실험, 지속 PTY 호스트 PoC, 실제 에이전트로 메시지 답장 왕복(9w는 실제 agent-hook.ps1로 턴 시작·끝을 흉내 내고 답이 없으면 보내지 않는 것까지), 프리셋 내보내기의 저장 대화상자(스모크는 가져오기만), 오케스트레이터 검증 단계의 산출물 보존. 성능 회귀 시험은 출력 경로를 건드리지 않아 다시 돌리지 않았다.

- **Claude 모델**: 고정 별칭 목록을 쓰지 않는다. CLI 초기화 응답의 값을 그대로 보내야 `[1m]` 같은 옵션이 보존된다.

## 꾸미기 2차 분석: 얇은 맨 위 줄·면 세트·룩 프리셋·미니맵 (2026-12-18)

`hermit-ui-ricing-analysis.md`(2026-12-21 docs 정리로 삭제) 7장(2차 분석)과 1차의 남은 항목 다섯을 한 PR로 반영했다. 정책은 모두 추천안으로 정했다.

- **맨 위 줄 높이.** 사용자 요청("맨 위 헤더를 얇게"). 브랜드·작업 탭 줄·창 단추 줄이 UI 밀도를 따른다: 컴팩트 32 · 기본 36 · 여유 44px(`shell.css`의 `--header-h`·`--tabbar-h`·`--header-btn`). Windows 창 단추(`titleBarOverlay`)는 `ricing.mjs`의 `headerHeight()`가 화면 배율을 곱해 넘긴다(처음 창은 `main.cjs` 36px, IPC 허용 24~64). 다른 파일에 남아 있던 옛 높이(`styles.css`·`ricing.css` 34/32px, `workspace-v4.css` 44px)와 안 쓰는 `--shell-*` 토큰을 지웠다. C3의 '44px 유지'는 이 결정으로 바뀌었다.
- **면 세트(C1 나머지).** `hermit-ricing-v1`의 `surface`: 스킴 따르기(기본, 예전 `syncChrome` 켬) · 차콜 · 블랙 · 슬레이트 · 웜. `<html data-surface>`로 달고 값은 `tokens.css`. 예전 저장값·테마 묶음의 `syncChrome: false`는 차콜로, `update({ syncChrome })`도 면 세트로 옮긴다. 창 단추 줄 색은 지금 면 토큰을 읽는다.
- **옛 값 걷어내기(C1 나머지).** `styles.css`의 면·글자·선 14개(`--background`·`--card`·`--border` 등)를 지웠다. 어둡게는 원래 `tokens.css` 매핑이 늘 덮었고, 밝게(동기화 아님)에도 같은 매핑을 더했다. 밝게 흐린 글자 `--ink-muted`를 `#66666f`로(면 세트 네 단 위 4.5:1 이상, 예전 `#71717a`는 4.1~4.4).
- **터미널 실시간 미리보기(C2 나머지).** 외관 탭 '터미널 미리보기' 카드. 진짜 xterm 하나에 지금 스킴·글꼴·커서·프롬프트·강조색으로 몇 줄을 쓴다(`renderer/core/terminal-preview.mjs`). 다시 그릴 때는 `reset()` 대신 `ESC c`를 글 앞에 붙인다(쓰기가 줄을 서서 두 벌이 겹쳤다).
- **룩 프리셋(C5 나머지).** 진주·그래파이트·오션 나이트·포레스트·선셋 레트로·로즈(`renderer/core/look-presets.mjs`). 색 세트·면 세트·스킴·프롬프트·배너·상태줄을 한 번에 바꾸고 알림에서 되돌린다. 스킴과 색 세트의 짝은 프리셋에서만 맞춘다(색 세트만 바꾸면 스킴은 그대로).
- **분할 미니맵 카드(C4 나머지).** 화면이 패널 2개 이상으로 나뉘어 있으면 사이드바 터미널 줄에 마우스를 올리거나(0.32초) 키보드로 포커스할 때 옆에 패널 배치 그림이 뜬다(`renderer/views/split-minimap.mjs`, 계산은 `renderer/core/split-minimap.mjs`). 그 터미널의 칸은 강조색, 칸마다 지금 탭 상태 색, 작업 중이면 가장자리 빛(움직임 설정·OS 움직임 줄이기를 따름). 칸을 누르면 그 패널로 간다. Hermit의 분할은 탭 안이 아니라 패널 단위라 패널 배치를 그린다.
- **숨긴 단추 정리.** 숨긴 '트리'(`#toggle-space-view`)를 지우고 트리 ↔ 우선순위 보기는 명령 팔레트('사이드바: 트리 보기 ↔ 우선순위 보기')로 옮겼다(숨긴 단추가 유일한 길이었다). 에이전트·셸 보기에서 두 개 보이던 폴더 추가는 `#nav-add-space` 하나로, 동작은 `addProjectFolder()`.
- **2차 분석 결함.** 설정 창의 '실행 서비스(실험)' 묶음이 탭 묶음 위에 남아 창 높이의 3분의 1을 차지하던 것을 작업공간 탭으로 옮겼다. 내보내기·가져오기 단추를 왼쪽에 모았다(가져오기가 가운데 떴다). '패인 간격 (Pane Gaps)'·'디밍'·'Custom'을 우리말로. 좁은 패널(1280px 창 세 칸)에서 상태 칩이 줄지 않아 ⋯ 메뉴가 잘리던 것을 고쳤다. git 저장소가 아닌 폴더의 뜻 없는 '—' 줄을 지웠다. 터미널 여백 칸(`.pane-screen`)이 패널 면 색이라 둘레에 한 단 다른 테가 보이던 것을 xterm 바탕과 맞췄다.
- 시험: `test/ui-ricing-round2.test.cjs`, `test/ui-panel-header.test.cjs`(밀도별 높이), `test/styles.test.cjs`(대비를 tokens.css 기준으로).
- 남은 것: 없음(1차 분석의 C1~C7과 2차 분석 결함 모두 반영). '패인'은 한 탭 안의 터미널 칸, '패널'은 탭 묶음이라 두 낱말을 그대로 둔다.

## 오래 실패하던 전체 스모크 34개 정리 (2026-12-17)

CI·릴리스는 핵심 시나리오 몇 개만 돌리고, 130개 전체는 수동 `smoke-full.yml`에서만 돈다. 그래서 전체에서 34개가 실패한 채 남아 있었다(CI 전체 실행 49943256461도 87에서 실패). 하나씩 따로 돌려 이어진 실패와 진짜 실패를 가린 뒤 모두 고쳤다.

- **제품 결함(고침)**
  - **움직임 줄이기에서 배치가 1~2프레임 늦음(근본 원인).** `primitives.css`의 `prefers-reduced-motion` 규칙이 모든 요소에 `transition-duration: 0.01ms`를 걸었다. 전환이 없던 요소까지 `all` 전환이 생겨, 스타일을 바꾼 직후 크기·위치를 옛 값으로 읽었다. OS의 '애니메이션 효과 끄기'를 켠 사용자도 같다. 이제 `0s`다. 이것으로 87(사용량 팝오버 위치), zz-control-visibility가 풀렸다.
  - PDF 확대(`pdf-view.mjs`): 쪽 크기를 바꾼 뒤 배치가 반영되면 스크롤을 맞추고, 그 전에는 현재 쪽을 다시 재지 않는다(100%·확대 뒤 9쪽 → 5쪽으로 튀던 것).
  - 그림 보기(`media-view.mjs`): 끌어서 옮길 수 있는지(`data-pannable`)를 ResizeObserver로 다시 잰다.
  - 변경 목록(`workspace.js`): 변경 목록에서 연 diff 탭이 앞에 와도 검토 주인을 바꾸지 않는다. 바꾸면 검토 상태가 지워져 방금 연 파일의 선택 표시가 사라졌다(9e).
  - 검토 폴더 기록(`workspace.js` `refreshGit`): 노트 탭을 닫는 순간 선택 정보가 늦어 검토 폴더가 null로 기록되면, 다음 포커스 확인에서 폴더가 바뀐 것으로 보아 검토 상태를 지웠다(9d 뒤 9e). 그릴 폴더와 기록이 다르면 먼저 `resetGit`으로 맞춘다.
  - 비교 범위(`review-scope.mjs`): 거부된 참조·저장소 아님도 정보 줄에 `data-error`를 단다(fi).
  - 엿보기 카드(`peek-card.mjs`·`approval-dock.mjs`): 이미 바뀐 요청이라 거른 결정 뒤에도 카드를 닫는다(`onSettled`). Phase 7에서 보냈을 때만 닫게 바뀌어 옛 요청이 화면에 남았다(9zb).
- **의도한 화면 변경에 맞춘 시험**: 오른쪽 탭 7칸(실행·활동, Phase 2~3), v4 상태 칩 26px·상태 배지 13px·실행 줄 40px, 탭 줄 높이 `--subbar-h`, 좁아도 탭 이름 보임, 줄 이름 = 탭 이름(Phase 7), 채팅 탭 말풍선 배지 없음, 머리줄 개수는 `data-terminal-count`, 결과 카드 두 줄, 줄 아이콘으로 에이전트 판별, 모델 팝오버의 '적용' 단추, 숨긴 '기본' 추론 단추 제외, 몇 곳의 포커스·배치 기다림.
- `HERMIT_SMOKE_KEEP_GOING=1`: 실패해도 다음 시나리오로 가고, 끝에 실패가 있으면 실패로 끝난다.
- 화면 시험이 실패하거나 멈추면(모든 실행 방식): `SMOKE-RUN`/`SMOKE-OK`로 어디까지 갔는지, `SMOKE-FAIL 이름 ::`으로 먼저 난 오류를, `정리 중 오류`로 `finally`에서 난 오류를 적는다. DevTools 명령이 25초를 넘기면 `SMOKE-STALL`에 메인 프로세스가 살아 있는지·DevTools에 답하는지·CPU·메인 스레드의 대기와 앱의 마지막 stderr·`hermit.log`를 남긴다. 경로와 비밀 값은 가린다(`test/smoke-trace.cjs`). 실제로 멈춘 앱으로 보는 확인은 `node test/smoke-stall-check.cjs`(1분 반, `npm test`에는 없음).
- 앞 시나리오에 따라 갈리던 것: zz-model-note는 이 PC Claude CLI의 기능 진단(추론 지원 '미확인')을 타지 않게 기능 캐시를 정해 두고, 9z1은 픽스처 터미널이 오래 돌면 'missing'이 되므로 그 단계에서만 실행 중으로 둔다.
- tg7-service-recovery는 전체 실행에서 한 번 실패했지만 따로 돌리면 통과했다.

## 꾸미기 분석 C3: 패널 머리 한 줄 기본 (2026-12-17)

- 사용자 결정: 한 줄을 기본으로, 높이는 44px 유지(맨 위 바와 y=44 선 맞춤), 폴더·브랜치는 탭 줄의 브랜치 칩, 분할 진입점은 맨 위 바의 분할 단추를 뺀다.
- `ricing.mjs`: `contextBar` 기본값을 `collapsed`로 바꿨다. PR 3(0.1.82~0.1.86)은 기본이 `full`이라 모두의 저장값에 `full`이 들어 있다. 그래서 `contextBarSet`(사용자가 직접 골랐는지)이 참일 때만 `full`을 남긴다. `update()`로 `contextBar`를 바꾸면 고른 것으로 친다.
- `workspace-context.mjs`: 한 줄이면 브랜치(`.context-branch`)와 도구 묶음을 탭 줄의 ⋯ 앞으로 옮긴다. 두 줄이면 경로 줄로 돌려놓는다. 브랜치 칩은 표시만 한다(누르면 열리는 메뉴는 없다). 탭 줄이 720px보다 좁으면 칩부터 숨긴다.
- 맨 위 바의 `#window-split-right`·`#window-split-down`을 뺐다. 분할은 패널 도구의 '분할'(그 패널 기준), 탭 줄 ⋯ 메뉴, Ctrl+Shift+D·E로 한다.
- 설정 이름: '패널 경로 줄(펼침/접기)' → '패널 머리(한 줄/두 줄)'.
- 시험: `test/ui-panel-header.test.cjs`.

## 꾸미기 분석 C7: 테마 공유와 외부 스킴 가져오기 (2026-12-17)

- 사용자 결정: 담을 범위는 꾸미기 전부 + 터미널 모양, 전달은 파일·클립보드 둘 다, 가져오면 바로 적용하고 알림의 '되돌리기'로 돌린다, 스킴 확장은 Windows Terminal 스킴 가져오기.
- `renderer/core/theme-bundle.mjs`(순수 함수): `buildTheme`·`parseTheme`. 형식은 `{ format: 'hermit-theme', version: 1, name, ricing, terminal, schemes? }`.
  - `terminal`에는 `themeTerminalKeys`(스킴·덮어쓴 색·글꼴·크기·줄 간격·자간·굵기·커서·여백·스크롤바·대비 보정·강조색 커서)만 담는다. 스크롤백·복사·벨·WebGL 같은 동작 설정은 받는 쪽 것을 둔다.
  - 지금 스킴이 사용자 스킴이면 `schemes`에 정의를 함께 담는다. 가져올 때 정의가 없는 사용자 스킴을 가리키면 앱 테마를 따르고 알림에 적는다.
  - 덮어쓴 색은 합치지 않고 묶음 것으로 바꾼다. 그래서 터미널 설정에 `replace()`(통째로 바꾸기)를 더했다. 되돌리기도 이것을 쓴다.
- 사용자 스킴(`renderer/core/terminal-schemes.mjs`): ID는 `custom-…`이고, 터미널 설정(`hermit-terminal-config-v1`)의 `customSchemes`에 함께 저장한다. 30개까지 두며, 넘으면 오래된 것부터 뺀다. 터미널 설정 초기화로는 지워지지 않는다.
  - `setCustomSchemes`가 내장 `schemes` 표에 사용자 스킴을 더하므로, 스킴 고르기 화면·프로필·크롬 동기화가 따로 고치지 않아도 사용자 스킴을 본다.
  - 프로필이 사용자 스킴을 쓰려면 터미널 설정이 프로필보다 먼저 불러와져야 한다. 지금은 그 순서를 따로 보장하지 않는다.
  - `parseWindowsTerminalSchemes`: 스킴 하나·배열·settings.json 전체(// 주석 포함)를 받는다. purple→magenta, cursorColor→cursor로 옮기고, 이름이 같으면 같은 ID라 다시 가져오면 바뀐다.
- 화면: 외관 › 터미널 색상표에 '스킴 가져오기…'·'이 사용자 스킴 지우기', 꾸미기 카드 아래에 '테마 공유' 카드(파일로 저장·파일 열기·복사·붙여넣기). 파일은 `main/ipc/presets.cjs`의 `theme-export`·`theme-import`(256KB까지).
- 시험: `test/ui-theme-share.test.cjs`, 스모크 `zzz-ui-theme-share.cjs`.
- 한 번 본 들쭉날쭉한 실패: `zzz-ui-terminal-fonts`가 `atPrompt` 직후 '❯' 줄을 못 찾고 한 번 실패했다(그 뒤 세 번 통과). 프롬프트 신호(OSC)가 프롬프트 글자보다 먼저 닿는 경쟁으로 보인다.

## 릴리스 CI의 들쭉날쭉한 스모크 실패 정리 (2026-12-17)

릴리스 0.1.81·0.1.82·0.1.84가 첫 시도에서 스모크로 실패하고 다시 돌리면 통과했다. 원인은 모두 시험 쪽 경쟁이었다(제품 코드는 그대로).

- `11-terminal-webgl`: 셸이 뜨자마자(`running`) 터미널에 직접 글을 썼다. 셸의 첫 출력(ConPTY의 화면 지우기와 프롬프트)이 그 뒤에 닿으면 쓴 글이 지워져 45초를 기다리다 실패했다. 새 셸에 곧바로 글을 쓰면 4번 중 4번 지워지는 것을 실험으로 확인했다. 이제 `atPrompt`를 기다린 뒤 쓴다.
- `t11-scroll-restore` 탭 12개 단계: 읽던 위치가 있는 탭은 fitPane이 WebGL이 붙기를 기다리지 않고 DOM 칸 폭으로 먼저 맞추고 `webglParked`를 내린다. 약 160ms 뒤 WebGL이 붙어 다시 맞추는데, 시험은 `webglParked`만 보고 그 전에 열 수를 쟀다. 두 렌더러의 칸 폭이 다르면 25↔26으로 어긋났다. `10-shell-profiles` 뒤에 돌리면 이 PC에서 3번 중 3번 실패했고, 고친 뒤 3번 모두 통과했다. 이제 WebGL이 실제로 붙을 때까지 기다린다.
- `t11-scroll-restore` 이동 단계(CI에서 edge 800→780): 이 PC에서는 재현하지 못했다. 같은 경쟁(셸 첫 출력이 이동 도중에 닿음)으로 보고, 프롬프트가 뜬 뒤에 2,000줄을 쓰게 했다. 다시 나면 이 가설이 틀린 것이다.
- `tg2-daily-flow` 링크 클릭(2026-12-18, 0.1.92 첫 시도): 링크 Ctrl+클릭이 세 번 모두 열리지 않았고 다시 돌리면 통과했다. 지난 릴리스 25번에서는 늘 첫 시도에 열렸다. 이 PC에서는 CPU 6배 느리게, 0.12초마다 다시 그리기를 일으켜도 재현하지 못해 원인은 확정하지 못했다. xterm은 누르는 순간 마우스 아래 링크를 이미 알아봤을 때만 열고, 알아보기는 마우스가 다른 칸으로 옮길 때 돈다. 그래서 시험이 링크 밖에서 들어오게 옮기고 링크 표시(`xterm-cursor-pointer`)가 붙을 때까지(최대 5초) 기다린 뒤 누르게 했다. 또 못 열면 시도마다 링크 줄이 남았는지·알아봤는지·렌더러·칸 크기·마우스 아래 요소를 실패 메시지에 싣는다. 다시 나면 그 기록으로 원인을 가린다.
- `t09-git-layout` 1024×620(2026-12-18, 맨 위 줄을 36px로 줄인 뒤): 변경 보기가 '남는 높이 350px 미만이면 좁은 모드'라는 어림값만 봐서, CI 글꼴로는 남는 높이가 350을 넘어 넓은 모드로 남고 커밋 상자가 상태줄 아래로 11px 밀렸다(제품 결함). 이제 넓은 모양을 실제로 놓아 보고 커밋 상자가 보기 밖으로 밀리면 좁은 모드로 바꾼다(`workspace.js` 변경 보기 `fit`). 기준을 250으로 낮춰 CI 조건을 흉내 내면 옛 코드는 같은 11px로 실패하고 새 코드는 통과한다.
- `t11-scroll-restore` 복원 단계(같은 날 한 번, 지난 릴리스 40번 중 1번): 쓰기 콜백·그리기를 기다리는 평가 하나가 25초 동안 답이 없어 어디서 멈췄는지 남지 않았다. 이 PC에서는 CPU 6배 느리게도 재현하지 못했고, 닫힌 터미널에 써도 콜백은 온다(가설 하나 제외). 다른 릴리스에서도 화면 크기 명령조차 25초 답이 없던 적이 있어 CI 기계가 잠깐 멈추는 것으로 본다. 이제 기다림마다 상한(쓰기 5초·그리기 1.5초·상태 2.5초, 합 21초)을 두고 넘으면 그 이름과 터미널 상태를 `T11 restore waits`로 남긴다. 새 출력 단추·맨 아래 복귀는 두 프레임 뒤 한 번 보지 않고 될 때까지 본다. 쓰기 콜백을 일부러 막아도 멈추지 않고 `write300`·`write50`을 남기는 것을 확인했다.
- 남은 점: 새 터미널에 셸 출력 전에 쓴 내용이 지워지는 것은 제품에서도 같다. 앱이 셸 시작 전에 터미널에 직접 쓰는 곳이 있으면 같은 일이 생긴다.

## 꾸미기 분석 C6: 글자 크기 단계 정리 (2026-12-17)

- CSS(`styles.css`, `renderer/styles/*.css`)의 `font-size`와 `font` 단축 표기에 숫자로 쓴 글자 크기 395곳을 토큰으로 바꿨다. 토큰은 `--text-xl` 20, `--text-lg` 16(새로 추가), `--text-base` 14, `--text-sm` 13, `--text-xs` 12, `--text-2xs` 11, `--text-3xs` 10px다.
- 바꾸는 규칙(사용자 결정): 반 단계는 한 단 위로(10.5→11, 11.5→12, 12.5→13, 13.5→14), 9·9.5px는 10px, 15·16px는 16px, 18~22px는 20px. 메모 마크다운 제목은 단계가 겹치지 않게 h1 20 / h2 16 / h3 14로 따로 맞췄다. `font` 단축 표기의 줄 높이(`/18px`)는 건드리지 않았다.
- `test/ui-type-scale.test.cjs`가 숫자로 직접 쓴 글자 크기가 다시 생기면 실패한다(`var(--text-xs, 12px)` 같은 대체값은 허용). JS가 인라인으로 넣는 글자 크기는 대상이 아니다.

## 꾸미기 분석 PR 4: 터미널 글꼴·대비·커서·소라 프롬프트·배너 (2026-12-17)

`hermit-ui-ricing-analysis.md`(2026-12-21 docs 정리로 삭제) 5장의 P6·P7·P9(추천안으로 결정)와 C5 일부를 반영했다.

- **글꼴 번들.** `assets/fonts/`에 D2Coding 보통·굵게(naver/d2codingfont VER1.4.0, OFL)와 Symbols Nerd Font Mono(ryanoasis/nerd-fonts v3.5.1, MIT)를 woff2로 넣었다(합 4.2MB). `styles.css`의 `@font-face`는 `local()`을 먼저 써서 설치본이 있으면 그것을 쓴다. 터미널 기본 목록은 Meslo → Cascadia → Consolas → Symbols Nerd Font Mono이고, 한글은 `fontStack`이 D2Coding을 붙인다. 웹 글꼴이 늦게 오면 `terminal-config.mjs`가 글자 칸을 다시 잰다.
- **터미널 옵션.** 대비 보정 `contrastBoost`(기본 켬 → `minimumContrastRatio` 4.5), 강조색 커서 `accentCursor`(기본 켬, 커서 색을 직접 덮어쓰면 그것이 먼저), 기본 줄 간격 1.0 → 1.1. 터미널 둘레(`.terminal-tab`) 바탕을 xterm 바탕과 같게 칠해 여백 이음새를 없앴다. 터미널 설정 화면에 두 항목을 더했다. 저장된 설정이 있는 사용자는 저장된 줄 간격을 그대로 쓴다.
- **소라 프롬프트.** 새 기본 `sora`다(`ricing.mjs`, `window-chrome.cjs`, `prompt.ps1`). 렌더러가 색 세트 `--accent-1`, `--accent-2`를 `prompt-theme-set`으로 넘기면 메인이 `HERMIT_PROMPT_ACCENT='r;g;b|r;g;b'`로 새 터미널 환경에 넣는다. 경로는 굵은 첫 단, 브랜치는 둘째 단과 브랜치 글리프(U+E0A0), 실패하면 화살표만 빨강. 값이 없으면 ANSI 청록·자홍으로 그린다. 기존 hermit·powerline·compact·profile은 그대로다.
- **배너.** 빈 패널 ASCII 배너 글자를 색 세트 그라데이션으로 칠한다(`.welcome-ascii-art`).
- 시험: `test/ui-terminal-fonts.test.cjs`, 실제 창 `test/smoke/zzz-ui-terminal-fonts.cjs`(글꼴 로드, 옵션, 소라 프롬프트 truecolor 색, 끄기).
- 남은 것: 시작 룩 프리셋, 기본 스킴을 색 세트와 짝 맞추기(C5 나머지), C6·C7.

## 꾸미기 분석 PR 3: 패널 머리·포커스 패널·사이드바·상태 움직임 (2026-12-17)

`hermit-ui-ricing-analysis.md`(2026-12-21 docs 정리로 삭제) 5장의 P4·P8(추천안으로 결정)과 C4 일부를 반영했다.

- **경로 줄.** 두 번째 줄(`--subbar-h`)을 40px에서 32px로 줄였다. 왼쪽 검색, 가운데 경로 줄, 오른쪽 도크 탭이 같은 값을 써서 아래 선이 이어진다. 터미널 위 크롬은 92px에서 84px이 된다. 활성 탭 제목에 같은 폴더 이름이 보이면 경로 줄의 폴더는 숨긴다(`workspace-context.mjs`). 꾸미기 설정 `contextBar`(`full`/`collapsed`)로 접으면 경로 줄을 숨기고 도구 묶음을 탭 줄 ⋯ 앞으로 옮긴다. 좁은 패널에서는 분할·집중·검색(⋯ 메뉴에도 있음)부터 빠지고, 400px 아래에서는 터미널/채팅 전환만 남는다.
- **포커스 패널.** 나뉜 화면에서만 포커스 패널 위 가장자리에 2px 강조선(`::before`)과 옅은 강조 둘레 선을 둔다(`ricing.css`).
- **사이드바.** 현재 줄은 옅은 강조 채움과 왼쪽 막대 한 겹이다(카드·진한 테두리·그림자 제거). 줄 아이콘은 셸 프로필 탭 색, 없으면 그 폴더나 위 폴더 Space 색을 받는다(`sidebar-row.mjs`의 `rowTint`). 줄 글자 크기는 13/12/11px로 맞췄다.
- **상태 움직임.** 꾸미기 설정 `motion`(`on`/`off`, 기본 on)이다. 작업 중 줄 상태 글자를 훑는 빛, 현재 줄이 승인 대기면 막대 맥박, 안 본 완료 점 두 번 맥박, 메뉴 열림을 넣었다. 모두 `prefers-reduced-motion: no-preference` 안에 있어 Windows '애니메이션 효과 끄기'를 따른다. 이 PC는 그 설정이 켜져 있어 움직임이 보이지 않는다.
- 시험: `test/ui-panel-sidebar.test.cjs`, 실제 창 `test/smoke/zzz-ui-panel-sidebar.cjs`.
- 남은 것: 패널 머리를 한 줄로 합치기(C3), 분할 미니맵 카드(C4 나머지), PR 4.

## 꾸미기 분석 PR 2: 강조색·색 세트·상태줄 스킨·꾸미기 화면 (2026-12-17)

`hermit-ui-ricing-analysis.md`(2026-12-21 docs 정리로 삭제) 5장 B의 P1·P2·P3·P5(모두 추천안으로 결정)와 C1 일부, C2 일부를 반영했다.

- **강조색과 상태색 분리.** 강조색 토큰 `--accent-1..3`, `--accent-line`, `--accent-fill`, `--accent-ink`, `--accent-gradient`, `--accent-soft`를 `renderer/styles/tokens.css`에 두었다. 옛 이름 `--pane-border-active`는 이제 `--accent-line`을 따른다(예전에는 작업 중 파랑 `#7db4ff`이고, 동기화 중에는 스킴에서 뽑았다). 진행 막대와 채팅 작업 아이콘은 `--state-working`으로 옮겼다. 포커스 테두리, 결과 위치 칩, 진행 그래프 선택, 새 탭 검색 포커스, 패널 나눔 선 호버, 현재 줄 막대, 활성 탭 밑줄(패널 하나일 때도)이 강조색이다. 옛 `--accent`는 회색 호버 채움이라 이름이 다르다.
- **색 세트 7종.** 진주(기본), 그래파이트, 오션, 포레스트, 선셋, 로즈, 스킴 따르기. 설정 키는 `hermit-ricing-v1`의 `palette`이고 `<html data-palette>`로 단다. 스킴 따르기는 `deriveSchemeAccent`(`ricing.mjs`)가 커서·파랑·자홍·청록 중 채도 있는 색을 고르고, 바탕 위 4.5:1까지 흰색·검정 쪽으로 끌어올린 값을 인라인으로 넣는다. 보내기 단추만 그라데이션을 쓴다.
- **상태줄 스킨.** 예전에는 `^B` 배지만 바꿔 평소에는 차이가 없었다. 이제 사용량·git 칩·컴포저·글자 크기·절전·리소스 단추 전체가 바뀐다(pipe 세로 선, powerline 화살표 칸, bracket 괄호, capsule 알약).
- **꾸미기 화면.** 외관 탭 맨 위에 색 세트 카드(라디오 묶음, 방향키 이동)와 미니 화면 그림을 두었다.
- **결함 하나 더.** `index.html`에서 `settings-hub.mjs`가 `ricing.mjs`보다 먼저 와서 외관 탭을 만들 때 `window.hermitRicing`이 없었다. 그래서 꾸미기(Ricing Studio) 카드가 설치본에서 통째로 보이지 않았다. `settings-hub.mjs`가 엔진을 직접 import한다.
- 시험: `test/ui-accent-palettes.test.cjs`(세트 × 다크/라이트 대비, 모든 스킴의 스킴 따르기 대비, 축 분리, 상태줄 규칙, 카드), 실제 창 `test/smoke/zzz-ui-accent-palettes.cjs`.
- 남은 것: 면 세트 축과 `styles.css` 옛 토큰 걷어내기(C1 나머지), 터미널 실시간 미리보기(C2 나머지), PR 3·4.

## 꾸미기 분석 PR 1: 결함과 토큰 정리 (2026-12-16)

`hermit-ui-ricing-analysis.md`(2026-12-21 docs 정리로 삭제)(omher 대비 GUI·TUI 영역별 분석)의 5장 A를 반영했다. B(정책)·C(큰 기능)는 PR 2~4로 남았다.

- **탭 줄 끌기 영역**: 아래로 나눈 패널의 탭 줄은 창 끌기 영역에서 뺐다(`shell.css`). 끌기 영역은 운영체제가 마우스를 가져가 화면 가운데를 끌면 창이 움직이고, 빈 곳 두 번 클릭(패널 최대화)이 창 최대화로 바뀌었다. 맨 위 줄 탭 줄의 두 번 클릭은 Windows 제목줄 관례대로 창 최대화다. 없는 클래스(`.panel-split.horizontal`)로 써서 적용되지 않던 "오른쪽 패널 접힘 시 캡션 자리 비우기" 선택자도 고쳤다.
- **동기화 면 매핑**: 동기화 중 `--surface-canvas`가 사이드바 색(`--background`)을 따라 본문과 크롬이 같은 색이 됐다. 이제 스킴 바탕(`--canvas`)을 따른다. hermit-dark처럼 동기화를 건너뛸 때는 `data-sync-chrome`을 달지 않아 v4 토큰이 옛 값에 덮이지 않는다(`--line-strong`이 `#34343b`로 돌아옴).
- **포커스 표시 하나로**: 활성 탭 규칙을 `shell.css` 한 곳으로 모으고(옛 `styles.css`·`top-bar.css`·`workspace-v4.css` 규칙 제거), 탭 줄 전체 파란 밑줄을 없앴다. 패널이 하나면 글자색 밑줄, 나뉘었으면 포커스 패널은 `--pane-border-active`, 나머지는 `--line-strong`.
- **터미널 불투명도**: CSS `opacity`로 글자까지 흐리던 것을 바탕색 알파(`allowTransparency`)로 바꿨다(`terminal-config.mjs`의 `backgroundAlpha`).
- **사이드바·상태줄**: 좁은 사이드바에서 검색 단축키 칩을 숨겨 안내문이 잘리지 않는다. 보이는 이름 `Spaces`를 `프로젝트`로 맞췄다. 상태줄 한글 라벨은 본문 글꼴, 배지 글자색은 `--ink-on-state` 토큰.
- **기타**: 한국어 어절 줄바꿈(`keep-all`) 전역, 남은 `backdrop-filter` 2곳 제거.
- **시험**: `test/ui-ricing-defects.test.cjs`(v4 토큰 대비·동기화 매핑·흐림 금지·끌기 영역·활성 탭 단일화·바탕 알파), `test/smoke/zzz-ui-ricing-defects.cjs`(실제 창에서 끌기 영역·두 번 클릭·밑줄·동기화·알파·안내문).
- **하지 않은 것**: 비활성 패널 흐리기는 흐려 보이는 것이 목적이라 그대로 뒀다. 숨긴 `트리` 버튼과 중복 폴더 추가 버튼은 다른 코드가 id로 부르고 화면에 보이지 않아 두었다. Mica 실제 효과는 확인하지 않았다.

## 검증 현황

| 검증 | 결과 |
|---|---|
| `npm test` (297개) | 통과(2026-12-05, #30 브랜치 기준). 전체 Electron 스모크도 같은 날 통과. 9u 스모크에서 지문 조회 중 시험이 파일을 다시 쓰다 Windows 쓰기 오류(UNKNOWN)가 한 번 나서 시험의 쓰기를 짧게 재시도하게 했다. 9p(유휴 업데이트 판정)의 간헐 실패는 원인을 찾아 #25에서 고쳤다: Ctrl+C로 끊은 명령이 창 포커스가 없으면 '확인하지 않은 실패'로 남아 턴 상태보다 앞섰다. `agent-probe` 테스트가 부하가 클 때 한 번 시간에 걸렸다가 다시 돌리면 통과했다. 이 PC 전체 병렬 실행에서 가장 느린 테스트가 약 13초(`workbench-compare`), 체크포인트는 약 6초라 테스트별 60초 제한까지 여유가 있다(예전에 보던 48초는 2026-11-29에 재현되지 않았다) |
| `node test/ui-smoke.cjs` | 통과. 일회용 프로필로 Electron을 띄워 기본 흐름을 확인하고, 끝에서 기능별 시나리오 `test/smoke/*.cjs`를 이름순으로 이어서 돌린다. 창이 가려져도 rAF가 멈추지 않도록 Chromium 백그라운드 억제 플래그를 끄고 띄운다. 새 기능은 이 폴더에 시나리오 파일을 더한다. 릴리스 워크플로에서 빌드 전에 실행된다 |
| 실제 에이전트 | 격리 프로필에서 확인: Claude 채팅↔TUI 왕복과 대화 복원, Claude Code·Codex·agy TUI의 종료 키 순서, agy 채팅 어댑터 실전 E2E, VS Code CLI 실행. 2026-12-05 `npm run agent:live`(Claude Code 2.1.332·Codex 0.174.0·agy 1.5.25) 13/13 통과(#25 브랜치에서 다시 13/13): 세 에이전트 모두 4,300자 첫 요청 자동 제출 후 답, 이어받기 첫 요청 붙여 넣기만(보내지 않음), 외부 제어의 에이전트 터미널 거절(`agent-pane`)·셸 허용, 실제 Claude 파이프라인 단계 → 검증 근거·시도 기록, 실행 중 이 단계 중단(늦은 턴 무시)·전체 중단 확인, 되돌리기 미리보기(이 폴더 에이전트 터미널 표시)·미리 본 뒤 변경 감지. 처음 돌렸을 때 Codex가 실패해 #24에서 고쳤다. #29 뒤 협업 장면(메시지 → 사용자 Enter → 확인됨·실행됨 → 답장, Codex 위임 → 결과 반환)을 넣어 13개 중 10개 통과, Codex 셋이 실패해 #30에서 고친 뒤 Codex 장면 5/5 통과 |
| 실제 확인하지 못한 것 | 이미지 첨부를 실제 Codex·Claude로 전송, 리뷰 노트의 실제 GitHub PR 게시, PR 초안 다시 쓰기, 실제 GitHub squash 병합 감지(모두 가짜 실행기·형식 검증만) |
| 리소스 | `npm run perf`(`test/perf-probe.cjs`): 일회용 프로필, 작업 2개 복원 기준. 2026-11-29 이 PC에서 준비까지 1.3~1.5초, 렌더러 JS 힙 10MB, Electron 프로세스 4개 합계 작업 집합 약 364MB, 유휴 CPU 0.4~0.9%(코어 1개 기준). Stage A 이전(`b12629b`)과 같은 수준(1.2~1.8초, 350~358MB, 0.7~0.9%)이라 화면 지연 로드는 아직 필요 없다 |
| 성능 회귀 (`npm run perf:regression`) | 통과(2026-12-05, 이 PC). 셸 탭 50회 열고 닫기: 남은 터미널·캔버스·셸 0, GC 뒤 렌더러 힙 3.3→5.8MB(+2.5). 셸 4개 × 20,000줄 동시 출력: 유실 0줄, 다른 셸 입력 응답 중앙값 48ms·최대 151ms. main 강제 종료 뒤 셸·conhost 잔류 0개. 기준값은 스크립트의 limits(힙 +25MB, 입력 2초). #25(같은 날 뒤): 힙 3.3→8.2MB, 유실 0, 잔류 0, 입력 응답 중앙값 약 590ms — main(#24)에서 같은 때 재도 588ms라 코드가 아니라 그때 PC 상태 차이다(같은 조건 비교가 기준) |
| 자동 업데이트 | 종료 시 설치 경로 확인(0.1.6 → 0.1.7). 업데이트 준비 배너·종료 안내는 C3에서 추가. 유휴 자동 설치는 PC 전체가 아니라 Hermit을 쓰지 않은 시간 기준(10분)이고, 확인은 1시간마다·창 포커스·절전 해제 때(15분 간격 이상) 한다. 실제 설치본에서 유휴 설치는 아직 확인하지 않았다 |

## 남은 일과 알려진 문제

우선순위 순이다.

1. **실사용 E2E 검증.** 위 "실제 확인하지 못한 것"을 격리 프로필에서 실제 계정으로 확인한다. GitHub 게시와 에이전트 할당량을 쓰므로 사용자 허락과 테스트용 PR이 필요하다.
2. **전역 스크립트 정리.** `workspace.js`는 2026-12-22에 `renderer/workspace/`의 고전 스크립트 10개로 나눴다. `index.html`에 적힌 순서로 읽히고, 읽는 즉시 도는 코드가 뒤 파일의 이름을 쓰면 `test/workspace-order.test.cjs`가 막는다. 전역을 함께 쓰는 것은 그대로이니 ES 모듈로 옮기는 일은 파일별로 따로 한다. 타입 검사(`npm run typecheck`)에서 아직 봐 주는 파일은 `scripts/typecheck-todo.txt`에 있고 줄이기만 한다.
3. **사용량 누계의 범위.** Claude는 이 PC의 CLI 기록(최근 30일), Codex는 app-server가 알려 주는 남은 한도다. 계정 전체 기간 사용량은 제공자 API가 없으면 보여 줄 수 없다.
4. **코드 서명 없음.** 첫 설치 시 SmartScreen 경고가 뜬다(`docs/release.md` 코드 서명 절 참고).
5. **T3 Code 참고 항목.** 모델 정규화, 사용량 증가분 계산, 에이전트 응답 재생 테스트는 참고만 했고 코드는 가져오지 않았다. 가져오면 MIT 저작권·허가 고지를 유지한다([소스, 커밋 37b316a](https://github.com/pingdotgg/t3code/tree/37b316ac314ebb991c498492b5f1eb036a0eed6c)).
6. **장시간 실행.** 1·4·8시간 soak(`node test/perf-memory.cjs --soak 60` 등)은 아직 돌리지 않았다.
7. **재분석 V2 로드맵 Phase 2~5.** Phase가 끝날 때마다 사용자 허락을 받고 `npm run agent:live`로 실제 에이전트 확인을 한다(Codex가 스스로 업데이트하며 끝나면 다시 돌린다). Phase 5는 #29(사용자가 고른 넷만, 위 "Phase 5" 참고), Phase 4는 #27(위 "Phase 4"의 '하지 않은 것' 참고), Phase 3은 #26(위 "Phase 3"의 '하지 않은 것' 참고, 에이전트 입력 경로를 건드리지 않아 `agent:live`는 돌리지 않았다). 로드맵 Phase 0~5는 끝났다. 남은 것은 각 Phase의 '하지 않은 것'과 실제 에이전트 확인(`agent:live` 협업 장면은 #30에서 Codex로 확인). Phase 2에서 다루지 않은 것: 탭 이동 중 입출력 연속성 QA(UI-T06), 읽는 중 자동 스크롤 방지(UI-T12), IME·CLI 단축키 충돌 확인(UI-T14), 결과 이전·다음 명령 이동(UI-R06).

## 작업 방법

- 개발 확인은 설치 없이 `npm start` 후 F5로 한다. 설치 파일은 릴리스로만 만든다.
- main에 푸시하면 테스트 → Electron 스모크 → 빌드 → `guseoh/hermit-releases` 릴리스가 자동으로 진행된다. 버전은 `0.1.<실행 번호 + 2>`다. `docs/`와 `*.md`만 바꾼 푸시는 배포하지 않는다.
- 커밋은 기능 단위로 작게 나누고, 한국어 제목과 `Co-Authored-By` 꼬리말을 쓴다.
- 같은 PC에서 Electron 스모크를 여러 개 동시에 돌리지 않는다(포커스·입력이 섞인다). 병렬 작업은 git worktree를 나누되 스모크는 순서대로 돌린다.
- `node-pty`는 `1.2.0-beta.19`로 고정한다(2026-12-25). 1.1.0은 터미널을 열 때 출력 워커를 제한 시간 없이 기다려, 워커가 붙지 못하면 메인 프로세스가 영원히 섰다. 베타는 `spawn()`이 프로세스보다 먼저 돌아오고(`pid` 0) 시작 실패를 던지지 않으니, PTY는 `main/pty-start.cjs`의 `openPty`로만 연다. 정식 1.2.0이 나오면 옮긴다.
- 다른 프로세스가 읽는 파일을 `renameSync`로 바꾸면 Windows가 `EPERM`으로 막을 수 있다. 작업 조정자(`main/job-service.cjs`)는 죽은 조정자의 `connection.json`을 바꾸다 이 오류로 죽었다(2026-12-26, `job-service` 시험이 가끔 실패하던 주된 까닭). 약 3초 동안 다시 바꿔 보고, 끝내 안 되면 소유권을 놓아 다음 조정자가 뜨게 한다.
- Claude의 상태 훅은 HTTP로 받는다(`agent-hooks.cjs`, 2026-12-25). 127.0.0.1의 빈 포트 하나만 열고, 토큰은 설정 파일이 아니라 터미널의 환경 변수에서 헤더로 온다. 앱과 실행 서비스의 포트가 달라 상태줄용 설정(`claude-hooks-status.json`)을 각자 만든다. HTTP를 열지 못하면 `agent-hook.ps1`을 부르는 명령 훅으로 돈다. Codex와 agy는 HTTP 훅이 없어 늘 명령 훅이다.
- 관제의 '흐름'은 답할 것 → 도는 파이프라인 → 최근 한 시간 → 오늘 → 쉬는 작업 순서다(`views/control.mjs`, 2026-12-25). 답할 것은 왼쪽 '기다리는 일'과 같은 목록·순서·단추를 쓴다(`side-panel.mjs`의 `needEntries`·`needParts`). Claude의 고르기 질문은 질문 하나에서 하나를 고를 때만 항목 단추로 답한다. 누르는 순간 터미널에 그 질문이 보여야 번호를 보낸다(`choiceOnScreen`). '10분 뒤에'로 미룬 일은 메모리에만 두어 앱을 다시 켜면 돌아온다. '에이전트별 최근 7일'(`core/agent-results.mjs`)은 실행 기록과 검사 기록에서 세기만 하고 따로 저장하지 않는다. 모르는 값은 빈칸이고, 에이전트를 자동으로 고르는 데 쓰지 않는다. 상태별 현황판은 지웠고 옛 저장본의 `status`·`agents`는 흐름으로 연다. '오늘'은 실행 기록과 검사 결과에서 세며, 실행마다 턴을 10개만 남기므로 잘렸으면 '이상'이라고 적는다. 채팅은 세지 않는다.
- 한도 회복 알림(`agents/limit-resume.mjs`, 기본 꺼짐, 2026-12-26)은 기다리는 목록을 작업·탭·채팅의 번호로 `hermit-limit-waits-v1`에 저장한다. 앱을 껐다 켜도 남고, 답하거나 이어서 시키거나 탭을 닫으면 지운다. 풀려도 묻기만 하고 보내지 않는다. Codex 채팅은 연결이 알린 끝난 까닭(`limit`)으로 안다.
- Antigravity 채팅도 대화 연결로 돌 수 있다(`main/links/agy.cjs`, 기본 꺼짐, 2026-12-26). 스위치와 저장 키(`hermit-talk-agy-v1`)는 Codex와 따로다. 사용자가 설치한 `agy.exe`를 `agy acp`로 바로 띄우고 규격은 v1이다. 끼워 넣기가 없어 일하는 중에 쓴 글은 다음 차례로 간다. 첫 권한은 '계획'이고 저절로 넓히지 않는다. agy의 `default` 모드는 늘 묻는 것이 아니라 agy 자신의 권한 설정을 따른다(자동 승인이면 묻지 않고 고친다). 그래서 'agy 설정대로'라고 적는다. 모델마다 고를 수 있는 추론 수준이 달라, 그 모델에 없는 수준을 고르면 보내지 않는다. 실행 서비스는 `links-agy`를 알릴 때만 맡긴다.
- 등록한 ACP 에이전트(2026-12-26): 설정의 '외부 공급자'에 종류 `acp`를 더했다(`main/provider-store.cjs`). 실행 파일은 등록한 것만 띄우고 화면은 이름만 말한다. '외부 공급자 허용'(기본 꺼짐)과 처음 전송 확인을 따른다. 채팅은 `main/links/agent.cjs`로 도는데 늘 창에서 돌고(서비스로 넘기지 않음), 대화마다 프로세스가 따로다. 권한과 모델은 에이전트의 설정을 따르며 앱이 고르지 않는다. `session/resume`이 없으면 `session/load`로 다시 열고 되풀이된 글은 버린다. 둘 다 없으면 지난 대화에 보내지 않는다. '호환성 점검'은 인사만 한다(`greet.cjs`).
- 나눠서 견주기(2026-12-26): 채팅 메뉴의 '나눠서 견주기…'가 대화를 복사해(`session/fork`) 새 worktree에서 잇는 채팅을 연다(`renderer/views/chat-branch.mjs`, `main/branch-worktree.cjs`). 연결이 `capabilities.fork`를 알려 준 대화 연결 채팅에만 단추가 있고, 아직 붙지 않아 모르면 없다. 커밋하지 않은 변경이 있으면 그때의 모습을 담은 체크포인트 커밋에서 시작하므로 그 커밋이 새 브랜치 이력에 남는다. 두 쪽의 변경은 같은 기준 커밋으로 기존 결과 비교 화면(`compare.mjs`)에서 본다. 채팅을 닫아도 worktree는 지우지 않는다.
- 긴 대화(2026-12-26): 채팅의 줄은 `renderTurns`로 묶어 그리고 스크롤은 한 번만 읽는다(`chat-turn-view.mjs`). 화면 밖의 줄은 `content-visibility:auto`로 건너뛰고, 끝의 12줄은 늘 그린다(`chat-tab.css`). 채팅의 조상에 `:has()`를 걸면 글이 한 도막 올 때마다 화면 전체의 스타일을 다시 계산하므로, 크게 보기는 `data-max-path` 표시로 찾는다(`panels.js`). 재는 도구는 `npm run perf:chat`(500턴, 대화 연결은 `-- --talk`). 지난 글은 16개씩 `.chat-history-group`으로 묶어 멀리 있을 때 한 번만 판정하고, 가까워지면 앞뒤 묶음까지 미리 푼다(늦게 풀면 보던 글이 튄다). 글자를 치는 동안의 답은 글자를 그린 다음 프레임에 그린다(`core/draw-pace.mjs`, 2027-01-01).
- 채팅의 worktree(2026-12-26): 입력칸에서 고른 worktree는 다음 요청을 보낼 때 만든다(`chat-worktree.mjs`). 만들지 못하면 보내지 않고 까닭을 그 요청에 남긴다. 원래 폴더에서 대신 일하지 않는다. 지금 폴더의 브랜치는 바꾸지 않으므로, 다른 브랜치를 고르면 거기서 시작하는 worktree가 된다. 만든 뒤에는 '로컬'을 누를 수 없고, 나오려면 폴더를 고른다.
- 이 PC의 Git Bash에서는 heredoc·`node -e` 안 문자열의 역슬래시 이스케이프가 풀리는 일이 잦다. 소스 수정은 편집 도구나 파일로 쓴 스크립트로 한다.
- 이 PC 설치본 교체: `gh release download v<버전> --repo guseoh/hermit-releases`로 `Hermit-Setup-<버전>.exe`와 `latest.yml`을 받아 sha512(base64)가 같은지 확인한 뒤 `/S /currentuser`로 조용히 설치한다. 실행 중인 Hermit은 닫혀 열린 터미널이 끝나므로 사용자에게 먼저 알린다.
- 원격 주소는 아직 옛 이름(`guseoh/powershell-workbench`)이고 GitHub가 `guseoh/hermit`으로 넘겨 준다. `main`은 브랜치이자 폴더 이름이라 git 명령에서는 `refs/heads/main`처럼 적는다.
- 설치본을 재시작·교체하기 전에 Hermit에서 에이전트 턴이 진행 중인지 확인한다(현황판 또는 프로세스 CPU 사용).


## 3차 분석 반영 (2026-12-19, 브랜치 feat/round3-perf-ui)

분석: `hermit-analysis-round3.md`(2026-12-21 docs 정리로 삭제). 사용자가 고른 정책: 일반 렌더러 기본, 셸 시작 시간 표시 + 프로필 없이 다시 열기, 덜어내기·도크 기본 접힘·실패 알림 묶기·에이전트 마크 키우기.

- 설정 '완료'가 안 닫히던 원인(업데이트 확인과 무관): 비활성 패인 흐리기 기본값 8이 `step 5`에 맞지 않아 폼 검사가 닫기를 막았다. 다른 탭에서는 경고도 안 보였다. 설정 폼 `novalidate`, 흐리기·불투명도 `step 1`. 스모크 30에 회귀 확인.
- 출력 중 같은 값 다시 쓰기 제거: '새 출력' 단추(terminal-config.mjs), 도크 레일, 상태 칩, 작업 탭 설명. 가려진 출력 4초 터미널 밖 DOM 변경 31번(전: 8초 892~960번).
- 렌더러 기본값 일반(DOM). 예전 설정의 `webgl: true`는 `rendererPolicy: 2` 표시로 한 번 옮긴다. WebGL 전용 스모크(11·t07·zz-webgl-idle)는 켜고 시작해 되돌린다.
- 셸 시작 진단(renderer.js `hermitShellStart`): 3초 넘으면 한 번 알림, 10초째 프롬프트 없으면 '프로필 없이 다시 열기'(main.cjs `paneMeta.noProfile` → `-NoProfile`). 스모크 하네스는 기준을 1e9로 미룬다.
- 체감 UI(renderer/styles/round3.css): 28px 에이전트 타일·상태 고리, 도크 기본 접힘(한 번 옮김 `hermit-dock-default-v3`), 도크 '지금 터미널' 카드(2026-12-22에 검토 패널 머리줄로 합침), 변경 보기 빈 상태 도구줄 숨김, 같은 실패 알림 묶기(toast `group`).
- 성능 래칫: test/smoke/zzz-r3-perf.cjs. 명령 고정 머리(command-sticky)도 바뀔 때만 쓴다. 가려진 출력 4초 터미널 밖 DOM 변경 7번. 낮은 창(600px 이하)에서는 지금 터미널 카드를 숨긴다(t09).
- 전체 스모크 통과(2026-12-19).
