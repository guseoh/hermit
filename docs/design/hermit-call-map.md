# Hermit 호출 경로·의존 관계 지도 (T01)

기준 브랜치 `feat/model-scratch-controls`. 1~4절은 손으로 쓴 판단, 5절은 `node scripts/call-map.cjs`가 코드에서 뽑는다. `test/call-map.test.cjs`가 5절이 최신인지와 IPC 미연결을 검사하므로, 채널·저장 키·단축키를 바꾸면 스크립트를 다시 돌린다.

## 1. 최초 제보 8개의 호출 경로

진입(메뉴·단축키·훅) → 쓰는 주체 → IPC → 저장 → 읽는 화면 → 정리 조건 → 시험 순서다.

|제보|진입|쓰는 주체 → IPC|저장|읽는 화면|정리 조건|시험|
|---|---|---|---|---|---|---|
|U1 알림|훅 `claude-notification`·`claude-stop`·`codex-turn`·`agy-*`, 터미널 벨, run-update|`workspace.notifyTask` → `notify`(main) / `renderer.toast`|세션 메모리(`notifiedEvents`, 토스트 이력 50건)|토스트, 최근 알림 목록(renderer.js `toast` 이력), Windows 알림|같은 eventKey 억제, 창 종료 시 소멸|`9g-delivery`, `t01-fake-agent`, Windows 수동|
|U2 스크롤|탭 전환, 분할, `C1` 이전 기록 메뉴|`renderer.fitPane` → `resize`, `scrollback-store.cjs`(`scrollback-*`)|`userData/scrollback`, `hermit-terminal-config-v1`|xterm, `text-viewer`, 이전 기록 탭|PTY 종료 시 detach, 기록 상한|`9zd-c1-restore`, `11-terminal-webgl`|
|U3 현재 탭|탭 클릭, `tab.*`·`panel.*` 단축키, Ctrl+Tab|`panels.selectTab`/`activateWorkAreaTab` → `syncSelectedTerminal`|`workbench-terminal-layouts-v1`, `workbench-last-terminal-layout-v1`|왼쪽 `sidebar-row`, 오른쪽 검토 헤더, 상태줄|비터미널 선택 시 입력 대상 해제|`zz-selection-profile`, 13개 탭 100회|
|U4 링크|Ctrl+클릭(일반 URL·OSC 8)|`terminal-config.activateWeb`/`linkHandler.activate` → `open-link`|`hermit-terminal-config-v1`(Ctrl 요구 설정)|기본 브라우저, 분할 미리보기|클릭 사건당 1회, 취소 0회|`terminal-config` 단위, Chrome 수동|
|U5 모델 표시|모델 버튼, 팔레트, 세션 시작|`agent-strip`/`composer-bar` → `model-catalog`·`session-info-*`|`hermit-model-list-prefs-v1`, `hermit-recent-models-v1`, `hermit-model-alias-cache-v1`|에이전트 줄, 입력창 막대, 탭 툴팁|메뉴 닫기·공급자 변경 시 늦은 응답 폐기|`agent-capabilities`, `9z1`, `9z8`|
|U6 선택 불가|모델·추론 메뉴 클릭|`ui/popover` 배치 → `model-switch` → `spawn`(재시작)|작업 `modelReservation`(작업 저장)|팝오버, 패인 배지|Esc·패인 이동 시 닫기, 실행 교체 시 예약 폐기|`zz-model-layout`, `model-switch`|
|U7 Git 변경|오른쪽 변경 탭, `git-watch`|`changes-view`/`changes-tree` → `git-status`·`git-diff`·`git-stage`|`hermit-changes-tree-v1`, `hermit-changes-status-v1`, `hermit-review-*-v1`|변경 목록, diff, 커밋 상자|사라진 경로 선택 해제|`ff-g4b`, `fg-g4c`, 80개 파일 매트릭스|
|U8 스크래치|메인 +, 팔레트, 빠른 메모|`scratch-window`/`scratchNotes` → `notes-*`·`spawn`|`hermit-scratch-window-v1`, `workbench-markdown-notes-v1`, `workbench.notes-recent-v1`|스크래치 탭, 노트 편집기|접기 시 유지, 저장 후 닫기, 셸 종료 시 PTY 정리|`zz-scratch-notes`, `zz-scratch-mixed`|

인계(U2·A4)는 별도 축이다: `executeHandoff`(workspace.js) → `turns-queue.reserveTransfer` → `openTaskSession` → `ptyBridge.pasteToActiveTerminal` → `deliveries`(턴 확인) → `turns-queue.finishTransfer`. 저장은 `hermit-agent-queue-v2`(단일 스냅샷)와 `hermit-deliveries-v1`(표시용 이력)이다.

## 2. 상태별 읽기·쓰기·정리 책임

|상태|쓰는 곳(유일)|읽는 곳|정리|
|---|---|---|---|
|실행(run) 기록|`main/runs.cjs`(정규화) ← renderer `reportRunMarker`|세션 현황, 실행 기록, `hermit runtime`|PTY 종료·앱 종료 시 finish|
|실행 세대(lease)|`main/execution-runtime.cjs`|`runtime` IPC, 상태 파이프|`finish` 뒤 같은 ID 재사용 차단|
|작업 큐|`renderer/agents/turns-queue.mjs` `commit()`|입력창 큐 표시, 자동 전송, 인계|보류 해제·전송 확정|
|입력창 초안 큐|`renderer/core/composer-queue.mjs`|입력창|인계로 옮기지 않음(원 소유자 유지)|
|전달 확인|`renderer/agents/deliveries.mjs`|인계 배너, 실패 표시|`detach`(missing·returned)|
|훅 상태|`agent-hooks.cjs` → `pane.hookState`|왼쪽 점, 알림, 자동 전송 조건|CLI 종료(`applyAgentExit`)|
|알림 이력|`renderer.toast`(세션 메모리)|최근 알림|세션 종료|
|모델 예약|`model-switch` → `task.modelReservation`|에이전트 줄, spawn 인수|적용·취소·탭 종료|
|배치·열린 탭|`workspace.saveWorkbenchLayout`|시작 복원|임시 탭(PR·긴 줄)은 저장 안 함|

## 3. 중복·미사용 조사

|대상|관계|판단|
|---|---|---|
|`hermit-agent-queue-v1` / `-v2`|v1은 이관 원본, v2가 권위|v1은 읽기 전용 복귀용으로 유지(`turns-queue.mjs`)|
|작업 큐 / 입력창 큐(`hermit-chat-queue-v1`)|목적 다름|인계는 작업 큐만 이동(설계 3.2)|
|`hermit-deliveries-v1` / 큐 v2의 미확인 발송|같은 사건의 표시·권위|전달 이력은 표시용, 확정은 큐 v2|
|토스트 이력 / `notifiedEvents`|둘 다 중복 억제|eventKey로 같은 사건을 묶음(T05에서 통합)|
|PR 상세 대화상자 / PR 작업 탭|대화상자는 대체 경로|`pr-tab.mjs`가 없을 때만 대화상자|
|미사용 preload API 11개|렌더러 호출 없음|`agyHooksInstall`·`agyHooksRemove`·`agyHooksStatus`(main 직접 사용), `onCodexRateLimits`, `codexUsage`, `gitBranchCommits`, `gitUndoLastCommit`, `projectScriptsList`, `themeGet`, `runsList`·`setUpdateTestState`(스모크 전용). 제거는 별도 정리 작업으로 둔다|

`test/call-map.test.cjs`는 preload의 invoke 채널마다 메인 처리기가 있는지, 처리기마다 preload 노출이 있는지를 검사한다(현재 미연결 0).

