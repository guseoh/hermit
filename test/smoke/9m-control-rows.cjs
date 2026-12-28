// 관제(E-1): 왼쪽 목록의 줄이 관제에도 한 번씩 있고, 상태와 '기다리는 일'의 수·순서가 같다. 줄을 누르면 그 터미널로 간다.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, sleep }) => {
  const shellPane = await evaluate(`(() => { const pane = [...panes.values()].find(p => p.tab.workArea && !p.tab.task && !isAgentLauncher(p.launcher) && !p.exited); return pane?.id ?? null; })()`);
  assert.ok(shellPane, '작업 영역에 셸이 있어야 한다');
  await ui.showAll();
  // 관제만 열고 닫으면 입력 대상과 터미널 크기가 바뀌지 않는다.
  const overlay = await evaluate(`(async () => {
    const pane = panes.get(${JSON.stringify(shellPane)});
    selectTab(pane.tab, true);
    await new Promise(done=>setTimeout(done, 500));
    const count = pane.ptyResizes ?? 0, fit = pane.fit.fit;
    let fitted = 0;
    pane.fit.fit = function (...args) { fitted++; return fit.apply(this, args); };
    const paint = () => new Promise(done => requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
    try {
      for (let i=0; i<3; i++) {
        hermitControl.open({view:'flow'}); await paint();
        hermitControl.close(); await paint();
      }
      return [fitted, (pane.ptyResizes ?? 0) - count, currentPane() === pane, document.activeElement === pane.terminal.textarea];
    } finally { pane.fit.fit = fit; }
  })()`);
  assert.deepEqual(overlay, [0, 0, true, true]);
  await evaluate("hermitControl.open({ view: 'flow' }); 0");
  await waitFor(() => evaluate('Boolean(document.querySelector("#control-overlay .ct-row, #control-overlay .ct-idle"))'), 'control rows');
  await evaluate(`(() => { const fold = document.querySelector('.ct-idle'); if (fold?.getAttribute('aria-expanded') === 'false') fold.click(); return true; })()`);
  await sleep(200);

  // 파이프라인에 든 작업은 실행 한 줄로, 활동이 없는 실패는 '답할 것'에만 있다. 나머지는 줄이 하나씩이다.
  const read = () => evaluate(`new Promise(done => { tasksSidebar(); hermitControl.schedule(); requestAnimationFrame(() => requestAnimationFrame(() => {
    const left = Object.fromEntries([...${ui.listEl}.querySelectorAll('[data-terminal-row]')].map(row => [row.dataset.terminalRow, row.dataset.state]));
    const rows = [...document.querySelectorAll('.ct-row[data-key^="row:"]')].map(row => [row.dataset.key.slice(4), row.dataset.state]);
    const asked = new Set([...document.querySelectorAll('.ct-need')].map(card => card.dataset.key));
    const needs = hermitSidePanel.needEntries(terminalItems()).map(entry => 'need:' + entry.key);
    const inRun = new Set(terminalItems().filter(item => item.task && hermitOrchestrator.runForTask(item.task.id)).map(item => item.id));
    const seen = new Map(rows), missing = Object.keys(left).filter(id => !seen.has(id) && !inRun.has(id) && ![...asked].some(key => key.startsWith('need:item:' + id + ':')));
    done({ twice: rows.length - seen.size, missing, differ: rows.filter(([id, state]) => left[id] && left[id] !== state), asked: [...asked], needs, title: document.querySelector('.ct-needs .ct-title')?.textContent ?? '' });
  })); })`);
  // 셸이 막 뜨는 중이면 읽는 사이에 상태가 바뀐다. 잠깐 뒤에는 둘이 같아야 한다.
  let same = await read();
  for (let n = 0; n < 20 && (same.differ.length || same.missing.length || same.asked.join() !== same.needs.join()); n++) { await sleep(250); same = await read(); }
  assert.deepEqual([same.twice, same.missing, same.differ], [0, [], []], JSON.stringify(same));
  assert.deepEqual(same.asked, same.needs, '답할 것은 왼쪽의 기다리는 일과 같은 순서다');
  assert.equal(same.title, same.needs.length ? '답할 것 ' + same.needs.length : '');
  assert.equal(await evaluate('document.querySelector("#control-overlay").textContent.includes("확인된 활동이 없습니다")'), false);
  await shot('9m-control-rows');

  await evaluate(`document.querySelector('.ct-row[data-key="row:${shellPane}"] .ct-name').click(); 0`);
  await waitFor(() => evaluate(`!hermitControl.isOpen() && currentPane()?.id === ${JSON.stringify(shellPane)}`), 'row goes to terminal');
};
