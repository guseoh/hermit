// 상태 표시 기본 버그(Task 00) 스모크 검증:
// 훅이 알린 실패(tuiState 'failed')가 목록·보드에 실패로 보이고, 보드의 경과 시간이 1초마다 갱신된다.
module.exports = async ({ evaluate, waitFor, assert, fixtures }) => {
  const id = JSON.stringify(fixtures[0].id);
  const task = 'tasks.find(t => t.id === ' + id + ')';
  const setState = patch => evaluate(`(() => {
    const task = ${task};
    Object.assign(runtime(task), ${patch});
    updateTaskStatus(task);
    return true;
  })()`);
  const card = 'document.querySelector(".agent-board [data-agent-card=" + JSON.stringify(' + id + ') + "]")';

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
    const row = 'byId("task-list").querySelector("[data-task-row=" + JSON.stringify(' + id + ') + "]")';
    assert.equal(await evaluate(row + '.querySelector(".state-glyph").dataset.state'), 'failed');
    // 상태 글자 줄은 목록을 다시 그릴 때 생긴다(행 단위 갱신은 Task 05에서 바꾼다).
    await evaluate('(() => { tasksSidebar(); return true; })()');
    assert.equal(await evaluate(row + '.querySelector(".task-tab-status")?.textContent ?? ""'), '실패');
  } finally {
    await setState('{ tuiState: undefined, workingSince: undefined }');
    await evaluate(`(() => {
      const area = workAreaFor();
      if (area.current?.agentsBoard) closeDocumentTab(area.current);
      return true;
    })()`);
  }
};
