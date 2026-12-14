# Hermit v0.1.75 구현 및 검증 추적표 (최종 보고)

- 기준 커밋: `78c66dc6d8a2bd3d70860aa4e5c7bdfe0db33234` (`origin/main`, PR #58 직후)
- 브랜치 / Draft PR: `feat/hermit-workspace-runtime` / Draft PR #59 (`https://github.com/guseoh/hermit/pull/59`)
- 환경: Windows 11 (10.0.26300), Node v22.17.1, npm 10.9.2, Electron 45.3.3
- 로컬 CLI 버전(읽기 전용 `--version`, 유료 요청 0회):
  - Claude Code: `2.1.346 (Claude Code)`
  - Codex CLI: `codex-cli 0.177.4`
  - agy CLI: `1.5.30`

## 요약 판정

- **47개 요구사항 판정**: **통과 44 / 실패 0 / 차단 3 / 미실행 0**
  - 차단 3건: `A09`(실제 유료 에이전트 턴 실측 — 비용 지출 승인 필요; 공급자 능력표·가짜 에이전트·CLI `--version`은 통과), `R08`(8시간 연속 장시간 부하 — 50회 churn·8만 줄 동시 부하·강제 종료·멀티바이트 회귀 통과, 8시간 실측은 별도 무인 실행 필요), `R09`(실제 허가된 SSH 샌드박스 서버 — `tg10-remote` 로컬 전송 모의 통과, 실서버 미제공으로 차단)
- **별도 필수 교차 검증**:
  - 실제 공급자 유료 턴: `차단` (명세 §0: 실계정 비용 지출 승인 없음; `--version` 읽기 확인만 수행)
  - 패키징(`npm run pack` → `dist/win-unpacked/Hermit.exe`): `통과` (빌드 44s, 신규 모듈 전수 포함 및 `ELECTRON_RUN_AS_NODE=1` 서비스 워크플로 엔진 로딩 `PACKAGED_EXE_SERVICE_OK`)
  - 이전 설치본→후보 복구: `차단` (기존 사용자 설치본 `C:\Users\guseo\IdeaProjects\Hermit` 보존 원칙에 따라 별도 Windows 사용자 프로필 수동 업그레이드 시험 필요)
  - 롤백(`rollbackToLegacy`): `통과` (단위·복구 시뮬레이션 검증: 신규 시작 차단·백업 확인·호환 실행 반납·미확인 실행 읽기 전용·worktree 삭제 0건)
- **병합 및 릴리스 상태**: 미수행 (Draft PR #59 유지, 별도 승인 대기)

## 자동화 테스트 및 성능 측정 결과

| 항목 | 기준선 (`78c66dc`) | 후보 (`5e46c5b`) | 판정 | 비고 |
|---|---|---|---|---|
| `npm test` | 771 통과 / 0 실패 / 0 제외 | **800 통과 / 0 실패 / 0 제외** | 통과 | 신규 단위 테스트 29건 자동 등록·실행 확인 (`call-map` 포함) |
| 핵심·릴리스 Electron 스모크 (`10`, `11`, `80`, `9c`, `9z-u2`, `9z7`, `t09`, `t10`, `t11`, `t13`, `t15`, `tg1`, `tg2`, `tg6`, `tg7`, `tg10`, `zz-deep-charcoal`, `zz-model-layout`, `zz-scratch-notes`) | 핵심 7건 통과 | **19개 시나리오 전건 통과** | 통과 | SHD-0002 푸터(`9z7`, `9c`)·Deep Charcoal·모델·스크래치·서비스 재연결·복구·원격 모의 포함 |
| `npm run perf` (`readyMs` / `DCL` / `load`) | 6592ms / 3357ms / 4052ms | **2280ms / 1125ms / 1539ms** | 통과 | 시작 시간 개선 |
| `npm run perf` (`idleHeapMB` / `workingSetMB` / `idleCpuPct30s`) | 10MB / 601MB / 2.08% | **10MB / 497MB / 0.57%** | 통과 | 힙 증가 0%, 작업 집합 -17.3%, 유휴 CPU 0.57% |
| `npm run perf:regression` | — | **failures: `[]`** (churn 50회 힙 +4.2MB·잔류 0, 4×2만 줄 유실 0·입력 p50 92ms/max 257ms, crash 고아 0, multibyte 2×8천 줄 손상 0) | 통과 | 모든 회귀 임계치 여유 통과 |
| 1,000세션 검색+가상 슬라이스 (100회 p95) | 가상화 없음 | **p95 < 1ms** (100회 총 31.8ms, 기준 150ms) | 통과 | `test/virtual-list.test.cjs` |
| SHD-0002 푸터 계산 스타일 (1920×1080 100%) | height `24px`, bg `rgb(21, 21, 22)`, borderTop `rgb(90, 90, 96)`, usage `12px` (`x=364.225, w=167.525`) | **height `24px`, bg `rgb(21, 21, 22)`, borderTop `rgb(90, 90, 96)`, usage `12px` (`x=364.225, w=167.525`)** | 통과 | 소수점 단위까지 동일 보존 |
| `npm run pack` | — | `dist/win-unpacked/Hermit.exe` 생성 및 서비스 엔진 실행 확인 | 통과 | 44s |

## 47개 요구사항 완료 체크리스트

> 검증 구분: `[실측/Electron]` 실제 Electron 창·렌더링·IPC 실행 검증, `[단위/모의]` Node 단위 테스트 및 모의 전송/어댑터 검증.

| ID | 기준 SHA | 이전 동작 | 변경 파일·커밋 | 테스트·증거 위치 | 결과 | 남은 문제 |
|---|---|---|---|---|---|---|
| U01 | `78c66dc` | 트리/목록 모두 `터미널 N`만 표시(dead ternary) | `workspace.js` (`56e0043`, `5e46c5b`) | `[실측/Electron]` S1/S3/S5 후속 캡처(`프로젝트 4 · 터미널 5`) | 통과 | 없음 |
| U02 | `78c66dc` | 동일 이름 저장소 `app`/`app` 구분 누락, 긴 브랜치 끝 잘림 | `workspace.js`, `renderer/core/sidebar-model.mjs`, `renderer/views/sidebar-project-head.mjs` (`56e0043`) | `[실측/Electron]` S3 캡처(`app · team-alpha`, `app · team-beta`), `[단위]` `test/sidebar-model.test.cjs` | 통과 | 없음 |
| U03 | `78c66dc` | working+running+progress 단일 working 칩 합산 | `renderer/core/session-state.mjs`, `sidebar-model.mjs`, `terminal-model.mjs`, `sidebar-chips.mjs` (`65d58fa`) | `[실측/Electron]` S5/라이트 캡처(`2 실행 중`, `3 실행 중`), `[단위]` `test/session-state.test.cjs`, `test/sidebar-model.test.cjs` | 통과 | 없음 |
| U04 | `78c66dc` | 모델·추론 현재/관측/설정 출처 분리 부분 구현 | `renderer/views/composer-bar.mjs`, `agent-strip.mjs` (`afc0b3b`, `f0e0cd1`) | `[실측/Electron]` 라이트 모델 팝오버 캡처(`현재 실행 미확인` / `실행 인수 CLI 기본값` / `다음 시작`), `t15-model-apply` | 통과 | 없음 |
| U05 | `78c66dc` | 추론 선택기가 점(`font-size:0`) 슬라이더, busy가 `hookState`만 참조 | `renderer/views/composer-bar.mjs`, `renderer/styles/composer-bar.css` (`f0e0cd1`, `5e46c5b`) | `[실측/Electron]` 라디오 그룹 캡처(`[기본][낮음][중간][높음]`), `t10-model-menu`, `zz-deep-charcoal`, `zz-model-layout` | 통과 | 없음 |
| U06 | `78c66dc` | 275px에서 우측 상태·시간 클리핑(`@container 265px`) | `renderer/styles/terminal-list.css`, `renderer/views/sidebar-project-head.mjs` (`56e0043`) | `[실측/Electron]` S3 275px 전후 캡처, `9z-u2-left-panel` | 통과 | 없음 |
| U07 | `78c66dc` | `.work-tab`에 `tabId`/`paneId` 구분 속성 부재 | `panels.js` (`afc0b3b`) | `[실측/Electron]` `zz-deep-charcoal`, `tg2-daily-flow` | 통과 | 없음 |
| U08 | `78c66dc` | dark `:root` `--surface-*` 자기참조 버그 및 라이트 faint 대비 부족 | `styles.css` (`1fbe2f7`) | `[단위]` `test/styles.test.cjs`(다크·라이트 4.5:1 대비 전수 검사), `[실측/Electron]` 다크·라이트 캡처 | 통과 | 없음 |
| U09 | `78c66dc` | 숫자 폭 고정·3개 배율 검증 보강 필요 | `styles.css`, `renderer/styles/composer-bar.css`, `renderer/styles/terminal-list.css` (`1fbe2f7`, `afc0b3b`) | `[실측/Electron]` 1920×1080 100%, 1366×768 125%, 1280×720 150% 캡처 | 통과 | 없음 |
| U10 | `78c66dc` | HUD 폭 3단계·rAF 리사이즈·상세 정보 보강 | `renderer/views/agent-strip.mjs`, `composer-bar.css` (`afc0b3b`, `5e46c5b`) | `[단위]` `test/agent-strip.test.cjs`(640/440), `[실측/Electron]` `zz-deep-charcoal` 6개 폭 경계 | 통과 | 없음 |
| U11 | `78c66dc` | 고정 시 files/search 미동기화, 종료 스냅샷·빈 상태 일부 누락 | `renderer/views/review-header.mjs`, `files.mjs`, `workspace.js`, `renderer.js` (`a6f6935`) | `[실측/Electron]` S4/S5 캡처, `t09-git-layout`, `zz-deep-charcoal` | 통과 | 없음 |
| U12 | `78c66dc` | 260px 높이 체크 1회성, 히스테리시스·IME·초안 보호 미흡 | `renderer/core/text-utils.mjs`, `workbench-tools.js` (`dd695f8`) | `[단위]` `test/text-utils.test.cjs`(260/284px 히스테리시스), `[실측/Electron]` `t13-scratch-notes`, `zz-scratch-notes` | 통과 | 없음 |
| U13 | `78c66dc` | SHD-0002 푸터 사용량 바 보존 대상 | `test/styles.test.cjs` (`1fbe2f7`), 보호 파일 무변경 | `[실측/Electron]` `9z7-pr-tab-usage-bar`, `9c-statusbar`, 전후 `capture-report.json` 계산 스타일 100% 일치 | 통과 | 없음 |
| A01 | `78c66dc` | CLI 실행만 되어도 working 칩에 포함 | `renderer/core/session-state.mjs`, `sidebar-model.mjs`, `terminal-model.mjs`, `sidebar-chips.mjs` (`65d58fa`) | `[단위]` `test/session-state.test.cjs`(CLI 2개→실행 2·작업 0), `[실측/Electron]` S5/라이트 캡처 | 통과 | 없음 |
| A02 | `78c66dc` | 검색·프로젝트·상태 교집합 및 필터 밖 활성 행 안내 보강 | `renderer/core/session-state.mjs`, `workspace.js` (`65d58fa`, `56e0043`) | `[단위]` `test/session-state.test.cjs`, `[실측/Electron]` `9z-u2-left-panel` | 통과 | 없음 |
| A03 | `78c66dc` | 확인함 뷰 부재, 읽음/해결 미분리 | `renderer/core/attention-inbox.mjs`, `sidebar-chips.mjs`, `workspace.js` (`8aa89b5`) | `[단위]` `test/attention-inbox.test.cjs`, `[실측/Electron]` S5/라이트 캡처(`확인함 (1)`) | 통과 | 없음 |
| A04 | `78c66dc` | 에이전트 요약과 PowerShell 명령 이력 출처 구분 미흡 | `renderer.js`, `workspace.js` (`a6f6935`) | `[실측/Electron]` S3/S4/라이트 Inspector 캡처 | 통과 | 없음 |
| A05 | `78c66dc` | `pane.waitingKind` 오타로 대기 종류 누락 | `renderer/views/peek-card.mjs`, `panels.js`, `renderer/core/glyphs.mjs` (`65d58fa`) | `[실측/Electron]` `zz-deep-charcoal` Peek 검증 | 통과 | 없음 |
| A06 | `78c66dc` | 화면 텍스트 불변 시 새 waitSeq 승인 잠금 누락 | `renderer/views/peek-card.mjs`, `renderer/core/approval-rules.mjs` (`a6f6935`, `139b212`, `5e46c5b`) | `[실측/Electron]` `zz-deep-charcoal` S2 V05 선택 보존+버튼 갱신, `[단위]` `test/approval-rules.test.cjs` | 통과 | 없음 |
| A07 | `78c66dc` | 자동 제목에서 배너·비밀값·경로·셸 접두어 미정제 | `renderer/core/sidebar-model.mjs`, `panels.js` (`56e0043`, `afc0b3b`) | `[단위]` `test/sidebar-model.test.cjs`(수동 우선·민감정보 제외·복원 메뉴) | 통과 | 없음 |
| A08 | `78c66dc` | 세션 통합 타임라인 커서 조회·파생 인덱스 부재 | `renderer/core/unified-timeline.mjs` (`aee9e05`) | `[단위]` `test/unified-timeline.test.cjs`(1만 사건 커서 분할·중복·역순·삭제 정리) | 통과 | 없음 |
| A09 | `78c66dc` | 공급자별 지원 범위표 및 실측 대조 필요 | `renderer/core/session-state.mjs` (`65d58fa`) | `[단위]` `test/session-state.test.cjs`, `[실측/읽기]` CLI `--version` 3종 확인 | 차단 | 실제 유료 턴 실측은 실계정 비용 승인 필요(명세 §0) |
| A10 | `78c66dc` | 인계·검증·PR 이력 상호 연결 및 불명 처리 보강 | `renderer/core/unified-timeline.mjs`, `approval-rules.mjs` (`139b212`, `aee9e05`) | `[단위]` `test/unified-timeline.test.cjs`(A→B 인계→B 검증 실패 2홉 이내), `tg1-handoff-gate` | 통과 | 없음 |
| A11 | `78c66dc` | HUD 상세에 신호 시각·근거 출처·연결 상태 부족 | `renderer/views/agent-strip.mjs`, `workspace.js` (`65d58fa`, `afc0b3b`) | `[단위]` `test/agent-strip.test.cjs`(`formatHudDetail`), `[실측/Electron]` `zz-deep-charcoal` | 통과 | 없음 |
| D01 | `78c66dc` | `execution-map.mjs` 인라인 스타일, 경로 강조 없음 | `renderer/views/execution-map.mjs`, `renderer/styles/execution-map.css` (`1fbe2f7`, `519705e`) | `[단위]` `test/execution-analysis.test.cjs`, `test/styles.test.cjs` | 통과 | 없음 |
| D02 | `78c66dc` | 선택 노드 상세·포커스 복귀 보강 필요 | `renderer/views/execution-map.mjs` (`1fbe2f7`, `519705e`) | `[단위]` `test/execution-analysis.test.cjs` | 통과 | 없음 |
| D03 | `78c66dc` | 시도 이력 단계별 타임스탬프(ready/slotWait/verify) 부재 | `renderer/core/dag.mjs`, `renderer/core/execution-path.mjs` (`08a3cdc`, `4748916`) | `[단위]` `test/execution-analysis.test.cjs`, `test/dag.test.cjs` | 통과 | 없음 |
| D04 | `78c66dc` | `goals` 계약 및 필수 프로필 삭제 차단 부재 | `renderer/core/goal-verification.mjs`, `renderer/core/dag.mjs` (`08a3cdc`) | `[단위]` `test/execution-analysis.test.cjs` | 통과 | 없음 |
| D05 | `78c66dc` | UI/CLI/복구 경로 필수 검증 우회 방지 및 임의 셸 거부 | `renderer/core/goal-verification.mjs`, `renderer/core/dag.mjs` (`08a3cdc`) | `[단위]` `test/execution-analysis.test.cjs` | 통과 | 없음 |
| D06 | `78c66dc` | 수동 `addRepair` 존재, 범위·선행 연결 검증 보강 | `renderer/core/dag.mjs`, `renderer/core/auto-repair.mjs` (`c34e6a2`) | `[단위]` `test/dag-reuse-repair.test.cjs`, `test/dag.test.cjs` | 통과 | 없음 |
| D07 | `78c66dc` | 다이아몬드 B 실패 복구 시 형제 C 보전(재호출 0) 검증 | `renderer/core/auto-repair.mjs` (`c34e6a2`) | `[단위]` `test/dag-reuse-repair.test.cjs`(C `attempt === 1` 유지) | 통과 | 없음 |
| D08 | `78c66dc` | 현재 시도 종료 구간만 합산, 관측 경로·동률 처리 부재 | `renderer/core/execution-path.mjs` (`4748916`) | `[단위]` `test/execution-analysis.test.cjs`(8초 정답·작업량 11초·동률 결정적 선택) | 통과 | 없음 |
| D09 | `78c66dc` | 중복 usageId 제거 및 실청구/추정/재사용 원본 분리 부재 | `renderer/core/workflow-cost.mjs` (`4748916`) | `[단위]` `test/execution-analysis.test.cjs`, `test/workflow-cost.test.cjs` | 통과 | 없음 |
| D10 | `78c66dc` | 병목 원인(슬롯 대기 2초 등) 분리 계산 부재 | `renderer/core/execution-path.mjs` (`4748916`) | `[단위]` `test/execution-analysis.test.cjs`(C 슬롯 대기 2초 → 순수 8초·관측 10초) | 통과 | 없음 |
| D11 | `78c66dc` | 실행 간 검증된 결과 재사용 캐시 부재 | `renderer/core/dag-reuse.mjs` (`c34e6a2`) | `[단위]` `test/dag-reuse-repair.test.cjs`(적중 시 공급자 0회·필수 검사 1회, 15종 무효화 행렬 적중 0회) | 통과 | 없음 |
| D12 | `78c66dc` | 목표 판정 및 통합 후 SHA/트리 변경 무효화 부재 | `renderer/core/goal-verification.mjs`, `renderer/agents/verify-result.mjs` (`08a3cdc`) | `[단위]` `test/execution-analysis.test.cjs` | 통과 | 없음 |
| D13 | `78c66dc` | 자동 복구(지수 지연·최대 1 수정·예산 상한·재시작 유지) 부재 | `renderer/core/auto-repair.mjs` (`c34e6a2`) | `[단위]` `test/dag-reuse-repair.test.cjs`(상한·중단·타이머 폐기·재시작 카운터 유지) | 통과 | 없음 |
| D14 | `78c66dc` | 12노드 대형 DAG 줌/맞춤/키보드 목록 및 초과 차단 부재 | `renderer/views/execution-map.mjs`, `execution-map.css` (`1fbe2f7`, `519705e`) | `[단위]` `test/execution-analysis.test.cjs`(1/4/12노드·13노드 거부·순환 안전) | 통과 | 없음 |
| R01 | `78c66dc` | workflow 전용 read/exec 명령 권한 분리·세대 검증 보강 | `main/service/protocol.cjs`, `server.cjs`, `workflow-engine.cjs` (`dc56e93`) | `[단위]` `test/workflow-engine.test.cjs`, `test/service-protocol.test.cjs`, `[실측/Electron]` `tg6-service-reattach` | 통과 | 없음 |
| R02 | `78c66dc` | 빈 replay가 실시간 채팅을 덮는 경합 방지 표식 보강 | `main/service/server.cjs`, `workflow-engine.cjs` (`dc56e93`) | `[단위]` `test/workflow-engine.test.cjs`(`preserveLiveChat: true`), `[실측/Electron]` `tg6-service-reattach` | 통과 | 없음 |
| R03 | `78c66dc` | DAG `nodeCheck` `stale:false` 하드코딩 | `renderer/agents/verify-result.mjs`, `goal-verification.mjs` (`08a3cdc`) | `[단위]` `test/execution-analysis.test.cjs`, `test/verify-result.test.cjs` | 통과 | 없음 |
| R04 | `78c66dc` | 신규 시험 CI·`npm test` 등록 확인 | `test/*.test.cjs` 신규 7개 파일 추가 | `[실측]` `npm test` 771 → **800건 전건 실행·통과**, `call-map` 실패 주입→갱신→통과 확인 | 통과 | 없음 |
| R05 | `78c66dc` | `pipeline-control`이 GUI 전용, 창 없이 후속 노드 진행 불가 | `main/service/workflow-engine.cjs`, `entry.cjs`, `server.cjs` (`dc56e93`) | `[단위]` `test/workflow-engine.test.cjs`(무창 DAG A→B/C→D·단계형·게이트 트레이 알림 1회), `[실측]` 패키징 `Hermit.exe` 실행 | 통과 | 없음 |
| R06 | `78c66dc` | `dag-runner`/`orchestrator` 렌더러 결합, 단일 writer 이전 필요 | `main/service/workflow-engine.cjs`, `main/pipelines.cjs` (`dc56e93`) | `[단위]` `test/workflow-engine.test.cjs`(9A 동등성·9B 원자 fsync/.previous·9D 소유권 이전/롤백), `[실측/Electron]` `tg7-service-recovery` | 통과 | 없음 |
| R07 | `78c66dc` | 1천 행 가상화·숨은 터미널 버퍼·공유 타이머 부재 | `renderer/core/virtual-list.mjs`, `workspace.js`, `index.html` (`38d39a2`) | `[단위]` `test/virtual-list.test.cjs`(100/500/1000행 가상화·p95 < 1ms·한글/이모지/ANSI 유실 0·공유 타이머) | 통과 | 없음 |
| R08 | `78c66dc` | 8시간 연속 부하 원자료 부재 | `npm run perf:regression` 통과 | `[실측/Electron]` `perf:regression`(50회 churn·8만 줄·강제 종료·멀티바이트 실패 0) | 차단 | 8시간 실제 경과 무인 실행 환경 필요(`node test/perf-regression.cjs --cycles 200` 및 8시간 하네스 별도 실행) |
| R09 | `78c66dc` | `tg10-remote` 모의 transport만 존재 | `tg10-remote` 회귀 통과 | `[실측/모의]` `tg10-remote.cjs` 통과(로컬 전송·재연결·중복 0·취소) | 차단 | 허가된 격리 SSH 샌드박스 서버 미제공. 재개 조건: 테스트 호스트 SSH 등록 후 `HERMIT_REMOTE_TRANSPORT` 없이 실제 호스트로 `tg10` 시나리오 수행 |
