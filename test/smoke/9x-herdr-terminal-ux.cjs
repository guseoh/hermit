// Herdr 스타일 터미널 UI/UX & 라이싱 통합 스모크 시나리오 (Phase 1~5):
// 1) 일반 셸 열기 시 좌측 터미널 목록·카운트 즉시 동기화(터미널 0 버그 회귀 방지)
// 2) 라이싱 엔진(스킴↔크롬 동기화, 패인 간격, 테두리, 상태줄 스킨, 아이콘 팩)
// 3) SPACES 트리 및 Compact Rail 3단계 전환
// 4) Ctrl+B Which-Key HUD & 2단 Fuzzy Picker (빠른 실행)
// 5) 4종 레이아웃 모드(mux · board · mission · review) 전환
module.exports = async ({ evaluate, waitFor, shot, assert }) => {
  // 1) 일반 셸 열기 → 좌측 목록 카운트 즉시 반영
  const beforeCount = await evaluate('panes.size');
  await evaluate('newShellTab().then(() => true)');
  await waitFor(() => evaluate('panes.size > ' + beforeCount), 'new shell pane opened');
  await waitFor(() => evaluate('byId("terminal-count").textContent === "터미널 " + terminalItems().length'), 'sidebar count synced immediately');

  // 2) 라이싱 엔진 즉시 적용 및 복원
  await evaluate('hermitRicing.update({ borderStyle: "glow", paneGap: 8, statusbarStyle: "powerline", iconPack: "ascii" }); true');
  assert.deepEqual(await evaluate('[document.documentElement.dataset.borderStyle, document.documentElement.dataset.statusbarStyle, document.documentElement.dataset.iconPack]'),
    ['glow', 'powerline', 'ascii']);
  await evaluate('hermitRicing.reset(); true');

  // 3) Compact Rail 3단계 순환 후 복원
  await evaluate('cycleSidebarRail(); true');
  assert.equal(await evaluate('document.body.classList.contains("compact-workspaces-panel")'), true);
  await evaluate('cycleSidebarRail(); cycleSidebarRail(); true');
  assert.equal(await evaluate('!document.body.classList.contains("compact-workspaces-panel") && byId("workspaces-panel").dataset.collapsed === "false"'), true);

  // 4) Which-Key HUD & 2단 빠른 실행 피커
  await evaluate('hermitPrefix.toggleHelp(); true');
  assert.equal(await evaluate('!byId("which-key-hud").hidden'), true);
  await evaluate('hermitPrefix.toggleHelp(); true');
  assert.equal(await evaluate('byId("which-key-hud").hidden'), true);

  await evaluate('openQuickLauncher(); true');
  assert.equal(await evaluate('byId("command-palette").matches(":popover-open") && !!byId("palette-preview").textContent.trim()'), true);
  await evaluate('byId("command-palette").hidePopover(); true');

  // 5) 4종 레이아웃 모드 전환
  for (const mode of ['board', 'mission', 'review', 'mux']) {
    await evaluate('hermitLayoutModes.set(' + JSON.stringify(mode) + '); true');
    assert.equal(await evaluate('hermitLayoutModes.get()'), mode);
  }
  await shot('9x-herdr-mux');
};
