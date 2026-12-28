// Ctrl+`(toggleTerminalPanel): 스크래치 셸은 지금 작업 영역의 일반 탭으로 열린다(2026-12-20, 예전에는 아래 서랍).
// 없으면 새로 열고, 그 탭에서 다시 누르면 직전 탭으로 돌아가며(PTY 유지), 또 누르면 같은 셸로 돌아온다.
module.exports = async ({ evaluate, waitFor, assert }) => {
  await evaluate('closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
  await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'no scratch');
  // 돌아갈 탭이 있어야 하므로, 작업 영역이 비어 있으면 셸 탭을 하나 연다.
  const opened = await evaluate('(async () => { if (workAreaFor().current) return null; const pane = await newShellTab(); return pane?.tab?.id ?? null; })()');
  await waitFor(() => evaluate('!!workAreaFor().current'), 'work tab');
  await evaluate('window.__scratchBefore = workAreaFor().current; true');
  try {
    await evaluate('toggleTerminalPanel().then(() => true)');
    await waitFor(() => evaluate('scratchShellTabs().length === 1 && scratchShellTabs()[0] === active'), 'scratch tab opened');
    assert.equal(await evaluate('byId("floating-terminal").hidden'), true, '아래 서랍을 열지 않는다');
    assert.equal(await evaluate('scratchShellTabs()[0].workArea === workAreaFor()'), true, '지금 작업 영역의 탭이다');
    const pane = 'scratchShellTabs()[0].activePane';
    await waitFor(() => evaluate(pane + '.running && ' + pane + '.atPrompt === true'), 'scratch at prompt');
    const id = await evaluate(pane + '.id');

    await evaluate('toggleTerminalPanel().then(() => true)');
    await waitFor(() => evaluate('workAreaFor().current === __scratchBefore'), 'back to previous tab');
    assert.equal(await evaluate(pane + '.running'), true, '돌아가도 셸은 돈다');

    await evaluate('toggleTerminalPanel().then(() => true)');
    await waitFor(() => evaluate('scratchShellTabs()[0] === active'), 'scratch shown again');
    assert.equal(await evaluate('scratchShellTabs().length'), 1);
    assert.equal(await evaluate(pane + '.id'), id, '같은 셸로 돌아온다');
  } finally {
    await evaluate('delete window.__scratchBefore; true');
    await evaluate('closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
    if (opened) await evaluate('closeWorkAreaItems([tabs.get(' + JSON.stringify(opened) + ')]).then(() => true)');
  }
};
