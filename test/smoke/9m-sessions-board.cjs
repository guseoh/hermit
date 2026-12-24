// 세션 현황(설계 §3.5): 카드 하나 = 터미널 하나(왼쪽 목록과 같은 항목·상태). 카드에 터미널의 마지막 몇 줄을 글자로 보이고,
// 현황판이 가려져 있으면 미리보기를 읽지 않으며, 다시 보이면 바로 새로 읽는다.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, sleep }) => {
  const shellPane = await evaluate(`(() => { const pane = [...panes.values()].find(p => p.tab.workArea && !p.tab.task && !isAgentLauncher(p.launcher) && !p.exited); return pane?.id ?? null; })()`);
  assert.ok(shellPane, '작업 영역에 셸이 있어야 한다');
  // 셸과 다른 패널에 현황판을 연다(둘 다 보이게).
  await evaluate(`(() => { terminalView = "terminals"; projectFilter = ""; byId("project-search").value = "";
    const shellArea = panes.get(${JSON.stringify(shellPane)}).tab.workArea;
    const other = leaves().map(l => l.workArea).find(a => a !== shellArea) ?? shellArea;
    openAgentsBoard(other); return true; })()`);
  await waitFor(() => evaluate('!!document.querySelector(".agent-board")'), 'board open');

  // 카드 = 왼쪽 목록의 줄(같은 거르기·같은 상태).
  await ui.showAll();
  await evaluate('renderAgentsBoard(); 0');
  const read = () => evaluate(`(() => {
    tasksSidebar(); renderAgentsBoard();
    const rows = [...${ui.listEl}.querySelectorAll("[data-terminal-row]")].map(r => r.dataset.terminalRow + "=" + r.dataset.state).sort();
    // 새 화면의 줄은 묶음 상태(시작 중·실행 중 → 작업 중)를 쓴다. 카드의 상태를 같은 규칙으로 바꿔 견준다.
    const items = new Map(terminalItems().map(item => [item.id, item]));
    const group = c => ${ui.next} ? hermitWorkState.statusOf({ ...items.get(c.dataset.agentCard), state: c.dataset.state }) : c.dataset.state;
    const cards = [...document.querySelectorAll(".agent-board-card")].map(c => c.dataset.agentCard + "=" + group(c)).sort();
    return { rows, cards }; })()`);
  // 셸이 막 뜨는 중이면 읽는 사이에 상태가 바뀐다. 잠깐 뒤에는 둘이 같아야 한다.
  let same = await read();
  for (let n = 0; n < 20 && JSON.stringify(same.cards) !== JSON.stringify(same.rows); n++) { await sleep(250); same = await read(); }
  assert.deepEqual(same.cards, same.rows);
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".agent-board-lane h3")].map(h => h.textContent.replace(/ \\d+$/, ""))'), ['입력 대기', '실패·종료', '완료', '작업 중', '유휴']);

  // 셸에 표시를 찍으면 그 카드의 미리보기에 나온다.
  const card = `document.querySelector('.agent-board-card[data-agent-card="${shellPane}"] .agent-board-preview')`;
  const first = 'board-preview-' + Date.now();
  await evaluate(`api.input(${JSON.stringify(shellPane)}, "Write-Output ${first}\\r").then(() => true)`);
  await waitFor(() => evaluate(`(${card}?.textContent ?? "").includes("${first}")`), 'preview shows last output', 15000);
  assert.ok(await evaluate(`${card}.textContent.split("\\n").length <= 4`), '마지막 네 줄까지');
  // 빈 상태 칸은 머리만 남고, 남은 폭은 카드가 있는 칸이 나눠 쓴다. 모르는 활동을 줄마다 되풀이해 적지 않는다.
  const layout = await evaluate(`(() => { const lanes = [...document.querySelectorAll('.agent-board-lane')].map(l => ({ empty: l.dataset.empty === 'true', width: Math.round(l.getBoundingClientRect().width), body: l.querySelector('.agent-board-list').getClientRects().length > 0 }));
    return { lanes, board: document.querySelector('.agents-board').clientWidth, repeat: document.querySelector('.agent-board').textContent.includes('확인된 활동이 없습니다') }; })()`);
  assert.equal(layout.repeat, false);
  if (layout.board > 720) {
    const full = layout.lanes.filter(lane => !lane.empty), empty = layout.lanes.filter(lane => lane.empty);
    assert.ok(empty.length > 0 && full.length > 0, JSON.stringify(layout));
    assert.ok(empty.every(lane => lane.width <= 110 && !lane.body), '빈 칸은 좁은 머리만: ' + JSON.stringify(layout));
    assert.ok(full.every(lane => lane.width >= 180 && Math.abs(lane.width - full[0].width) <= 1), JSON.stringify(layout));
    const used = layout.lanes.reduce((sum, lane) => sum + lane.width, 0) + 32 + 12 * 4;
    assert.ok(Math.abs(used - layout.board) <= 6 || full.every(lane => lane.width <= 181), '남은 폭을 다 쓰고 넘치지 않는다: ' + JSON.stringify(layout));
  }
  await shot('9m-sessions-board');

  // 현황판을 가리면(같은 패널의 다른 탭 앞으로) 읽지 않는다.
  await evaluate(`(() => { const area = document.querySelector(".agents-board").closest(".workspace-panel")?.workArea;
    const other = area && orderedAreaTabs(area).find(t => !t.agentsBoard);
    if (${ui.next}) hermitControl.close(); else if (other) activateWorkAreaTab(other, false); else { const host = document.querySelector(".agents-board"); host.hidden = true; }
    return true; })()`);
  const second = 'board-hidden-' + Date.now();
  await evaluate(`api.input(${JSON.stringify(shellPane)}, "Write-Output ${second}\\r").then(() => true)`);
  await waitFor(() => evaluate(`(() => { const b = panes.get(${JSON.stringify(shellPane)}).terminal.buffer.active; for (let i = b.length - 1; i >= 0 && i > b.length - 40; i--) if (b.getLine(i)?.translateToString(true).includes("${second}")) return true; return false; })()`), 'shell printed', 15000);
  await sleep(2200);
  assert.equal(await evaluate(`(${card}?.textContent ?? "").includes("${second}")`), false, '가려진 현황판은 미리보기를 읽지 않는다');

  // 다시 보이면 바로 새로 읽는다.
  await evaluate(ui.next ? 'openAgentsBoard(); 0' : '(() => { const host = document.querySelector(".agents-board"); host.hidden = false; const tab = [...leaves()].flatMap(l => [...l.workArea.tabs]).find(t => t.agentsBoard); activateWorkAreaTab(tab, false); return true; })()');
  await waitFor(() => evaluate(`(${card}?.textContent ?? "").includes("${second}")`), 'preview refreshed when shown', 5000);

  // 카드를 누르면 그 터미널로 간다.
  await evaluate(`document.querySelector('.agent-board-card[data-agent-card="${shellPane}"] .agent-board-open').click(); 0`);
  await waitFor(() => evaluate(`currentPane()?.id === ${JSON.stringify(shellPane)}`), 'card goes to terminal');
};
