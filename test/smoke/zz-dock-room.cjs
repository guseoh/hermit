// 세 칸으로 나눈 화면에서 오른쪽 패널을 열면 마지막 칸을 덮지 않고 나란히 선다. 닫으면 왼쪽 목록과 칸 너비가 돌아온다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert }) => {
  const wasReview = await evaluate('localStorage.getItem("collapsed-results-panel")');
  let ids = [];
  const look = () => evaluate(`(() => { const box = node => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; };
    return { overlay: document.body.dataset.overlay ?? null, side: document.body.dataset.left, dock: box(byId('results-panel')), columns: leaves().map(box),
      cells: ${JSON.stringify(ids)}.map(id => { const terminal = panes.get(id).terminal; return { cols: terminal.cols, spill: Math.round(terminal.element.querySelector('.xterm-screen').getBoundingClientRect().right - panes.get(id).tab.workArea.panel.getBoundingClientRect().right) }; }) }; })()`);
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1856, height: 1015, deviceScaleFactor: 1, mobile: false });
    // 화면만 넓게 흉내 내면 창 단추 자리가 실제 창의 폭으로 계산된다. 실제 폭으로 고정한다(zz-1b-fixes와 같다).
    await evaluate('document.documentElement.style.setProperty("--caption-w", "138px"); 0');
    await evaluate('toggleSidebar("results-panel", true); toggleSidebar("workspaces-panel", false); 0');
    await evaluate(`(() => { for (const leaf of leaves().slice(1)) for (const tab of [...leaf.workArea.tabs]) moveWorkAreaTab(tab, leaves()[0]); return 0; })()`);
    await waitFor(() => evaluate('leaves().length === 1'), 'single column');
    ids = await evaluate(`(async () => { const a = await newShellTab(tasks[0].cwd); const b = await newSplitTerminal(a.tab.workArea.panel, 'right', a.cwd, 'shell'); const c = await newSplitTerminal(b.tab.workArea.panel, 'right', a.cwd, 'shell'); return [a.id, b.id, c.id]; })()`);
    await waitFor(() => evaluate(`${JSON.stringify(ids)}.every(id => panes.get(id)?.atPrompt)`), 'three shells', 30000);
    await evaluate(`(() => { const nodes = document.querySelectorAll('#panel-tree .workspace-split'); setWorkspaceRatio(nodes[0], 33.3); setWorkspaceRatio(nodes[1], 50); return 0; })()`);
    await sleep(500);
    const before = await look();
    assert.equal(before.columns.length, 3);

    await evaluate('byId("show-changes").click(); 0');
    await sleep(700);
    const open = await look();
    await shot('dock-room-open');
    assert.equal(open.overlay, null, JSON.stringify(open));
    assert.ok(open.dock.width >= 320 && open.dock.right <= 1856, JSON.stringify(open));
    assert.ok(open.columns.every(column => column.right <= open.dock.left + 1), '패널이 칸을 덮지 않는다 ' + JSON.stringify(open));
    assert.ok(open.cells.every(cell => cell.cols >= 40 && cell.spill <= 0), '터미널이 줄어든 칸에 맞는다 ' + JSON.stringify(open));

    // 위쪽 단추 묶음도 마지막 칸의 탭 줄을 덮지 않는다.
    const top = await evaluate(`({ tools: Math.round(document.querySelector('.window-tools').getBoundingClientRect().left), bar: Math.round(leaves().at(-1).querySelector('.pane-tabbar').getBoundingClientRect().right) })`);
    assert.ok(top.bar <= top.tools + 1, JSON.stringify(top));

    await evaluate('byId("show-changes").click(); 0');
    await sleep(700);
    const after = await look();
    assert.deepEqual([after.overlay, after.side, after.columns, after.cells], [null, before.side, before.columns, before.cells], '닫으면 열기 전으로 돌아온다');
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {});
    await evaluate('document.documentElement.style.removeProperty("--caption-w"); 0');
    for (const id of ids) await evaluate(`panes.has(${JSON.stringify(id)}) ? closePane(panes.get(${JSON.stringify(id)}), { confirm: false }).then?.(() => true) ?? true : true`).catch(() => {});
    await evaluate(`${wasReview === 'false' ? 'toggleSidebar("results-panel", false)' : 'toggleSidebar("results-panel", true)'}; 0`);
  }
};
