// 가운데 탭 줄(설계 §3.3): 오른쪽 단추는 ⋯ 하나, 그 메뉴에 터미널 동작·분할·배치 프리셋.
// 배치 프리셋은 탭 DOM만 옮긴다: 새 PTY를 띄우지 않고(pane ID·spawn 호출 수 그대로), 터미널은 계속 응답한다.
// 탭 기호는 왼쪽 목록과 같은 모델 상태다.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, sleep }) => {
  const menuLabels = 'document.querySelector(".context-menu").matches(":popover-open") ? [...document.querySelectorAll(".context-menu button")].map(b => b.textContent) : null';
  const before = await evaluate(`(() => {
    window.__spawnCount = 0;
    if (!window.__spawnWrapped) { const spawn = api.spawn; api.spawn = (...args) => { window.__spawnCount++; return spawn(...args); }; window.__spawnWrapped = true; }
    return { leaves: leaves().length, tabs: allWorkAreaTabs().length, panes: [...panes.keys()].sort() };
  })()`);
  assert.ok(before.tabs >= 3, '탭이 셋 이상이어야 시험이 된다: ' + before.tabs);

  // 탭 줄 오른쪽: 보이는 아이콘 단추는 ⋯ 하나.
  const visibleButtons = await evaluate(`leaves().map(leaf => [...leaf.querySelectorAll(":scope > .pane-tabbar .pane-tab-actions button, :scope > .pane-tabbar .pane-bar-actions button")].filter(b => b.getClientRects().length).map(b => b.getAttribute("aria-label")))`);
  for (const labels of visibleButtons) assert.deepEqual(labels.filter(label => label), ui.next ? [] : ['메뉴 (분할·배치·터미널 동작)'], JSON.stringify(visibleButtons));
  // 새 화면의 ⋯는 탭 줄이 아니라 패널 머리에 하나씩 있다.
  if (ui.next) assert.deepEqual(await evaluate('leaves().map(leaf => [...leaf.querySelectorAll(".pane-head [data-act=menu]")].filter(b => b.getClientRects().length).length)'), visibleButtons.map(() => 1));

  // ⋯ 메뉴: 지금 터미널의 동작이 위, 분할·프리셋이 아래.
  await evaluate(`(() => { const pane = [...panes.values()].find(p => p.tab.workArea); selectTab(pane.tab, false); selectPane(pane, true); return true; })()`);
  await evaluate('workAreaFor().panel.querySelector("' + (ui.next ? '.pane-head [data-act=menu]' : '.pane-bar-actions .icon-button') + '").click(); true');
  await waitFor(() => evaluate('!!(' + menuLabels + ')'), 'panel menu open');
  const labels = await evaluate(menuLabels);
  // 새 화면은 같은 일을 하위 목록으로 묶고 단축키를 오른쪽 칸에 따로 쓴다.
  const has = label => (ui.next ? labels.some(text => text.startsWith(label)) : labels.includes(label));
  const [copyScreen, splitRight] = ui.next ? ['현재 화면', '오른쪽으로 분할'] : ['현재 화면 복사', '오른쪽으로 분할 (Ctrl+Shift+D)'];
  for (const label of [copyScreen, splitRight, ...(ui.next ? ['열린 탭 검색', '2열', '2×2', '왼쪽 큰 1 + 오른쪽 2'] : ['열린 탭 검색 (Ctrl+Shift+A)', '배치: 2열', '배치: 2×2', '배치: 왼쪽 큰 1 + 오른쪽 2']), '현재 배치 저장']) {
    assert.ok(has(label), label + ' in ' + JSON.stringify(labels));
  }
  assert.ok(labels.findIndex(text => text.startsWith(copyScreen)) < labels.findIndex(text => text.startsWith(splitRight)), '터미널 동작이 위');
  await evaluate('document.querySelector(".context-menu").hidePopover(); true');

  // 2×2: 칸 = min(4, 탭 수). 탭이 모두 남고 PTY는 새로 뜨지 않는다.
  assert.equal(await evaluate('applyLayoutPreset("grid")'), true);
  const grid = await evaluate(`({ leaves: leaves().length, tabs: allWorkAreaTabs().length, panes: [...panes.keys()].sort(), spawns: window.__spawnCount,
    shape: [...panelTree.querySelectorAll(".workspace-split")].map(s => s.dataset.axis) })`);
  assert.equal(grid.leaves, Math.min(4, before.tabs));
  assert.equal(grid.tabs, before.tabs);
  assert.deepEqual(grid.panes, before.panes);
  assert.equal(grid.spawns, 0, '프리셋은 PTY를 새로 띄우지 않는다');
  if (grid.leaves === 4) assert.deepEqual(grid.shape, ['horizontal', 'vertical', 'vertical']);
  // 칸마다 보이는 탭이 하나 있고 크기가 있다.
  const sizes = await evaluate('leaves().map(leaf => { const r = leaf.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), !!leaf.workArea.current]; })');
  for (const [w, h, current] of sizes) assert.ok(w > 100 && h > 100 && current, JSON.stringify(sizes));
  await shot('9k-preset-grid');

  // 옮긴 터미널이 계속 응답한다.
  const marker = 'preset-alive-' + Date.now();
  await evaluate(`(() => { const pane = [...panes.values()].find(p => p.tab.workArea && !isAgentLauncher(p.launcher) && !p.exited); window.__presetPane = pane.id;
    api.input(pane.id, "Write-Output ${marker}\\r"); return true; })()`);
  await waitFor(() => evaluate(`(() => { const pane = panes.get(window.__presetPane); const b = pane.terminal.buffer.active; for (let i = 0; i < b.length; i++) if (b.getLine(i)?.translateToString(true).includes("${marker}")) return true; return false; })()`), 'moved terminal still answers', 20000);

  // 왼쪽 큰 1 + 오른쪽 2, 그리고 2열.
  assert.equal(await evaluate('applyLayoutPreset("main-side")'), true);
  assert.equal(await evaluate('leaves().length'), Math.min(3, before.tabs));
  assert.equal(await evaluate('applyLayoutPreset("columns")'), true);
  assert.equal(await evaluate('leaves().length'), 2);
  assert.equal(await evaluate('allWorkAreaTabs().length'), before.tabs);
  assert.equal(await evaluate('window.__spawnCount'), 0);

  // 탭 기호 = 모델 상태: 셸의 마지막 명령이 실패하면(안 봄) 탭에도 실패 기호.
  const failedGlyph = await evaluate(`(() => { const pane = panes.get(window.__presetPane);
    pane.lastResult = { ok: false, at: Date.now(), duration: 10, seen: false, command: "x" }; tasksSidebar();
    const tab = [...panelTree.querySelectorAll(".work-tab")].find(el => el.workspaceTab === pane.tab);
    const glyph = tab.querySelector(".state-glyph").dataset.state;
    pane.lastResult.seen = true; tasksSidebar();
    return [glyph, tab.isConnected ? [...panelTree.querySelectorAll(".work-tab")].find(el => el.workspaceTab === pane.tab).querySelector(".state-glyph").dataset.state : ""]; })()`);
  assert.deepEqual(failedGlyph, ['failed', 'idle']);
  await sleep(100);
};
