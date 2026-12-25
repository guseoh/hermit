// 상태 표시 기본 버그(Task 00) 스모크 검증:
// 훅이 알린 실패(tuiState 'failed')가 왼쪽 목록과 관제에 실패로 보인다.
module.exports = async ({ ui, evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const id = JSON.stringify(fixtures[0].id);
  const task = 'tasks.find(t => t.id === ' + id + ')';
  const setState = patch => evaluate(`(() => {
    const task = ${task};
    Object.assign(runtime(task), ${patch});
    updateTaskStatus(task);
    return true;
  })()`);
  const itemId = 'terminalItems().find(item => item.task?.id === ' + id + ')?.id';
  const row = state => evaluate(`Boolean(document.querySelector('.ct-row[data-key="row:' + ${itemId} + '"][data-state=${state}]'))`);

  await evaluate("hermitControl.open({ view: 'flow' }); 0");
  try {
    await setState('{ tuiState: "working", workingSince: Date.now() - 3000 }');
    await waitFor(() => row('working'), 'working row');
    await shot('93-control-working');

    // 실패: 관제의 '답할 것', 목록의 상태 글자와 기호가 모두 실패다.
    await setState('{ tuiState: "failed", workingSince: undefined }');
    assert.equal(await evaluate('taskState(runtime(' + task + '))'), 'failed');
    await waitFor(() => evaluate(`Boolean(document.querySelector('.ct-need[data-kind=failed][data-key^="need:item:' + ${itemId} + ':"]'))`), 'failed card');
    await shot('93-control-failed');

    // 왼쪽 터미널 목록: 그 터미널 줄의 기호·글자가 즉시 실패로 바뀌고, 줄은 제자리에 있다(F-22: 만든 순서로 고정).
    const order = () => evaluate(`[...${ui.listEl}.querySelectorAll("[data-terminal-row]")].map(n => n.dataset.terminalRow)`);
    const orderBefore = await order();
    await evaluate('(() => { tasksSidebar(); return true; })()');
    const rowId = await evaluate('terminalItems().find(item => item.task?.id === ' + id + ')?.id');
    const listRow = ui.row(rowId);
    // 글자는 실패 종류에 따라 더 구체적일 수 있다(T05·T06: 시험 고정물의 에이전트 CLI가 없으면 '시작 실패'가 앞선다).
    const [rowState, glyph, label] = await evaluate(`[${listRow}.dataset.state, ${listRow}.querySelector('.sn-when svg.status-svg-failed') ? '✗' : '', ${listRow}.querySelector('.sn-when').title]`);
    assert.deepEqual([rowState, glyph], ['failed', '✗']);
    assert.match(label, /실패$/);
    await sleep(1000);
    assert.deepEqual(await order(), orderBefore, '실패해도 목록 순서가 그대로다');
  } finally {
    await setState('{ tuiState: undefined, workingSince: undefined }');
    await evaluate('hermitControl.close(); 0');
  }
};
