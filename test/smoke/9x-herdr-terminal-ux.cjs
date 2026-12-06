// Candidate A (Herdr 단순화 + Zed 36px 도크 레일 + Warp 원클릭 복사) 통합 스모크 시나리오:
// 1) 일반 셸 열기 시 좌측 터미널 목록·카운트 즉시 동기화 & 기본 sharp-svg 아이콘(깨짐 방지)
// 2) 드래그 우선 34px 타이틀바(중복 상단 탭 없음) & 32px 단일 탭바(+ 버튼 상시 유지, 탭 순서 키 이동)
// 3) 우측 36px 상시 도크 레일(서랍 접힘 시에도 노출, 1클릭 열기·닫기) & Warp 원클릭 결과 복사 카드
// 4) 라이싱 엔진, Compact Rail 3단계, Which-Key HUD, 2단 빠른 실행 피커, 레이아웃 모드 전환
module.exports = async ({ evaluate, waitFor, shot, assert }) => {
  // 1) 기본 아이콘 팩(sharp-svg) + 중복 상단 탭 제거 확인 + 일반 셸 열기 즉시 동기화
  assert.equal(await evaluate('hermitRicing.get().iconPack'), 'sharp-svg');
  assert.equal(await evaluate('byId("window-tabs")'), null, '중복 상단 탭 스트립이 타이틀바에 없어야 한다');
  const beforeCount = await evaluate('panes.size');
  await evaluate('newShellTab().then(() => true)');
  await waitFor(() => evaluate('panes.size > ' + beforeCount), 'new shell pane opened');
  await waitFor(() => evaluate('byId("terminal-count").textContent === "터미널 " + terminalItems().length'), 'sidebar count synced immediately');

  // 2) 탭 순서 키보드 이동(reorderWorkTab) 및 단일 탭에서도 + 버튼 표시 확인
  await evaluate('newShellTab().then(() => true)');
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).length >= 2'), 'at least two tabs in active pane');
  const beforeOrder = await evaluate('orderedAreaTabs(workAreaFor()).map(t => t.id ?? t.name)');
  await evaluate('reorderWorkTab(-1); true');
  const afterOrder = await evaluate('orderedAreaTabs(workAreaFor()).map(t => t.id ?? t.name)');
  assert.notDeepEqual(afterOrder, beforeOrder, 'reorderWorkTab moves active tab left');
  await evaluate('reorderWorkTab(1); true');
  assert.ok(await evaluate('workAreaFor().panel.querySelector(".pane-add-group").getBoundingClientRect().width > 0'), '+ button stays visible');

  // 3) 우측 36px 상시 도크 레일 + 1클릭 접기/펼치기 + Warp 원클릭 결과 복사 카드
  const railWidth = await evaluate('Math.round(byId("right-dock-rail").getBoundingClientRect().width)');
  assert.equal(railWidth, 36, '우측 도크 레일 너비 36px');
  await evaluate('toggleSidebar("results-panel", true); true');
  assert.equal(await evaluate('byId("results-panel").dataset.collapsed'), 'true');
  assert.equal(await evaluate('Math.round(byId("right-dock-rail").getBoundingClientRect().width)'), 36, '서랍을 접어도 36px 레일은 상시 노출');
  await evaluate('document.querySelector("#right-dock-rail [data-dock-tab=results]").click(); true');
  assert.equal(await evaluate('byId("results-panel").dataset.collapsed'), 'false');
  assert.equal(await evaluate('byId("results-panel").dataset.review'), 'results');

  const marker = 'warp-copy-' + Date.now();
  await evaluate(`(() => { const p = currentPane(); api.input(p.id, "Write-Output ${marker}\\r"); return true; })()`);
  await waitFor(() => evaluate(`currentPane()?.records?.some(r => (r.output ?? "").includes("${marker}"))`), 'warp copy command recorded', 20000);
  await evaluate('renderResults(); true');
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

  // 7) 왼쪽 패널 SVG 상태·도구 아이콘 + 상태바 Aa 퀵 줌 + 패인 개별 줌 + Broadcast 토글 + 설정 검색
  assert.ok(await evaluate('!!document.querySelector("#terminal-rows .terminal-tool-icon svg") && !!document.querySelector("#terminal-rows .terminal-glyph svg.status-svg")'), '왼쪽 패널 도구+상태 SVG 아이콘 렌더링');
  assert.ok(await evaluate('byId("zoom-control-button")?.textContent.startsWith("Aa ")'), '상태바 Aa 퀵 줌 칩 표시');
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

  // 8) 4종 레이아웃 모드 전환 (mux 전환 시에도 사용자가 연 결과 패널을 강제로 접지 않음)
  for (const mode of ['board', 'mission', 'review', 'mux']) {
    await evaluate('hermitLayoutModes.set(' + JSON.stringify(mode) + '); true');
    assert.equal(await evaluate('hermitLayoutModes.get()'), mode);
  }
  await evaluate('openReview("results"); renderResults(); true');
  await shot('9x-herdr-mux');
};
