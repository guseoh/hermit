// 상태 표시 기본 버그(Task 00) 스모크 검증:
// 훅이 알린 실패(tuiState 'failed')가 목록·보드에 실패로 보이고, 보드의 경과 시간이 1초마다 갱신된다.
module.exports = async ({ ui, evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const id = JSON.stringify(fixtures[0].id);
  const task = 'tasks.find(t => t.id === ' + id + ')';
  const setState = patch => evaluate(`(() => {
    const task = ${task};
    Object.assign(runtime(task), ${patch});
    updateTaskStatus(task);
    return true;
  })()`);
  const card = 'document.querySelector(".agent-board [data-task-id=" + JSON.stringify(' + id + ') + "]")';

  await evaluate('(() => { openAgentsBoard(); return true; })()');
  try {
    // 작업 중: 경과 시간이 카드에 보이고, 타이머가 돌아 글자가 바뀐다.
    await setState('{ tuiState: "working", workingSince: Date.now() - 3000 }');
    await waitFor(() => evaluate(card + '?.closest("[data-agent-lane]")?.dataset.agentLane === "working"'), 'working card');
    const before = await evaluate(card + '.querySelector(".agent-board-elapsed").textContent');
    assert.match(before, /^경과 /);
    await waitFor(() => evaluate(card + '.querySelector(".agent-board-elapsed").textContent !== ' + JSON.stringify(before)), 'elapsed ticks');

    // 실패: 보드의 실패 칸, 목록의 상태 글자와 기호가 모두 실패다.
    await setState('{ tuiState: "failed", workingSince: undefined }');
    assert.equal(await evaluate('taskState(runtime(' + task + '))'), 'failed');
    await waitFor(() => evaluate(card + '?.closest("[data-agent-lane]")?.dataset.agentLane === "failed"'), 'failed card');
    // B7: 세션 현황판 카드·레인 머리글과 탭 칩·검토 패널 머리줄이 공용 B1 상태 SVG를 쓴다.
    assert.ok(await evaluate(card + '.querySelector(".agent-board-state-slot svg.status-svg-failed")'), 'B7: 현황판 카드에 공용 상태 SVG');
    assert.ok(await evaluate('document.querySelector(".agent-board-lane[data-agent-lane=failed] h3 svg.status-svg-failed")'), 'B7: 현황판 레인 머리글에 공용 상태 SVG');
    await shot('b7-sessions-board');

    // 왼쪽 터미널 목록: 그 터미널 줄의 기호·글자가 즉시 실패로 바뀌고, 줄은 제자리에 있다(F-22: 만든 순서로 고정).
    const order = () => evaluate(`[...${ui.listEl}.querySelectorAll("[data-terminal-row]")].map(n => n.dataset.terminalRow)`);
    const orderBefore = await order();
    await evaluate('(() => { tasksSidebar(); return true; })()');
    const rowId = await evaluate('terminalItems().find(item => item.task?.id === ' + id + ')?.id');
    const row = ui.row(rowId);
    // 글자는 실패 종류에 따라 더 구체적일 수 있다(T05·T06: 시험 고정물의 에이전트 CLI가 없으면 '시작 실패'가 앞선다).
    const [rowState, glyph, label] = await evaluate(ui.next
      ? `[${row}.dataset.state, ${row}.querySelector('.sn-when svg.status-svg-failed') ? '✗' : '', ${row}.querySelector('.sn-when').title]`
      : '[' + row + '.dataset.state, ' + row + '.querySelector(".terminal-glyph").textContent, ' + row + '.querySelector(".terminal-status").textContent]');
    assert.deepEqual([rowState, glyph], ['failed', '✗']);
    assert.match(label, /실패$/);
    await sleep(1000);
    assert.deepEqual(await order(), orderBefore, '실패해도 목록 순서가 그대로다');
  } finally {
    await setState('{ tuiState: undefined, workingSince: undefined }');
    await evaluate(`(() => {
      const area = workAreaFor();
      if (area.current?.agentsBoard) closeDocumentTab(area.current);
      return true;
    })()`);
  }
};