## 4. 시험 기준선

|고정물|위치|용도|
|---|---|---|
|가짜 에이전트 CLI|`test/fixtures/fake-agent/`, `test/fake-agent.cjs`|실제 PTY·prompt.ps1·훅 파이프로 Claude·Codex·agy를 흉내. `config.json`의 mode(ok·fail-start·no-ack·exit-after-paste·fail-turn)로 실패 주입, `log.jsonl`로 실제 입력 횟수 대조. `t01-fake-agent` 시나리오|
|번호가 다른 80개 파일|`zz-control-visibility`(`HERMIT_MATRIX=git`)|Git 패널 겹침·클릭|
|13개 이상 목록 행|`zz-selection-profile`|선택 동기화·가시성|
|임시 프로필|`test/ui-smoke.cjs`|사용자 설정·저장소 불변|

성능·실패 기준선은 `docs/design/hermit-baseline-2026-12-12.md`에 기록한다(수정 전 값, 이후 비교 기준).

## 5. 자동 생성 지도

<!-- call-map:begin (scripts/call-map.cjs가 생성 · 손으로 고치지 않는다) -->

### IPC 채널 310개

|채널|종류|preload API|메인 처리|메인 발신|렌더러 호출처|
|---|---|---|---|---|---|
|`agent-browse`|invoke|agentBrowse|main.cjs|—|renderer.js, renderer/views/settings/terminal-tab.mjs, renderer/views/start-dialog.mjs|
|`agent-capabilities`|invoke|agentCapabilities|main/ipc/agent-diagnose.cjs|—|renderer/views/composer-helpers.mjs, renderer/views/settings-hub.mjs, renderer/views/settings/agents-tab.mjs|
|`agent-cli-config`|invoke|agentCliConfig|main/ipc/agent-extra.cjs|—|renderer/views/composer-helpers.mjs|
|`agent-diagnose`|invoke|agentDiagnose|main/ipc/agent-diagnose.cjs|—|renderer/views/settings/agents-tab.mjs|
|`agent-hub-instructions`|invoke|agentHubInstructions|main/ipc/agent-hub.cjs|—|renderer/views/settings/agents-tab.mjs|
|`agent-hub-loaded`|invoke|agentHubLoaded|main/ipc/agent-hub.cjs|—|renderer/views/settings/loaded-pane.mjs|
|`agent-hub-mcp`|invoke|agentHubMcp|main/ipc/agent-hub.cjs|—|renderer/views/settings/agents-tab.mjs|
|`agent-hub-read`|invoke|agentHubRead|main/ipc/agent-hub.cjs|—|renderer/views/settings/agents-tab.mjs|
|`agent-hub-write`|invoke|agentHubWrite|main/ipc/agent-hub.cjs|—|renderer/views/settings/agents-tab.mjs|
|`agent-limits-get`|invoke|agentLimitsGet|main/ipc/agent-limits.cjs|—|renderer/views/agent-usage.mjs|
|`agent-limits-refresh`|invoke|agentLimitsRefresh|main/ipc/agent-limits.cjs|—|renderer/views/agent-usage.mjs|
|`agent-limits-updated`|event|onAgentLimitsUpdated|—|—|renderer/views/agent-usage.mjs|
|`agent-probe`|invoke|agentProbe|main.cjs|—|renderer.js, renderer/views/start-dialog.mjs|
|`agent-skill-install`|invoke|agentSkillInstall|main/ipc/agent-hub.cjs|—|renderer/views/settings-hub.mjs|
|`agent-skill-status`|invoke|agentSkillStatus|main/ipc/agent-hub.cjs|—|renderer/views/settings-hub.mjs|
|`agent-skill-uninstall`|invoke|agentSkillUninstall|main/ipc/agent-hub.cjs|—|renderer/views/settings-hub.mjs|
|`agy-hooks-install`|invoke|agyHooksInstall|main/ipc/agent-extra.cjs|—|—|
|`agy-hooks-remove`|invoke|agyHooksRemove|main/ipc/agent-extra.cjs|—|—|
|`agy-hooks-status`|invoke|agyHooksStatus|main/ipc/agent-extra.cjs|—|—|
|`agy-models`|invoke|agyModels|main/ipc/agent-diagnose.cjs|—|—|
|`ai-commit-message`|invoke|aiCommitMessage|main.cjs|—|renderer/git/commit-box.mjs|
|`ai-pr-draft`|invoke|aiPullRequestDraft|main.cjs|—|renderer/git/commit-box.mjs|
|`artifact-list`|invoke|artifactList|main/ipc/artifacts.cjs|—|renderer/views/artifacts.mjs, renderer/views/control.mjs|
|`artifact-open`|invoke|artifactOpen|main/ipc/artifacts.cjs|—|renderer/views/artifacts.mjs|
|`artifact-read`|invoke|artifactRead|main/ipc/artifacts.cjs|—|renderer/views/artifacts.mjs|
|`artifact-remove`|invoke|artifactRemove|main/ipc/artifacts.cjs|—|renderer/views/artifacts.mjs|
|`artifact-save`|invoke|artifactSave|main/ipc/artifacts.cjs|—|renderer/views/artifacts.mjs|
|`attachment-save`|invoke|saveAttachment|main.cjs|—|renderer/core/pty-bridge.mjs, renderer/views/composer-bar.mjs, renderer/views/media-view.mjs|
|`auto-update`|invoke|setAutoUpdate|main.cjs|—|renderer/workspace/menus.js|
|`branch-worktree`|invoke|branchWorktree|main/ipc/branch-worktree.cjs|—|renderer/views/chat-branch.mjs|
|`cap-forget`|invoke|capForget|main/ipc/cap.cjs|—|renderer/views/chat-tab-link.mjs|
|`cap-pane-add`|invoke|capPaneAdd|main/ipc/cap.cjs|—|renderer/agents/dag-runner.mjs|
|`chat-abort`|invoke|chatAbort|main/ipc/chat.cjs|—|renderer/views/chat-tab-input.mjs, renderer/views/chat-tab-link.mjs|
|`chat-approve`|invoke|chatApprove|main/ipc/chat.cjs|—|renderer/views/chat-tab-link.mjs|
|`chat-event`|event|onChatEvent|—|main.cjs|renderer/views/chat-tab.mjs|
|`chat-live`|invoke|chatLive|main/ipc/chat.cjs|—|—|
|`chat-replay`|invoke|chatReplay|main/ipc/chat.cjs|—|renderer/views/chat-tab-link.mjs|
|`chat-send`|invoke|chatSend|main/ipc/chat.cjs|—|renderer/views/chat-tab-link.mjs|
|`checkpoint-clear`|invoke|checkpointClear|main.cjs|—|renderer/workspace/layout.js|
|`checkpoint-create`|invoke|checkpointCreate|main.cjs|—|renderer.js, renderer/agents/turns-queue.mjs, renderer/views/chat-tab-link.mjs, renderer/views/compare.mjs|
|`checkpoint-preview`|invoke|checkpointPreview|main.cjs|—|renderer/agents/turns-queue.mjs, renderer/views/changes-session.mjs, renderer/views/chat-tab-link.mjs, renderer/views/chat-tab-view.mjs 외 1|
|`checkpoint-restore`|invoke|checkpointRestore|main.cjs|—|renderer/agents/turns-queue.mjs, renderer/views/chat-tab-view.mjs|
|`claude-help`|invoke|claudeHelp|main.cjs|—|renderer.js|
|`claude-usage-scan`|invoke|claudeUsageScan|main/ipc/claude-usage.cjs|—|renderer/views/agent-usage.mjs|
|`clipboard-read`|invoke|readClipboard|main.cjs|—|renderer/core/chat-bridge.mjs, renderer/core/terminal-config.mjs|
|`close-terminal`|invoke|close|main.cjs|—|renderer.js|
|`close-terminal-confirmed`|invoke|closeConfirmed|main.cjs|—|renderer/views/area-view.mjs|
|`close-terminal-later`|invoke|closeLater|main.cjs|—|renderer.js|
|`close-to-tray`|invoke|setCloseToTray|main.cjs|—|renderer/workspace/menus.js|
|`codex-models`|invoke|codexModels|main.cjs|—|—|
|`codex-rate-limits`|event|onCodexRateLimits|—|main.cjs|—|
|`codex-usage`|invoke|codexUsage|main.cjs|—|—|
|`compare-merge-files`|invoke|compareMergeFiles|main/ipc/compare-merge.cjs|—|renderer/views/compare.mjs|
|`control-audit`|invoke|controlAudit|main.cjs|—|renderer/views/settings-hub.mjs|
|`control-get`|invoke|controlGet|main.cjs|—|renderer/workspace/sidebar-status.js|
|`control-set`|invoke|controlSet|main.cjs|—|renderer/workspace/sidebar-status.js|
|`control-token-revoke`|invoke|controlTokenRevoke|main.cjs|—|renderer/views/settings-hub.mjs|
|`control-tokens`|invoke|controlTokens|main.cjs|—|renderer/views/settings-hub.mjs|
|`conversation-delete`|invoke|conversationDelete|main/ipc/conversations.cjs|—|renderer/views/chat-tab.mjs, renderer/views/records.mjs|
|`conversation-list`|invoke|conversationList|main/ipc/conversations.cjs|—|renderer/views/chat-tab-view.mjs, renderer/views/chat-tab.mjs, renderer/views/issue-list.mjs, renderer/views/records.mjs|
|`conversation-load`|invoke|conversationLoad|main/ipc/conversations.cjs|—|renderer/views/chat-tab-link.mjs, renderer/views/chat-tab.mjs, renderer/views/dag-view.mjs, renderer/views/issue-list.mjs 외 1|
|`conversation-save`|invoke|conversationSave|main/ipc/conversations.cjs|—|renderer/views/chat-tab-link.mjs, renderer/views/chat-tab.mjs|
|`copy`|invoke|copy|main.cjs|—|renderer.js, renderer/core/chat-bridge.mjs, renderer/core/markdown.mjs, renderer/core/pty-bridge.mjs 외 22|
|`dag-fetch-pr-head`|invoke|dagFetchPrHead|main/ipc/dag.cjs|—|renderer/views/pr-links.mjs|
|`dag-goal-artifacts`|invoke|dagGoalArtifacts|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-inspect-merge`|invoke|dagInspectMerge|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-integrate`|invoke|dagIntegrate|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-merge-base`|invoke|dagMergeBase|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-node-check`|invoke|dagNodeCheck|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-node-commit`|invoke|dagNodeCommit|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-node-prepare`|invoke|dagNodePrepare|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-node-resume`|invoke|dagNodeResume|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`dag-run-start`|invoke|dagRunStart|main/ipc/dag.cjs|—|renderer/agents/dag-runner.mjs|
|`diagnostics-save`|invoke|diagnosticsSave|main/ipc/diagnostics.cjs|—|renderer/views/settings-hub.mjs|
|`diagnostics-text`|invoke|diagnosticsText|main/ipc/diagnostics.cjs|—|renderer/views/settings-hub.mjs|
|`discard-applying`|event|—|—|—|—|
|`editor-open`|invoke|editorOpen|main.cjs|—|renderer/views/files.mjs|
|`editors-list`|invoke|editorsList|main.cjs|—|renderer/views/files.mjs|
|`external-action`|event|onExternalAction|—|main.cjs|renderer/workspace/sidebar-status.js|
|`external-close`|event|onExternalClose|—|main.cjs|renderer/workspace/sidebar-status.js|
|`files-list`|invoke|filesList|main.cjs|—|renderer/views/files.mjs, renderer/views/start-dialog.mjs|
|`files-open-default`|invoke|filesOpenDefault|main.cjs|—|renderer/views/media-view.mjs|
|`files-read`|invoke|filesRead|main.cjs|—|renderer/views/files.mjs, renderer/views/markdown-edit.mjs|
|`files-read-bytes`|invoke|filesReadBytes|main.cjs|—|renderer/views/binary-diff.mjs, renderer/views/files.mjs, renderer/views/media-view.mjs|
|`files-reveal`|invoke|filesReveal|main.cjs|—|renderer/views/media-view.mjs|
|`files-search`|invoke|filesSearch|main.cjs|—|renderer/views/files.mjs|
|`files-write-markdown`|invoke|filesWriteMarkdown|main.cjs|—|renderer/views/markdown-edit.mjs|
|`folder`|invoke|folder|main.cjs|—|renderer.js, renderer/views/composer-bar.mjs, renderer/views/issue-list.mjs, renderer/views/knowledge.mjs 외 4|
|`folder-key`|invoke|folderKey|main/ipc/folder-key.cjs|—|renderer/agents/orchestrator.mjs|
|`git-activity`|invoke|gitActivity|main/ipc/git-overview.cjs|—|renderer/git/git-overview.mjs|
|`git-apply-patch`|invoke|gitApplyPatch|main/ipc/git-extra.cjs|—|renderer/git/hunk-stage.mjs|
|`git-blob`|invoke|gitBlob|main/ipc/git-extra.cjs|—|renderer/views/binary-diff.mjs, renderer/views/media-view.mjs|
|`git-branch-commits`|invoke|gitBranchCommits|main/ipc/git-extra.cjs|—|—|
|`git-branches`|invoke|gitBranches|main/ipc/git-extra.cjs|—|renderer/git/git-statusbar.mjs, renderer/views/composer-bar.mjs|
|`git-changed`|event|onGitChanged|—|main.cjs|renderer/git/git-statusbar.mjs, renderer/workspace/review.js, renderer/workspace/session-items.js|
|`git-checkout`|invoke|gitCheckout|main/ipc/git-extra.cjs|—|renderer/git/git-statusbar.mjs|
|`git-commit`|invoke|gitCommit|main.cjs|—|renderer/git/commit-box.mjs|
|`git-commit-details`|invoke|gitCommitDetails|main.cjs|—|workbench-tools.js|
|`git-create-worktree`|invoke|gitCreateWorktree|main.cjs|—|workbench-tools.js|
|`git-diff`|invoke|gitDiff|main.cjs|—|renderer/git/discard.mjs, renderer/git/hunk-stage.mjs, renderer/views/composer-suggest.mjs, renderer/views/diff-tabs.mjs 외 1|
|`git-discard`|invoke|gitDiscard|main/ipc/git-extra.cjs|—|renderer/git/changes-extra.mjs|
|`git-discard-preview`|invoke|previewDiscard|main/ipc/git-extra.cjs|—|renderer/git/discard.mjs|
|`git-discard-undo`|invoke|undoDiscard|main/ipc/git-extra.cjs|—|renderer/git/discard.mjs|
|`git-fetch`|invoke|gitFetch|main/ipc/git-extra.cjs|—|renderer/git/git-statusbar.mjs|
|`git-file-history`|invoke|gitFileHistory|main.cjs|—|renderer/workspace/review.js|
|`git-graph-apply`|invoke|gitGraphApply|main/ipc/git-overview.cjs|—|renderer/git/commit-graph.mjs|
|`git-graph-branch`|invoke|gitGraphBranch|main/ipc/git-overview.cjs|—|renderer/git/commit-graph.mjs|
|`git-graph-compare`|invoke|gitGraphCompare|main/ipc/git-overview.cjs|—|renderer/git/commit-graph.mjs|
|`git-graph-log`|invoke|gitGraphLog|main/ipc/git-overview.cjs|—|renderer/git/commit-graph.mjs|
|`git-head`|invoke|gitHead|main/ipc/git-head.cjs|—|renderer/workspace/session-items.js|
|`git-identity`|invoke|gitIdentity|main/ipc/git-overview.cjs|—|renderer/git/commit-box.mjs, renderer/git/git-overview.mjs, renderer/git/git-statusbar.mjs, renderer/views/settings/agents-tab.mjs|
|`git-issue-view`|invoke|gitIssueView|main/ipc/git-issues.cjs|—|renderer/views/issue-list.mjs|
|`git-issues`|invoke|gitIssues|main/ipc/git-issues.cjs|—|renderer/views/issue-list.mjs|
|`git-line-blame`|invoke|gitLineBlame|main.cjs|—|renderer/workspace/review.js|
|`git-list-files`|invoke|gitListFiles|main.cjs|—|renderer/views/composer-suggest.mjs, renderer/views/snippet-palette.mjs, workbench-tools.js|
|`git-project-summary`|invoke|gitProjectSummary|main/ipc/git-extra.cjs|—|renderer/views/side-panel.mjs|
|`git-pull-ff`|invoke|gitPullFf|main/ipc/git-extra.cjs|—|renderer/git/git-statusbar.mjs|
|`git-push`|invoke|gitPush|main.cjs|—|renderer/agents/dag-runner.mjs, renderer/git/commit-box.mjs, renderer/git/git-statusbar.mjs|
|`git-repo-prs`|invoke|gitRepoPrs|main/ipc/git-extra.cjs|—|renderer/workspace/sessions.js|
|`git-shortstat`|invoke|gitShortstat|main/ipc/git-extra.cjs|—|renderer/workspace/sessions.js|
|`git-ssh-check`|invoke|gitSshCheck|main/ipc/git-overview.cjs|—|renderer/git/git-overview.mjs|
|`git-stage`|invoke|gitStage|main.cjs|—|renderer/workspace/review.js|
|`git-stage-all`|invoke|gitStageAll|main.cjs|—|renderer/git/commit-box.mjs|
|`git-staged-diff`|invoke|gitStagedDiff|main/ipc/git-overview.cjs|—|renderer/git/commit-box.mjs|
|`git-stash-apply`|invoke|gitStashApply|main/ipc/git-extra.cjs|—|renderer/git/changes-extra.mjs|
|`git-stash-drop`|invoke|gitStashDrop|main/ipc/git-extra.cjs|—|renderer/git/changes-extra.mjs|
|`git-stash-list`|invoke|gitStashList|main/ipc/git-extra.cjs|—|renderer/git/changes-extra.mjs|
|`git-stash-pop`|invoke|gitStashPop|main/ipc/git-extra.cjs|—|renderer/git/changes-extra.mjs|
|`git-stash-push`|invoke|gitStashPush|main/ipc/git-extra.cjs|—|renderer/git/changes-extra.mjs, renderer/git/git-statusbar.mjs|
|`git-status`|invoke|gitStatus|main.cjs|—|renderer/views/chat-tab-link.mjs, renderer/views/chat-tab-view.mjs, renderer/views/chat-worktree.mjs, renderer/views/compare.mjs 외 5|
|`git-undo-last-commit`|invoke|gitUndoLastCommit|main/ipc/git-extra.cjs|—|—|
|`git-unstage`|invoke|gitUnstage|main.cjs|—|renderer/workspace/review.js|
|`git-watch`|invoke|gitWatch|main.cjs|—|renderer/workspace/review.js|
|`git-worktree-ff`|invoke|gitWorktreeFf|main/ipc/git-overview.cjs|—|renderer/git/worktree-table.mjs|
|`git-worktree-prune`|invoke|gitWorktreePrune|main/ipc/git-overview.cjs|—|renderer/git/worktree-table.mjs|
|`git-worktree-remove`|invoke|gitRemoveWorktree|main/ipc/git-overview.cjs|—|renderer/git/worktree-table.mjs, renderer/views/worktree-setup.mjs|
|`git-worktrees`|invoke|gitWorktreeDetails, gitWorktrees|main.cjs|—|renderer/git/worktree-table.mjs, renderer/views/worktree-setup.mjs, workbench-tools.js|
|`github-check-log`|invoke|githubCheckLog|main.cjs|—|renderer/workspace/sessions.js|
|`github-merge-methods`|invoke|githubMergeMethods|main.cjs|—|renderer/views/run-panel.mjs|
|`github-open`|invoke|githubOpen|main.cjs|—|renderer/git/commit-box.mjs, renderer/git/review-notes-panel.mjs, renderer/views/dag-view.mjs, renderer/views/issue-list.mjs 외 5|
|`github-pr-create`|invoke|githubPrCreate|main.cjs|—|renderer/agents/dag-runner.mjs, renderer/git/commit-box.mjs|
|`github-pr-details`|invoke|githubDetails|main.cjs|—|renderer/views/pr-tab.mjs, workbench-tools.js|
|`github-pr-draft`|invoke|githubPrDraft|main.cjs|—|renderer/git/commit-box.mjs|
|`github-pr-feedback`|invoke|githubPrFeedback|main.cjs|—|renderer/workspace/sessions.js, workbench-tools.js|
|`github-pr-merge`|invoke|githubPrMerge|main.cjs|—|renderer/views/run-panel.mjs|
|`github-pulls`|invoke|githubPulls|main.cjs|—|renderer/views/pr-links.mjs, renderer/workspace/review.js|
|`github-review-publish`|invoke|githubReviewPublish|main.cjs|—|renderer/git/review-notes-panel.mjs|
|`github-review-target`|invoke|githubReviewTarget|main.cjs|—|renderer/git/review-notes-panel.mjs|
|`handoff-context`|invoke|handoffContext|main/ipc/handoff.cjs|—|renderer/agents/dag-runner.mjs, renderer/agents/delegate.mjs, renderer/agents/messages.mjs, renderer/agents/orchestrator.mjs 외 1|
|`home`|invoke|home|main.cjs|—|palette.js, panels.js, renderer.js, renderer/views/start-dialog.mjs 외 3|
|`hook-refused`|event|onHookRefused|—|main.cjs|renderer/workspace/sessions.js|
|`instruction-trace`|invoke|instructionTrace|main/ipc/transcripts.cjs|—|renderer/views/instruction-box.mjs|
|`keep-terminal`|invoke|keepTerminal|main.cjs|—|renderer.js|
|`knowledge-search`|invoke|knowledgeSearch|main/ipc/knowledge.cjs|—|renderer/views/knowledge.mjs|
|`log-error`|send|logError|main.cjs|—|renderer/core/error-log.js, renderer/core/work-store.mjs|
|`logs-open`|invoke|logsOpen|main/ipc/diagnostics.cjs|—|renderer/views/settings-hub.mjs|
|`mcp-register`|invoke|mcpRegister|main.cjs|—|renderer/views/settings-hub.mjs|
|`mcp-status`|invoke|mcpStatus|main.cjs|—|renderer/views/settings-hub.mjs|
|`model-catalog`|invoke|modelCatalog|main/ipc/agent-diagnose.cjs|—|renderer/views/composer-bar.mjs, renderer/views/model-fields.mjs, renderer/views/settings/agents-tab.mjs, renderer/workspace/handoff.js|
|`note-allow-external`|invoke|noteAllowExternal|main/ipc/notes.cjs|—|workbench-tools.js|
|`note-list`|invoke|noteList|main/ipc/notes.cjs|—|workbench-tools.js|
|`note-migrate-drafts`|invoke|noteMigrateDrafts|main/ipc/notes.cjs|—|workbench-tools.js|
|`note-read`|invoke|noteRead|main/ipc/notes.cjs|—|renderer/workspace/handoff.js, renderer/workspace/menus.js, workbench-tools.js|
|`note-rename`|invoke|noteRename|main/ipc/notes.cjs|—|workbench-tools.js|
|`note-trash`|invoke|noteTrash|main/ipc/notes.cjs|—|workbench-tools.js|
|`note-write`|invoke|noteWrite|main/ipc/notes.cjs|—|renderer/workspace/menus.js, workbench-tools.js|
|`notes-folder-get`|invoke|notesFolderGet|main/ipc/notes.cjs|—|workbench-tools.js|
|`notes-folder-pick`|invoke|notesFolderPick|main/ipc/notes.cjs|—|workbench-tools.js|
|`notes-folder-set`|invoke|notesFolderSet|main/ipc/notes.cjs|—|workbench-tools.js|
|`notification-open`|event|onNotificationOpen|—|main.cjs|renderer/agents/return-flow.mjs, renderer/workspace/sessions.js|
|`notify`|invoke|notify|main.cjs|—|renderer.js, renderer/core/output-watcher.mjs|
|`onboarding-status`|invoke|onboardingStatus|main.cjs|—|renderer/views/settings/agents-tab.mjs, renderer/views/welcome-tui.mjs, renderer/workspace/start.js|
|`open-in-explorer`|invoke|openInExplorer|main/ipc/sessions.cjs|—|renderer/core/terminal-config.mjs, renderer/views/files.mjs, renderer/views/menus.mjs, renderer/views/settings-hub.mjs 외 4|
|`open-link`|invoke|openLink|main.cjs|—|renderer/core/chat-bridge.mjs, renderer/core/markdown.mjs, renderer/core/terminal-config.mjs, renderer/views/chat-turn-view.mjs 외 1|
|`open-local-preview`|invoke|openLocalPreview|main.cjs|—|renderer/views/port-banner.mjs, renderer/views/web-preview.mjs|
|`open-markdown-note`|invoke|openMarkdownNote|main.cjs|—|workbench-tools.js|
|`pipeline-list`|invoke|pipelineList|main.cjs|—|renderer/agents/dag-runner.mjs, renderer/agents/orchestrator.mjs|
|`pipeline-problems`|invoke|pipelineProblems|main.cjs|—|renderer/agents/orchestrator.mjs|
|`pipeline-receipt-add`|invoke|pipelineReceiptAdd|main.cjs|—|renderer/agents/dag-runner.mjs|
|`pipeline-receipts`|invoke|pipelineReceipts|main.cjs|—|renderer/agents/dag-runner.mjs|
|`pipeline-remove`|invoke|pipelineRemove|main.cjs|—|renderer/agents/dag-runner.mjs, renderer/agents/orchestrator.mjs|
|`pipeline-save`|invoke|pipelineSave|main.cjs|—|renderer/agents/dag-runner.mjs, renderer/agents/orchestrator.mjs|
|`preset-export`|invoke|presetExport|main/ipc/presets.cjs|—|renderer/views/preset-share.mjs|
|`preset-import`|invoke|presetImport|main/ipc/presets.cjs|—|renderer/views/preset-share.mjs|
|`preview-capture`|invoke|previewCapture|main/ipc/preview-capture.cjs|—|renderer/views/web-preview.mjs|
|`preview-log`|event|—|—|—|—|
|`preview-pick`|invoke|previewPick|main/ipc/preview-inspect.cjs|—|renderer/views/web-preview.mjs|
|`preview-pick-stop`|invoke|previewPickStop|main/ipc/preview-inspect.cjs|—|renderer/views/web-preview.mjs|
|`preview-result`|event|—|—|main.cjs|—|
|`preview-watch`|invoke|previewWatch|main/ipc/preview-inspect.cjs|—|renderer/views/web-preview.mjs|
|`project-scripts-list`|invoke|projectScriptsList|main/ipc/project-scripts.cjs|—|—|
|`prompt-theme-set`|invoke|setPromptTheme|main/ipc/window-chrome.cjs|—|renderer/core/ricing.mjs|
|`provider-catalog`|invoke|providerCatalog|main/ipc/providers.cjs|—|renderer/views/provider-ui.mjs|
|`provider-check`|invoke|providerCheck|main/ipc/providers.cjs|—|renderer/views/provider-ui.mjs|
|`provider-confirm`|invoke|providerConfirm|main/ipc/providers.cjs|—|renderer/views/chat-tab-link.mjs, renderer/views/talk-link.mjs|
|`provider-list`|invoke|providerList|main/ipc/providers.cjs|—|renderer/views/provider-ui.mjs|
|`provider-pick-command`|invoke|providerPickCommand|main/ipc/providers.cjs|—|renderer/views/provider-ui.mjs|
|`provider-remove`|invoke|providerRemove|main/ipc/providers.cjs|—|renderer/views/provider-ui.mjs|
|`provider-save`|invoke|providerSave|main/ipc/providers.cjs|—|renderer/views/provider-ui.mjs|
|`pty-ack`|send|ptyAck|main.cjs|—|renderer.js|
|`queue-load`|invoke|queueLoad|main.cjs|—|renderer/agents/turns-queue.mjs|
|`queue-save`|invoke|queueSave|main.cjs|—|renderer/agents/turns-queue.mjs|
|`related-files`|invoke|relatedFiles|main/ipc/change-insight.cjs|—|renderer/views/related-files.mjs|
|`remote-apply`|invoke|remoteApply|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-cancel`|invoke|remoteCancel|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-check`|invoke|remoteCheck|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-cleanup`|invoke|remoteCleanup|main/ipc/remote.cjs|—|—|
|`remote-diff`|invoke|remoteDiff|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-event`|event|onRemoteEvent|—|—|renderer/views/remote-ui.mjs|
|`remote-follow`|invoke|remoteFollow|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-host-remove`|invoke|remoteHostRemove|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-host-renew`|invoke|remoteHostRenew|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-host-save`|invoke|remoteHostSave|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-inspect`|invoke|remoteInspect|main/ipc/remote.cjs|—|—|
|`remote-install`|invoke|remoteInstall|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-prepare`|invoke|remotePrepare|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-start`|invoke|remoteStart|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`remote-state`|invoke|remoteState|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs, renderer/views/start-dialog.mjs|
|`remote-test-drop`|invoke|remoteTestDrop|main/ipc/remote.cjs|—|—|
|`remote-unfollow`|invoke|remoteUnfollow|main/ipc/remote.cjs|—|renderer/views/remote-ui.mjs|
|`renderer-recovered`|event|onRendererRecovered|—|main.cjs|renderer/workspace/menus.js|
|`resize`|invoke|resize|main.cjs|—|renderer.js|
|`resource-snapshot`|invoke|resources|main.cjs|—|renderer/views/resources.mjs|
|`review-diff`|invoke|reviewDiff|main/ipc/review-scope.cjs|—|renderer/views/diff-tabs.mjs|
|`review-scope`|invoke|reviewScope|main/ipc/review-scope.cjs|—|renderer/views/review-scope.mjs|
|`run-report`|invoke|runReport|main.cjs|—|renderer.js, renderer/workspace/sessions.js|
|`run-seen`|invoke|runSeen|main.cjs|—|renderer/workspace/tasks.js|
|`run-update`|event|onRunUpdate|—|main.cjs|renderer/agents/deliveries.mjs, renderer/views/agent-usage.mjs, renderer/views/review-header.mjs, renderer/views/settings/agents-tab.mjs 외 1|
|`runs-list`|invoke|runsList|main.cjs|—|renderer/views/control.mjs, renderer/views/records.mjs|
|`save`|invoke|save|main.cjs|—|renderer.js|
|`save-markdown-note`|invoke|saveMarkdownNote|main.cjs|—|workbench-tools.js|
|`scrollback-list`|invoke|scrollbackList|main.cjs|—|renderer/workspace/layout.js|
|`scrollback-load`|invoke|scrollbackLoad|main.cjs|—|renderer/workspace/layout.js, workbench-tools.js|
|`scrollback-save`|invoke|scrollbackSave|main.cjs|—|renderer/workspace/layout.js|
|`scrollback-save-later`|invoke|scrollbackSaveLater|main.cjs|—|renderer/workspace/layout.js|
|`service-adopt`|event|onServiceAdopt|—|main.cjs|renderer/workspace/menus.js|
|`service-attach`|invoke|serviceAttach|main.cjs|—|renderer.js|
|`service-config`|invoke|serviceConfig|main.cjs|—|renderer/workspace/menus.js|
|`service-live`|invoke|serviceLive|main.cjs|—|renderer.js|
|`service-recovered`|event|onServiceRecovered|—|main.cjs|renderer/workspace/menus.js|
|`service-state`|event, invoke|onServiceState, serviceState|main.cjs|main.cjs|renderer/workspace/menus.js|
|`service-stop-all`|invoke|serviceStopAll|main.cjs|—|renderer/workspace/menus.js|
|`service-warning`|event|onServiceWarning|—|main.cjs|renderer/workspace/menus.js|
|`session-forget-requests`|invoke|sessionForgetRequests|main/ipc/session-info.cjs|—|renderer/workspace/menus.js|
|`session-info-update`|event|onSessionInfoUpdate|—|—|renderer/views/session-tracker.mjs|
|`session-unwatch`|invoke|sessionUnwatch|main/ipc/session-info.cjs|—|renderer/views/session-tracker.mjs|
|`session-watch`|invoke|sessionWatch|main/ipc/session-info.cjs|—|renderer/views/session-tracker.mjs|
|`shell-profiles`|invoke|shellProfiles|main/ipc/shells.cjs|—|renderer/core/profiles.mjs|
|`sleep-mode`|invoke|sleepMode|main.cjs|—|renderer/workspace/start.js|
|`sleep-state`|event|onSleepState|—|main.cjs|renderer/workspace/start.js|
|`source-file`|invoke|sourceFile|main.cjs|—|workbench-tools.js|
|`spawn`|invoke|spawn|main.cjs|—|renderer.js|
|`state-flush`|invoke|flushState|main.cjs|—|renderer/core/store.mjs|
|`state-read`|invoke|readState|main.cjs|—|renderer/core/store.mjs|
|`state-write`|invoke|writeState|main.cjs|—|renderer/core/store.mjs|
|`status-control`|invoke|statusControl|main.cjs|—|renderer/workspace/sidebar-status.js|
|`status-info`|invoke|statusInfo|main.cjs|—|renderer/views/settings-hub.mjs|
|`status-snapshot`|send|statusSnapshot|main.cjs|—|renderer/workspace/sidebar-status.js|
|`subagent-list`|invoke|subagentList|main/ipc/transcripts.cjs|—|renderer/views/subagent-box.mjs|
|`talk-answer`|invoke|talkAnswer|main/ipc/talk.cjs|—|—|
|`talk-cancel`|invoke|talkCancel|main/ipc/talk.cjs|—|—|
|`talk-close`|invoke|talkClose|main/ipc/talk.cjs|—|—|
|`talk-event`|event|onTalkEvent|—|main.cjs|renderer/views/talk-link.mjs|
|`talk-load`|invoke|talkLoad|main/ipc/talk.cjs|—|—|
|`talk-open`|invoke|talkOpen|main/ipc/talk.cjs|—|—|
|`talk-send`|invoke|talkSend|main/ipc/talk.cjs|—|—|
|`talk-snapshot`|invoke|talkSnapshot|main/ipc/talk.cjs|—|renderer/views/talk-link.mjs|
|`talk-steer`|invoke|talkSteer|main/ipc/talk.cjs|—|—|
|`task-legacy-session`|invoke|taskLegacySession|main/ipc/sessions.cjs|—|renderer/workspace/sessions.js|
|`task-worktree-create`|invoke|taskWorktreeCreate|main.cjs|—|renderer/views/chat-worktree.mjs, renderer/workspace/handoff.js, renderer/workspace/sessions.js|
|`task-worktree-remove`|invoke|taskWorktreeRemove|main.cjs|—|renderer/views/task-manager.mjs, renderer/workspace/layout.js|
|`terminal-data`|event|onData|—|—|renderer.js|
|`terminal-exit`|event|onExit|—|main.cjs|renderer.js|
|`terminal-input`|send|input|main.cjs|—|renderer.js, renderer/agents/dag-runner.mjs, renderer/core/agent-actions.mjs, renderer/core/prefix-keys.mjs 외 8|
|`test-concerns`|invoke|testConcerns|main/ipc/change-insight.cjs|—|renderer/agents/dag-runner.mjs, renderer/views/review-header.mjs|
|`theme-changed`|event|—|—|—|—|
|`theme-export`|invoke|themeExport|main/ipc/presets.cjs|—|renderer/views/settings-hub.mjs, renderer/views/settings/cli-presets.mjs|
|`theme-get`|invoke|themeGet|main/ipc/theme.cjs|—|—|
|`theme-import`|invoke|themeImport|main/ipc/presets.cjs|—|renderer/views/settings-hub.mjs, renderer/views/settings/cli-presets.mjs|
|`theme-set`|invoke|themeSet|main/ipc/theme.cjs|—|renderer/core/theme.mjs|
|`theme:clearBackground`|invoke|clearBackground|main/ipc/theme.cjs|—|renderer/views/settings-hub.mjs|
|`theme:openUserCssDir`|invoke|openUserCssDir|main/ipc/theme.cjs|—|renderer/views/settings-hub.mjs|
|`theme:pickBackground`|invoke|pickBackground|main/ipc/theme.cjs|—|renderer/views/settings-hub.mjs|
|`theme:readBackground`|invoke|readBackground|main/ipc/theme.cjs|—|renderer/core/ricing.mjs|
|`theme:readCli`|invoke|readCliTheme|main/ipc/theme.cjs|—|renderer/views/settings/cli-themes.mjs|
|`theme:readStatus`|invoke|readCliStatus|main/ipc/theme.cjs|—|renderer/views/cli-status.mjs|
|`theme:readUserCss`|invoke|readUserCss|main/ipc/theme.cjs|—|renderer/core/ricing.mjs, renderer/views/settings-hub.mjs|
|`theme:saveCli`|invoke|saveCliTheme|main/ipc/theme.cjs|—|renderer/views/settings/cli-themes.mjs|
|`theme:saveStatus`|invoke|saveCliStatus|main/ipc/theme.cjs|—|renderer/views/cli-status.mjs|
|`theme:writeUserCss`|invoke|writeUserCss|main/ipc/theme.cjs|—|renderer/views/settings-hub.mjs|
|`transcript-list`|invoke|transcriptList|main/ipc/transcripts.cjs|—|renderer/views/records.mjs|
|`transcript-read`|invoke|transcriptRead|main/ipc/transcripts.cjs|—|renderer/views/transcripts.mjs|
|`tray-state`|invoke|setTrayState|main.cjs|—|renderer/workspace/tasks.js|
|`tree-report`|invoke|treeReport|main.cjs|—|renderer/views/compare.mjs|
|`update-check`|invoke|checkForUpdate|main/ipc/updates.cjs|—|renderer/views/settings/terminal-tab.mjs|
|`update-info`|invoke|updateInfo|main/ipc/updates.cjs|—|renderer/views/settings/terminal-tab.mjs, renderer/views/update-notice.mjs|
|`update-install`|invoke|installUpdate|main.cjs|—|renderer/views/settings/terminal-tab.mjs, renderer/views/update-notice.mjs|
|`update-notes-seen`|invoke|markUpdateNotesSeen|main/ipc/updates.cjs|—|renderer/views/update-notice.mjs|
|`update-ready`|event|onUpdateReady|—|main.cjs|renderer/views/update-notice.mjs|
|`update-state`|invoke|updateState|main/ipc/updates.cjs|—|renderer/views/update-notice.mjs|
|`update-state-changed`|event|onUpdateStateChanged|—|main.cjs|renderer/views/settings/terminal-tab.mjs|
|`update-test-state`|invoke|setUpdateTestState|main/ipc/updates.cjs|—|—|
|`verify-profile`|invoke|verifyProfile|main.cjs|—|renderer/agents/dag-runner.mjs, renderer/agents/orchestrator.mjs, renderer/views/compare.mjs, renderer/views/records.mjs 외 1|
|`window-chrome-set`|invoke|windowChromeSet|main/ipc/window-chrome.cjs|—|renderer/core/ricing.mjs|
|`work-evidence`|invoke|workEvidence|main/ipc/work-evidence.cjs|—|renderer/agents/dag-runner.mjs, renderer/agents/orchestrator.mjs, renderer/views/artifacts.mjs, renderer/views/compare.mjs 외 1|
|`worktree-hooks-preremove`|invoke|worktreeHooksPreRemove|main/ipc/worktree-setup.cjs|—|renderer/git/worktree-table.mjs, renderer/views/worktree-setup.mjs|
|`worktree-hooks-read`|invoke|worktreeHooksRead|main/ipc/worktree-setup.cjs|—|renderer/views/worktree-setup.mjs|
|`worktree-readiness`|invoke|worktreeReadiness|main/ipc/review-scope.cjs|—|renderer/views/review-header.mjs, renderer/views/worktree-setup.mjs|
|`worktree-setup-apply`|invoke|worktreeSetupApply|main/ipc/worktree-setup.cjs|—|renderer/views/worktree-setup.mjs|
|`worktree-setup-preview`|invoke|worktreeSetupPreview|main/ipc/worktree-setup.cjs|—|renderer/views/worktree-setup.mjs|

### 저장 키(localStorage) 81개

|키|선언·사용 파일|
|---|---|
|`agent-workbench-spaces-v1`|renderer/views/composer-bar.mjs|
|`agent-workbench-tasks-v1`|renderer/workspace/tasks.js|
|`hermit-agent-manifests-v1`|renderer/core/agent-detector.mjs|
|`hermit-agent-policy-v1`|renderer/core/agent-policy.mjs|
|`hermit-agent-queue-v1`|renderer/agents/turns-queue.mjs|
|`hermit-agent-queue-v2`|renderer/agents/turns-queue.mjs, renderer/core/store.mjs|
|`hermit-auto-archive-days-v1`|renderer/views/task-manager.mjs|
|`hermit-changes-status-v1`|renderer/views/changes-tree.mjs|
|`hermit-changes-tree-v1`|renderer/views/changes-tree.mjs|
|`hermit-chat-overview-v1`|renderer/views/chat-overview.mjs|
|`hermit-chat-permission-v1`|renderer/views/chat-permission.mjs|
|`hermit-chat-places-v1`|renderer/core/read-place.mjs|
|`hermit-chat-queue-v1`|renderer/views/chat-tab-input.mjs|
|`hermit-chat-v1`|renderer/core/chat-bridge.mjs|
|`hermit-cli-colors-v1`|renderer/core/cli-colors.mjs|
|`hermit-cli-presets-v1`|renderer/views/settings/cli-presets.mjs|
|`hermit-composer-open-v1`|renderer/views/composer-dock.mjs|
|`hermit-composer-presets-v1`|renderer/core/composer-queue.mjs|
|`hermit-control-view-v1`|renderer/views/control.mjs|
|`hermit-deliveries-v1`|renderer/agents/deliveries.mjs|
|`hermit-dock-default-v3`|renderer.js|
|`hermit-features-v1`|renderer/core/optional-features.mjs|
|`hermit-floating-notes-rect-v1`|workbench-tools.js|
|`hermit-folded-spaces-v1`|renderer/workspace/tasks.js|
|`hermit-git-identity-v1`|renderer/git/identity-prefs.mjs|
|`hermit-handoff-prefs-v1`|renderer/agents/quota-watch.mjs|
|`hermit-inbox-read-v1`|renderer/core/attention-inbox.mjs|
|`hermit-initial-prompt-v1`|renderer/workspace/sidebar-status.js|
|`hermit-keybindings-v1`|renderer/core/keymap.mjs, renderer/views/settings-hub.mjs|
|`hermit-knowledge-v1`|renderer/core/knowledge.mjs|
|`hermit-layout-mode-v1`|renderer/views/layout-modes.mjs|
|`hermit-limit-waits-v1`|renderer/core/limit-resume.mjs|
|`hermit-long-cmd-v1`|renderer.js|
|`hermit-messages-v1`|renderer/agents/messages.mjs|
|`hermit-model-alias-cache-v1`|renderer/views/session-tracker.mjs|
|`hermit-model-list-prefs-v1`|agents.js|
|`hermit-motion-prefs-v1`|renderer/core/terminal-model.mjs|
|`hermit-native-tui-v1`|renderer/views/hermit-tui.mjs|
|`hermit-palette-recent-v1`|palette.js|
|`hermit-pipeline-presets-v1`|renderer/agents/orchestrator.mjs|
|`hermit-port-autosplit-v1`|renderer/views/port-banner.mjs|
|`hermit-prefix-default-off-v1`|renderer/core/prefix-keys.mjs|
|`hermit-prefix-v1`|renderer/core/prefix-keys.mjs, renderer/views/settings-hub.mjs|
|`hermit-profiles-v1`|renderer/core/profiles.mjs, renderer/views/settings-hub.mjs|
|`hermit-recent-models-v1`|agents.js|
|`hermit-review-compare-v1`|renderer/views/review-scope.mjs|
|`hermit-review-marks-v1`|renderer/views/review-scope.mjs|
|`hermit-review-pending-only-v1`|renderer/views/review-scope.mjs|
|`hermit-review-scope-v1`|renderer/views/review-scope.mjs|
|`hermit-ricing-v1`|renderer/core/ricing.mjs, renderer/views/settings-hub.mjs|
|`hermit-scratch-drafts-v1`|workbench-tools.js|
|`hermit-scratch-window-v1`|renderer/views/scratch-window.mjs|
|`hermit-shell-records-v1`|renderer.js|
|`hermit-side-v1`|renderer/views/side-panel.mjs|
|`hermit-sidebar-mode-v1`|renderer/core/space-meta.mjs|
|`hermit-snippets-v1`|renderer/views/settings-hub.mjs, renderer/views/snippet-palette.mjs|
|`hermit-space-meta-v1`|renderer/core/space-meta.mjs, renderer/views/settings-hub.mjs|
|`hermit-start-v1`|renderer/views/start-dialog.mjs|
|`hermit-state-observe-v1`|renderer/core/work-store.mjs|
|`hermit-status-control-agents-v1`|renderer/workspace/sidebar-status.js|
|`hermit-status-control-v1`|renderer/workspace/sidebar-status.js|
|`hermit-statusbar-v1`|renderer/core/statusbar-config.mjs|
|`hermit-talk-agy-v1`|renderer/views/talk-link.mjs|
|`hermit-talk-v1`|renderer/views/talk-link.mjs|
|`hermit-task-meta-v1`|renderer/core/task-meta.mjs|
|`hermit-terminal-config-v1`|renderer/core/terminal-config.mjs, renderer/views/settings-hub.mjs|
|`hermit-terminal-list-v1`|renderer/core/terminal-model.mjs, renderer/views/settings-hub.mjs|
|`hermit-theme-v1`|renderer/core/theme.mjs|
|`hermit-todos-v1`|renderer/core/todo-model.mjs|
|`hermit-tui-wheel-hint-v1`|renderer/core/terminal-config.mjs|
|`hermit-usage-cache-v1`|renderer/views/agent-usage.mjs|
|`hermit-usage-prefs-v1`|renderer/views/agent-usage.mjs|
|`hermit-watchers-v1`|renderer/core/output-watcher.mjs, renderer/views/settings-hub.mjs|
|`hermit-work-groups-v1`|renderer/core/work-groups.mjs|
|`workbench-chat-settings-v1`|renderer/workspace/menus.js|
|`workbench-last-terminal-layout-v1`|workbench-tools.js|
|`workbench-markdown-notes-v1`|workbench-tools.js|
|`workbench-review-notes-v1`|renderer/git/review-notes-panel.mjs|
|`workbench-run-profiles-v1`|renderer/agents/dag-runner.mjs, renderer/agents/orchestrator.mjs, renderer/views/chat-tab-view.mjs, renderer/views/orchestration.mjs, workbench-tools.js|
|`workbench-terminal-layouts-v1`|workbench-tools.js|
|`workbench.notes-recent-v1`|workbench-tools.js|

### 단축키 41개 (keybindings.js · 재지정 hermit-keybindings-v1)

|ID|묶음|이름|기본 키|터미널 포커스 조건|
|---|---|---|---|---|
|`tab.newTerminal`|탭·패널|새 터미널 탭|Ctrl+T|!agentTerminal|
|`palette.open`|일반|명령 팔레트|Ctrl+Shift+P|always|
|`palette.openF1`|일반|명령 팔레트 (F1)|F1|always|
|`task.switch`|작업|작업으로 이동|Ctrl+K|!terminalFocus|
|`task.nextWaiting`|작업|입력 대기 중인 작업으로|Ctrl+Shift+Y|always|
|`terminal.nextAttention`|터미널|다음 실패·입력 대기 터미널로|Ctrl+Shift+J|always|
|`terminal.previousAttention`|터미널|이전 실패·입력 대기 터미널로|Ctrl+Alt+Shift+J|always|
|`tab.close`|탭·패널|현재 탭 닫기|Ctrl+W|!terminalFocus|
|`tab.closeInTerminal`|탭·패널|현재 탭 닫기 (터미널 안)|Ctrl+Shift+W|always|
|`tab.closeOthers`|탭·패널|다른 탭 닫기|없음|always|
|`tab.closeAll`|탭·패널|이 패널의 탭 모두 닫기|없음|always|
|`chat.send`|채팅|채팅으로 보내기 (지금 터미널·노트·diff)|Ctrl+Shift+M|always|
|`tab.search`|탭·패널|열린 탭 검색|Ctrl+Shift+A|always|
|`tab.reopen`|탭·패널|닫은 탭 다시 열기|Ctrl+Shift+T|always|
|`panel.splitRight`|탭·패널|오른쪽으로 분할|Ctrl+Shift+D|always|
|`panel.splitDown`|탭·패널|아래로 분할|Ctrl+Shift+E|always|
|`settings.open`|일반|설정|Ctrl+,|always|
|`file.quickOpen`|검토|파일 빠른 열기|Ctrl+P|!terminalFocus|
|`terminal.zoomIn`|터미널|글자 크게|Ctrl+=|!terminalFocus|
|`terminal.zoomOut`|터미널|글자 작게|Ctrl+-|!terminalFocus|
|`terminal.zoomReset`|터미널|글자 크기 기본|Ctrl+0|!terminalFocus|
|`tab.next`|탭·패널|최근 탭으로 (MRU)|Ctrl+Tab|always|
|`tab.previous`|탭·패널|최근 탭으로 (거꾸로)|Ctrl+Shift+Tab|always|
|`tab.stepPrevious`|탭·패널|왼쪽 탭으로|Ctrl+PageUp|always|
|`tab.stepNext`|탭·패널|오른쪽 탭으로|Ctrl+PageDown|always|
|`tab.moveLeft`|탭·패널|현재 탭 왼쪽으로 이동|Ctrl+Shift+PageUp|always|
|`tab.moveRight`|탭·패널|현재 탭 오른쪽으로 이동|Ctrl+Shift+PageDown|always|
|`scratch.toggle`|터미널|스크래치 셸 탭으로 가기·돌아오기|Ctrl+`|always|
|`scratch.newShell`|터미널|새 스크래치 셸 탭|Ctrl+Shift+`|always|
|`sidebar.projects`|일반|왼쪽 패널 접기·펼치기|Alt+1|always|
|`sidebar.review`|일반|오른쪽 패널 접기·펼치기|Alt+2|always|
|`layout.cycleMode`|보기|레이아웃 모드 전환 (Mux/Board/Mission/Review)|Ctrl+Shift+L|always|
|`review.search`|검토|작업 폴더 내용 검색|Ctrl+Shift+F|!terminalFocus|
|`git.branches`|검토|Git 브랜치 메뉴|Ctrl+Shift+B|always|
|`git.changes`|검토|Git 변경사항 탭|Ctrl+Shift+G|!terminalFocus|
|`snippet.palette`|작업|스니펫 팔레트 (@로 파일 경로)|Ctrl+Shift+S|always|
|`composer.toggle`|작업|스마트 컴포저 열기·닫기|Ctrl+Shift+Space|always|
|`terminal.previousCommand`|터미널|이전 명령으로 스크롤|Ctrl+ArrowUp|shellTerminal|
|`terminal.nextCommand`|터미널|다음 명령으로 스크롤|Ctrl+ArrowDown|shellTerminal|
|`terminal.previousFailed`|터미널|이전 실패한 명령으로|Ctrl+Shift+ArrowUp|shellTerminal|
|`terminal.nextFailed`|터미널|다음 실패한 명령으로|Ctrl+Shift+ArrowDown|shellTerminal|

### 에이전트 훅(agent-hooks.cjs → onEvent)

|훅 이벤트|화면 상태|
|---|---|
|`claude-prompt`|working|
|`claude-notification`|waiting|
|`claude-stop`|done|
|`codex-turn`|done|
|`agy-start`|working|
|`agy-stop`|done|
|`agy-error`|failed|
|`agy-quota`|failed|

### 셸 상태 표지(prompt.ps1 OSC 777 → renderer.js)

`workbench-agent` · `workbench-directory` · `workbench-prompt`

<!-- call-map:end -->
