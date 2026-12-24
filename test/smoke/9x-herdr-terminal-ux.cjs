// Candidate A (Herdr 단순화 + Zed 36px 도크 레일 + Warp 원클릭 복사) 통합 스모크 시나리오:
// 1) 일반 셸 열기 시 좌측 터미널 목록·카운트 즉시 동기화 & 기본 sharp-svg 아이콘(깨짐 방지)
// 2) 드래그 우선 34px 타이틀바(중복 상단 탭 없음) & 32px 단일 탭바(+ 버튼 상시 유지, 탭 순서 키 이동)
// 3) 우측 36px 상시 도크 레일(서랍 접힘 시에도 노출, 1클릭 열기·닫기) & Warp 원클릭 결과 복사 카드
// 4) 라이싱 엔진, Compact Rail 3단계, Which-Key HUD, 2단 빠른 실행 피커, 레이아웃 모드 전환
module.exports = async ({ ui, evaluate, waitFor, shot, assert }) => {
  // 1) 기본 아이콘 팩(sharp-svg) + 중복 상단 탭 제거 확인 + 일반 셸 열기 즉시 동기화
  assert.equal(await evaluate('hermitRicing.get().iconPack'), 'sharp-svg');
  assert.equal(await evaluate('byId("window-tabs")'), null, '중복 상단 탭 스트립이 타이틀바에 없어야 한다');
  const beforeCount = await evaluate('panes.size');
  await evaluate('newShellTab().then(() => true)');
  await waitFor(() => evaluate('panes.size > ' + beforeCount), 'new shell pane opened');
  // 머리줄 글자는 보기에 따라 '프로젝트 N'·'터미널 N'이라, 터미널 개수는 data-terminal-count로 본다.
  await waitFor(() => evaluate('byId("terminal-count").dataset.terminalCount === String(terminalItems().length)'), 'sidebar count synced immediately');

  // 2) 탭 순서 키보드 이동(reorderWorkTab) 및 단일 탭에서도 + 버튼 표시 확인 + 실제 포인터 드래그 분할/병합
  await evaluate('newShellTab().then(() => true)');
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).length >= 2'), 'at least two tabs in active pane');
  const beforeOrder = await evaluate('orderedAreaTabs(workAreaFor()).map(t => t.id ?? t.name)');
  await evaluate('reorderWorkTab(-1); true');
  const afterOrder = await evaluate('orderedAreaTabs(workAreaFor()).map(t => t.id ?? t.name)');
  assert.notDeepEqual(afterOrder, beforeOrder, 'reorderWorkTab moves active tab left');
  await evaluate('reorderWorkTab(1); true');
  assert.ok(await evaluate('workAreaFor().panel.querySelector(".pane-add-group").getBoundingClientRect().width > 0'), '+ button stays visible');

  // 실제 포인터 드래그로 탭을 오른쪽 가장자리로 끌어 분할하고, 다시 중앙에 끌어 병합 복구
  const leavesBeforeDrag = await evaluate('leaves().length');
  const splitOverlayShown = await evaluate(`(() => {
    const area = workAreaFor();
    const tabEl = area.strip.querySelector('.work-tab');
    const panelRect = area.panel.getBoundingClientRect();
    const tabRect = tabEl.getBoundingClientRect();
    const sx = Math.round(tabRect.left + tabRect.width / 2), sy = Math.round(tabRect.top + tabRect.height / 2);
    const tx = Math.round(panelRect.right - 24), ty = Math.round(panelRect.top + panelRect.height / 2);
    tabEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, buttons: 1, isPrimary: true, pointerId: 11, clientX: sx, clientY: sy }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, buttons: 1, isPrimary: true, pointerId: 11, clientX: tx, clientY: ty }));
    const overlay = document.querySelector('.pane-drop-overlay');
    const shown = overlay && !overlay.hidden && overlay.textContent.includes('오른쪽');
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, buttons: 0, isPrimary: true, pointerId: 11, clientX: tx, clientY: ty }));
    return Boolean(shown);
  })()`);
  assert.equal(splitOverlayShown, true, '탭 드래그 시 전용 분할 오버레이 표시');
  await waitFor(() => evaluate('leaves().length === ' + (leavesBeforeDrag + 1)), 'tab dragged to split right');
  // 분할된 새 패널(workAreaFor().panel, 탭 1개)의 탭을 다른 패널 중앙으로 끌어 병합 복구
  const mergeOverlayShown = await evaluate(`(() => {
    const src = workAreaFor().panel;
    const dst = leaves().find(l => l !== src);
    const tabEl = src.querySelector('.work-tab');
    const tabRect = tabEl.getBoundingClientRect();
    const dstRect = dst.getBoundingClientRect();
    const sx = Math.round(tabRect.left + tabRect.width / 2), sy = Math.round(tabRect.top + tabRect.height / 2);
    const tx = Math.round(dstRect.left + dstRect.width / 2), ty = Math.round(dstRect.top + dstRect.height / 2 + 20);
    tabEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, buttons: 1, isPrimary: true, pointerId: 12, clientX: sx, clientY: sy }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, buttons: 1, isPrimary: true, pointerId: 12, clientX: tx, clientY: ty }));
    const overlay = document.querySelector('.pane-drop-overlay');
    const shown = overlay && !overlay.hidden && overlay.dataset.kind === 'merge';
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, buttons: 0, isPrimary: true, pointerId: 12, clientX: tx, clientY: ty }));
    return Boolean(shown);
  })()`);
  assert.equal(mergeOverlayShown, true, '다른 패널 중앙 드래그 시 병합 오버레이 표시');
  await waitFor(() => evaluate('leaves().length === ' + leavesBeforeDrag), 'tab dragged to center merges back');

  // 3) U4-D 통합 6칸 탭 줄(열림 시 레일 숨김) + 접힘 시 36px 도크 레일 1클릭 복원 + 결과 카드 1클릭 복사
  assert.equal(await evaluate('document.querySelectorAll("#results-panel .review-tabs button").length'), 6, '열린 패널 상단 통합 탭 줄(활동은 실행 안에 있어 6칸)');
  await evaluate('toggleSidebar("results-panel", true); true');
  assert.equal(await evaluate('byId("results-panel").dataset.collapsed'), 'true');
  assert.equal(await evaluate('Math.round(byId("right-dock-rail").getBoundingClientRect().width)'), 36, '서랍을 접으면 36px 레일 노출');
  await evaluate('document.querySelector("#right-dock-rail [data-dock-tab=results]").click(); true');
  assert.equal(await evaluate('byId("results-panel").dataset.collapsed'), 'false');
  assert.equal(await evaluate('byId("results-panel").dataset.review'), 'results');

  await evaluate(`(() => {
    const shell = [...panes.values()].filter(p => p.running && p.launcher === 'shell' && p.tab?.workArea).at(-1);
    if (shell) { activateWorkAreaTab(shell.tab); selectPane(shell, true); }
    return true;
  })()`);
  await waitFor(() => evaluate('Boolean(currentPane()?.running && currentPane()?.atPrompt)'), 'shell pane ready at prompt');
  await new Promise(r => setTimeout(r, 250));
  const marker = 'warp-copy-' + Date.now();
  await evaluate(`(() => { const p = currentPane(); api.input(p.id, 'Write-Output ("' + ${JSON.stringify(marker)} + ':" + $env:HERMIT_ENV)\\r'); return true; })()`);
  await waitFor(() => evaluate(`currentPane()?.records?.some(r => (r.output ?? "").includes("${marker}:1"))`), 'warp copy command & HERMIT_ENV=1 recorded', 25000);
  await evaluate('renderResults(); true');
  await ui.showRecords();
  const quickBtn = '[...document.querySelectorAll("#commands .result-row")].at(-1)?.querySelector("[data-quick-copy=output]")';
  assert.equal(await evaluate('!!(' + quickBtn + ') && !(' + quickBtn + ').disabled'), true, '원클릭 출력 복사 버튼 활성화');
  await evaluate(quickBtn + '.click(); true');
  await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("출력을 복사했습니다"))'), '1-click output copied toast');

  // 4) 라이싱 엔진 즉시 적용 및 복원
  await evaluate('hermitRicing.update({ borderStyle: "glow", paneGap: 8, statusbarStyle: "powerline", iconPack: "ascii", chromeFont: "mono" }); true');
  assert.deepEqual(await evaluate('[document.documentElement.dataset.borderStyle, document.documentElement.dataset.statusbarStyle, document.documentElement.dataset.iconPack, document.documentElement.dataset.chromeFont]'),
    ['glow', 'powerline', 'ascii', 'mono']);
  await evaluate('hermitRicing.reset(); true');

  // 5) Compact Rail 3단계 순환 후 복원
  await evaluate('cycleSidebarRail(); true');
  assert.equal(await evaluate('document.body.classList.contains("compact-workspaces-panel")'), true);
  await evaluate('cycleSidebarRail(); cycleSidebarRail(); true');
  assert.equal(await evaluate('!document.body.classList.contains("compact-workspaces-panel") && byId("workspaces-panel").dataset.collapsed === "false"'), true);

  // 6) Which-Key HUD & 2단 빠른 실행 피커
  await evaluate('hermitPrefix.toggleHelp(); true');
  assert.equal(await evaluate('!byId("which-key-hud").hidden'), true);
  await evaluate('hermitPrefix.toggleHelp(); true');
  assert.equal(await evaluate('byId("which-key-hud").hidden'), true);

  await evaluate('openQuickLauncher(); true');
  assert.equal(await evaluate('byId("command-palette").matches(":popover-open") && !!byId("palette-preview").textContent.trim()'), true);
  await evaluate('byId("command-palette").hidePopover(); true');

  // 7) 왼쪽 패널 Spaces 트리 + SVG 상태·도구 아이콘 + 상태바 Aa 퀵 줌(열림/닫힘·잘림 없음) + 전역 Esc 결과 선택 해제 + Broadcast + 설정 검색
  await ui.showLeft();
  const [spaceHead, spaceButton] = ui.next ? ['#side-next .sn-card', '#side-next .sn-card .sn-head-main'] : ['#terminal-rows .space-group-head', '#terminal-rows .space-group-btn'];
  const foldedNow = () => evaluate(`document.querySelector('${spaceHead}')?.dataset.folded ?? 'false'`);
  assert.ok(await evaluate(`!!document.querySelector('${spaceHead}') && !!document.querySelector('${ui.next ? '#side-next .sn-card .sn-row' : '#terminal-rows .terminal-row[data-in-space=true]'}')`), 'Spaces 프로젝트 → 하위 터미널 트리 렌더링');
  await evaluate(`document.querySelector('${spaceButton}').click(); true`);
  await waitFor(async () => await foldedNow() === 'true', 'Space 클릭으로 접힘');
  await evaluate(`document.querySelector('${spaceButton}').click(); true`);
  await waitFor(async () => await foldedNow() === 'false', 'Space 재클릭으로 펼침');

  assert.ok(await evaluate(`!!document.querySelector('${ui.list} .agent-tile svg') && !!document.querySelector('${ui.list} ${ui.next ? '.sn-when' : '.terminal-glyph'}')`), '왼쪽 패널 도구 SVG와 상태 슬롯 렌더링');
  assert.ok(await evaluate('byId("zoom-control-button")?.textContent.startsWith("Aa ")'), '상태바 Aa 퀵 줌 칩 텍스트 유지');
  assert.equal(await evaluate('getComputedStyle(byId("zoom-control-popover")).display'), 'none', 'Aa 팝오버 닫힘 시 display:none');
  // Stage 1: 시스템 도구 팝오버(#status-system-button) 또는 직접 showPopover로 글자 크기 팝오버 열기
  await evaluate('byId("status-system-button").click(); true');
  await waitFor(() => evaluate('byId("status-system-menu").matches(":popover-open")'), 'system tools menu open');
  await evaluate('byId("status-system-menu").querySelector(".status-sys-item").click(); true');
  await waitFor(() => evaluate('byId("zoom-control-popover").matches(":popover-open")'), 'zoom popover open from system menu');
  assert.ok(await evaluate('byId("zoom-control-popover").getBoundingClientRect().right <= innerWidth + 1'), 'Aa 팝오버 우측 잘림 없음');
  await evaluate('byId("zoom-control-popover").querySelector(".zoom-pop-close").click(); true');
  assert.equal(await evaluate('byId("zoom-control-popover").matches(":popover-open") || getComputedStyle(byId("zoom-control-popover")).display !== "none"'), false, 'Aa 팝오버 X 버튼으로 닫힘');

  await ui.hideLeft();
  // 결과 선택 후 포커스가 복사 버튼에 있어도 전역 Esc로 선택 해제
  await ui.selecting(true);
  await evaluate('openReview("results"); renderResults(); const row = document.querySelector("#commands .result-row"); if (row) { row.querySelector("input[type=checkbox]").click(); byId("copy").focus(); } true');
  assert.ok(await evaluate('filteredResults().some(r => r.selected)'), '결과 선택됨');
  await evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); true');
  assert.equal(await evaluate('filteredResults().some(r => r.selected)'), false, '복사 버튼 포커스 상태에서 Esc로 전체 선택 해제');
  await ui.selecting(false);

  await evaluate('hermitTerminalConfig.zoomPane(currentPane(), -1); true');
  assert.equal(await evaluate('byId("zoom-control-button")?.dataset.overridden'), 'true', '패인 개별 글자 크기 표시');
  await evaluate('hermitTerminalConfig.zoomPane(currentPane(), 0); true');
  assert.equal(await evaluate('byId("zoom-control-button")?.dataset.overridden'), 'false');

  await evaluate('hermitBroadcast.set(true); true');
  assert.equal(await evaluate('document.body.classList.contains("broadcast-input") && !byId("status-broadcast-badge").hidden'), true);
  await evaluate('hermitBroadcast.set(false); true');

  await evaluate('openAppSettings(); true');
  await evaluate('byId("settings-hub-search").value = "글자 크기"; byId("settings-hub-search").dispatchEvent(new Event("input")); true');
  assert.ok(await evaluate('!document.querySelector("[data-settings-pane=terminal]").hidden'), '설정 복합어 검색(글자 크기)이 터미널 탭 항목을 노출');
  await evaluate('byId("app-settings").close(); true');

  // 7b) M2: 스마트 컴포저 열기·/프리셋 자동완성·대기열 적재 + 글로벌 승인 바 표시
  await evaluate('hermitComposerDock.setOpen(true); true');
  assert.equal(await evaluate('hermitComposerDock.isOpen() && !byId("composer-dock").hidden'), true, '스마트 컴포저 열림');
  await evaluate('byId("composer-input").value = "/rev"; byId("composer-input").selectionStart = byId("composer-input").selectionEnd = 4; byId("composer-input").dispatchEvent(new Event("input")); true');
  await waitFor(() => evaluate('!document.querySelector(".composer-suggest").hidden && document.querySelectorAll(".composer-suggest-item").length >= 1'), 'composer slash preset popup');
  await evaluate('hermitComposerDock.queue.setPaused(currentPane().id, true); hermitComposerDock.queue.enqueue(currentPane().id, { text: "queued-step-1" }); hermitComposerDock.sync(); true');
  assert.ok(await evaluate('!document.querySelector(".composer-queue-bar").hidden && document.querySelector(".composer-queue-bar").textContent.includes("대기열 1")'), '컴포저 프롬프트 대기열 표시');
  await evaluate('hermitComposerDock.queue.clear(currentPane().id); hermitComposerDock.queue.setPaused(currentPane().id, false); hermitComposerDock.setOpen(false); true');

  // Detection Manifest 기반 대기 알림: 사이드바가 열려 있으면 통합 Needs-you 배너에만 표시(중복 숨김), 접으면 글로벌 승인 바 자동 노출
  // 앞에서 남은 실패가 있으면 띠는 그것을 계속 보인다. 대기가 풀리면 띠가 대기 전 내용으로 정확히 돌아가야 한다.
  if (ui.next) {
    // 새 화면: 왼쪽 '기다리는 일'에 오르고, 목록을 접어도 아래 상태줄 칩이 알린다. 위쪽 승인 바는 없다.
    const id = await evaluate('currentPane().id');
    const mine = () => evaluate(`(() => { document.querySelector('#side-next .sn-need-more[aria-expanded=false]')?.click(); return [document.querySelectorAll('#side-next .sn-need-row[data-kind=waiting][data-key*="${id}"]').length, byId('status-attention').hidden, byId('status-attention').textContent, byId('approval-dock').hidden]; })()`);
    const before = await mine();
    assert.equal(before[0], 0);
    await evaluate('currentPane().detectedState = "waiting"; currentPane().detectedSummary = "Allow running npm test? (y/n)"; tasksSidebar(); hermitApprovalDock.sync(); true');
    const during = await mine();
    assert.deepEqual([during[0], during[1], during[3]], [1, false, true], JSON.stringify(during));
    await evaluate('toggleSidebar("workspaces-panel", true); hermitApprovalDock.sync(); true');
    assert.deepEqual((await mine()).slice(1), during.slice(1), '목록을 접어도 상태줄 칩은 그대로다');
    await evaluate('toggleSidebar("workspaces-panel", false); currentPane().detectedState = undefined; currentPane().detectedSummary = ""; tasksSidebar(); true');
    assert.deepEqual(await mine(), before, '대기가 풀리면 빠진다');
  } else {
  const attentionNow = () => evaluate('JSON.stringify([byId("sidebar-attention-box").hidden, byId("sidebar-attention-box").textContent])');
  await evaluate('tasksSidebar(); true');
  const attentionBefore = await attentionNow();
  await evaluate('currentPane().detectedState = "waiting"; currentPane().detectedSummary = "Allow running npm test? (y/n)"; tasksSidebar(); hermitApprovalDock.sync(); true');
  assert.equal(await evaluate('!byId("sidebar-attention-box").hidden && byId("approval-dock").hidden'), true, '사이드바 열림 시 통합 Needs-you만 노출');
  await evaluate('toggleSidebar("workspaces-panel", true); hermitApprovalDock.sync(); true');
  assert.ok(await evaluate('!byId("approval-dock").hidden && byId("approval-dock").textContent.includes("Allow running npm test?")'), '사이드바 접힘 시 글로벌 원클릭 승인 바 표시');
  await evaluate('currentPane().detectedState = undefined; currentPane().detectedSummary = ""; tasksSidebar(); hermitApprovalDock.sync(); toggleSidebar("workspaces-panel", false); true');
  assert.equal(await evaluate('byId("approval-dock").hidden'), true, 'waiting 해제 시 승인 바 숨김');
  assert.equal(await attentionNow(), attentionBefore, 'waiting 해제 시 Needs-you에서 대기가 빠짐');
  }

  // 7c) M3: Orca 스타일 네이티브 채팅 UI 탭 생성 + 마크다운·도구 호출 렌더링 + [터미널로 전환] 버튼 확인
  await evaluate(`(() => {
    const ctl = openAgentChatTab({ provider: 'claude', cwd: currentPane()?.cwd });
    window.__m3Chat = ctl;
    const turn = { id: 't-smoke', userText: '코드 설명해 줘', attachments: [], checkpoint: null, assistantText: '', tools: [], status: 'streaming', startedAt: Date.now(), durationMs: 0 };
    ctl.turns.push(turn);
    ctl.renderTurnDom(turn);
    ctl.onEvent({ type: 'session', sessionId: '11111111-2222-3333-4444-555555555555' });
    turn.tools.push({ id: 'tu1', name: 'Read', input: 'renderer.js', output: 'ok', done: true, isError: false });
    turn.assistantText = '### 요약\\n\\n\`\`\`js\\nconsole.log("hermit");\\n\`\`\`';
    turn.status = 'done';
    turn.durationMs = 800;
    ctl.renderTurnDom(turn);
    return true;
  })()`);
  assert.ok(await evaluate('!!document.querySelector(".agent-chat-tab .chat-code-block") && document.querySelector(".agent-chat-tab .chat-tools-details summary")?.textContent.includes("읽기 1") && document.querySelector(".agent-chat-tab .chat-session-pill")?.textContent.includes("11111111")'), '네이티브 채팅 UI 마크다운 코드블록·작업 블록·세션 배지 렌더링');
  await evaluate('if (window.__m3Chat?.tab) removeWorkAreaTab(window.__m3Chat.tab); delete window.__m3Chat; true');

  // 8) 4종 레이아웃 모드 전환 (mux 전환 시에도 사용자가 연 결과 패널을 강제로 접지 않음)
  for (const mode of ['board', 'mission', 'review', 'mux']) {
    await evaluate('hermitLayoutModes.set(' + JSON.stringify(mode) + '); true');
    assert.equal(await evaluate('hermitLayoutModes.get()'), mode);
  }
  await evaluate('openReview("results"); renderResults(); true');
  await shot('9x-herdr-mux');
};
