// Task 03.2: Ctrl+`(toggleTerminalPanel) — 스크래치가 없으면 선택 화면 없이 셸을 열고,
// 포커스가 있을 때 누르면 숨기며(PTY 유지), 다시 누르면 같은 셸로 돌아온다.
module.exports = async ({ evaluate, waitFor, assert }) => {
  await evaluate('closeWorkAreaItems(dockTabs()).then(() => { setDrawer(false); return true; })');
  await waitFor(() => evaluate('dockTabs().length === 0 && byId("floating-terminal").hidden'), 'no scratch');
  try {
    await evaluate('toggleTerminalPanel().then(() => true)');
    await waitFor(() => evaluate('dockTabs().length === 1 && !byId("floating-terminal").hidden'), 'scratch opened');
    assert.equal(await evaluate('byId("empty-terminal").hidden'), true, '선택 화면을 거치지 않는다');
    const pane = 'dockTabs()[0].activePane';
    await waitFor(() => evaluate(pane + '.running && ' + pane + '.atPrompt === true'), 'scratch at prompt');
    const id = await evaluate(pane + '.id');

    await evaluate(pane + '.terminal.focus(); true');
    await waitFor(() => evaluate('byId("floating-terminal").contains(document.activeElement)'), 'scratch focused');
    await evaluate('toggleTerminalPanel().then(() => true)');
    await waitFor(() => evaluate('byId("floating-terminal").hidden'), 'scratch hidden');
    assert.equal(await evaluate('byId("floating-terminal").contains(document.activeElement)'), false, '포커스를 작업 영역에 돌려준다');
    assert.equal(await evaluate(pane + '.running'), true, '숨겨도 셸은 돈다');

    await evaluate('toggleTerminalPanel().then(() => true)');
    await waitFor(() => evaluate('!byId("floating-terminal").hidden'), 'scratch shown again');
    assert.equal(await evaluate('dockTabs().length'), 1);
    assert.equal(await evaluate(pane + '.id'), id, '같은 셸로 돌아온다');
  } finally {
    await evaluate('closeWorkAreaItems(dockTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('dockTabs().length === 0'), 'scratch cleaned');
  }
};
