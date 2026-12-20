// Task 03.1: 열린 탭 검색 — 작업 영역 탭과 스크래치 셸 탭을 한 목록에서 찾고, 고르면 그 탭으로, 취소하면 그대로.
module.exports = async ({ evaluate, waitFor, assert, fixtures }) => {
  const [codex, claude] = fixtures;
  await evaluate('activateWorkAreaTab(sessionTabs.get(' + JSON.stringify(codex.id) + ')); true');
  await evaluate('newDockTerminal(' + JSON.stringify(codex.cwd) + ').then(() => true)');
  await waitFor(() => evaluate('scratchShellTabs().length === 1'), 'scratch shell');
  await evaluate('activateWorkAreaTab(sessionTabs.get(' + JSON.stringify(codex.id) + ')); true');
  try {
    const listed = () => evaluate('[...document.querySelectorAll("#command-palette-list .palette-item")].map(item => item.textContent)');
    await evaluate('openPalette("tabs"); true');
    const all = await listed();
    assert.ok(all.some(text => text.includes(claude.name)), '작업 탭이 보인다: ' + JSON.stringify(all));
    // 스크래치 셸은 이제 일반 탭이라(2026-12-20) 다른 터미널 탭처럼 제목으로 보인다.
    const scratchLabel = await evaluate('tabLabel(scratchShellTabs()[0])');
    assert.ok(all.some(text => text.startsWith(scratchLabel)), '스크래치 셸이 보인다: ' + scratchLabel + ' ' + JSON.stringify(all));

    // 취소: 지금 탭이 그대로다.
    const before = await evaluate('workAreaFor().current?.task?.id ?? null');
    await evaluate('document.querySelector("#command-palette input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true');
    await waitFor(() => evaluate('!byId("command-palette").matches(":popover-open")'), 'palette closed');
    assert.equal(await evaluate('workAreaFor().current?.task?.id ?? null'), before);

    // 이름으로 찾아 Enter → 그 작업 탭으로 간다.
    await evaluate('openPalette("tabs"); true');
    await evaluate(`(() => { const input = document.querySelector("#command-palette input"); input.value = ${JSON.stringify(claude.name)}; input.dispatchEvent(new Event("input")); return true; })()`);
    const found = await listed();
    assert.ok(found[0]?.startsWith(claude.name), '제목이 맞는 탭이 먼저: ' + JSON.stringify(found));
    await evaluate('document.querySelector("#command-palette input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); true');
    await waitFor(() => evaluate('workAreaFor().current?.task?.id === ' + JSON.stringify(claude.id)), 'moved to claude task');
  } finally {
    await evaluate('byId("command-palette").hidePopover?.(); closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
  }
};
