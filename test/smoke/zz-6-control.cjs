// 6단계(v3 6.3): 관제는 칸 위에 겹쳐 연다. 여닫아도 터미널 크기를 다시 보내지 않고, 뒤쪽으로 입력이 가지 않으며, 보던 탭과 초점이 돌아온다.
// 흐름은 답할 것 → 최근 한 시간 → 오늘 → 에이전트별 최근 7일 → 쉬는 작업 순서다(E-1, E-3).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[1].cwd);
  const key = async (name, code, keyCode, text) => {
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
  };
  const click = async selector => {
    const [x, y, width] = await evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); node.scrollIntoView({ block: 'nearest' }); const box = node.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2, box.width]; })()`);
    // 숨은 단추의 자리는 (0,0)이다. 엉뚱한 곳을 누르고 기다리는 대신 까닭을 바로 알린다.
    assert.ok(width > 0, `${selector}가 보이지 않습니다(칸 ${await evaluate('leaves().length')}개, 왼쪽 ${await evaluate('document.body.dataset.left')})`);
    for (const type of ['mousePressed', 'mouseReleased']) await command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
  };
  const sizes = () => evaluate('JSON.stringify([...panes.values()].map(pane => [pane.id, pane.ptyResizes ?? 0, pane.terminal.cols, pane.terminal.rows]))');
  const place = () => evaluate(`JSON.stringify([active?.activePane?.id, workAreaFor().current?.activePane?.id, Boolean(document.activeElement?.closest('.terminal-pane'))])`);
  const line = () => evaluate('(() => { const b = __ct.terminal.buffer.active; return b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? ""; })()');
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    // 오른쪽을 열어 두면 나란한 칸에서는 왼쪽 목록이 띠로 줄어든다(panel-fit.mjs). 목록의 단추를 누르므로 닫고 시작한다.
    await evaluate('hermitControl.close(); toggleSidebar("results-panel", true); 0');
    await evaluate(`newShellTab(${cwd}, workAreaFor()).then(pane => { window.__ct = pane; return true; })`);
    await waitFor(() => evaluate('__ct.running && __ct.atPrompt === true'), 'control shell');
    await evaluate('selectTab(__ct.tab, true); 0');
    await waitFor(() => evaluate('Boolean(document.querySelector("#side-next [data-act=board]"))'), 'control button');
    await sleep(700);
    const before = { sizes: await sizes(), place: await place(), line: await line() };

    // 단추로 열고 Esc로 닫기를 되풀이해도 크기·탭·초점이 그대로다.
    for (let round = 0; round < 4; round++) {
      await click('#side-next [data-act=board]');
      await waitFor(() => evaluate('hermitControl.isOpen()'), 'control open');
      assert.equal(await evaluate('panelTree.inert && !document.activeElement.closest("#panel-tree")'), true, '뒤의 칸은 잠긴다');
      if (!round) {
        const box = await evaluate('(() => { const a = document.getElementById("control-overlay").getBoundingClientRect(), b = panelTree.getBoundingClientRect(); return [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].map(Math.round); })()');
        assert.deepEqual(box, [0, 0, 0, 0], '중앙 영역을 그대로 덮는다');
        await key('q', 'KeyQ', 81, 'q');
        await key('Enter', 'Enter', 13, '\r');
        await sleep(300);
      }
      await key('Escape', 'Escape', 27);
      await waitFor(() => evaluate('!hermitControl.isOpen()'), 'control closed');
      await sleep(250);
    }
    assert.equal(await sizes(), before.sizes, '여닫기만으로 PTY 크기를 다시 보내지 않는다');
    assert.equal(await place(), before.place, '보던 탭과 초점이 돌아온다');
    assert.equal(await line(), before.line, '관제를 연 동안 친 글자가 뒤의 터미널로 가지 않는다');
    assert.equal(await evaluate('document.querySelector("#control-overlay")'), null, '닫으면 화면을 남기지 않는다');

    // E-1: 답할 것 → 최근 한 시간 → 오늘 → 쉬는 작업. 한 시간 안에 일한 작업은 띠가 있는 줄이고, 오늘의 숫자는 기록에서 센다.
    await evaluate(`(() => { const now = Date.now(), turn = { turnId: 'zz6-run:t1', startedAt: now - 900000, endedAt: now - 300000, status: 'done' };
      __ct.launcher = 'claude'; __ct.runId = 'zz6-run';
      liveRuns.set('zz6-run', { id: 'zz6-run', agent: 'claude', status: 'done', startedAt: now - 960000, lastEventAt: now - 300000, firstPrompt: '환불 고치기', prompt: { text: '환불 고치기', at: now - 900000 }, turnCount: 1, turn, turns: [turn],
        waits: [{ from: now - 600000, to: now - 420000, kind: 'permission' }], tools: [], files: [] }); return true; })()`);
    await evaluate("localStorage.setItem('hermit-control-view-v1', 'status'); hermitControl.open(); 0");
    assert.equal(await evaluate('hermitControl.view()'), 'flow', '저장된 상태별은 흐름으로 연다');
    const row = `document.querySelector('.ct-row[data-key="row:' + __ct.id + '"]')`;
    await waitFor(() => evaluate(`${row}?.querySelectorAll('.ct-lane i[data-k=wait]').length === 1 && Boolean(document.querySelector('.ct-today'))`), 'lane and today');
    const order = await evaluate(`[...document.querySelectorAll('.ct-flow > *')].map(node => node.dataset.key).filter(key => !key.startsWith('run:'))`);
    assert.deepEqual(order, ['needs', 'board', 'today', 'results', 'quiet'].filter(key => order.includes(key)));
    const facts = await evaluate(`Object.fromEntries([...document.querySelectorAll('.ct-today dl > div')].map(node => [node.dataset.key, node.querySelector('dd').textContent]))`);
    assert.match(facts['끝난 요청'], /^[1-9]\d*개/);
    assert.match(facts['기다리게 한 시간'], /분/);
    // E-3: 아는 것만 센다. 끝만 알린 실행의 실패와 기다림, 확인된 것이 없는 검사는 빈칸이다.
    await evaluate(`(() => { const now = Date.now(), turn = { turnId: 'zz6-codex:t1', startedAt: now - 60000, endedAt: now - 60000, status: 'done', source: 'implicit' };
      liveRuns.set('zz6-codex', { id: 'zz6-codex', agent: 'codex', status: 'ended', startedAt: now - 90000, endedAt: now - 30000, lastEventAt: now - 60000, turnCount: 1, turn, turns: [turn], waits: [], tools: [], files: [] });
      hermitControl.schedule(); return true; })()`);
    const results = agent => evaluate(`(() => { const row = [...document.querySelectorAll('.ct-results tbody tr')].find(row => row.dataset.key === ${JSON.stringify(agent)} + String.fromCharCode(10)); return row && Object.fromEntries([...row.querySelectorAll('td')].map(cell => [cell.dataset.key, cell.textContent])); })()`);
    await waitFor(async () => Boolean(await results('codex')), 'agent results');
    const claude = await results('claude'), codex = await results('codex');
    assert.match(claude['끝난 요청'], /^[1-9]\d*개/);
    assert.match(claude['기다림'], /^[1-9]\d*번 · \d+분/);
    assert.match(codex['끝난 요청'], /^[1-9]\d*개/);
    assert.ok(codex['실패'] === '' || codex['실패'].endsWith('이상'), '모르는 실패를 0으로 적지 않는다');
    await shot('zz-6-flow');
    await command('Emulation.setDeviceMetricsOverride', { width: 600, height: 760, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    await evaluate("document.querySelector('.ct-results').scrollIntoView({ block: 'center' }); 0");
    await shot('zz-6-results-narrow');
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(400);

    // 줄로 가면 관제가 비켜나고 그 터미널에 초점이 간다.
    await click('.ct-row[data-key="row:' + await evaluate('__ct.id') + '"] .ct-name');
    await waitFor(() => evaluate('!hermitControl.isOpen() && document.activeElement.closest(".terminal-pane") === __ct.host.closest(".terminal-pane")'), 'row goes to terminal');

    // 분할 지도: 세 칸부터 보이고, 누르면 그 칸으로 간다. 접은 것은 기억한다.
    const panels = () => evaluate('leaves().length');
    const already = await panels();
    for (let i = already; i < 3; i++) await evaluate('splitArea(workAreaFor(), "down").then(() => true)');
    await waitFor(() => evaluate('document.querySelectorAll("#side-next .sn-map-cell").length === leaves().length && leaves().length >= 3'), 'split map');
    await sleep(300);
    await shot('zz-6-map');
    const other = await evaluate('leaves().findIndex(panel => panel.dataset.focused !== "true" && panel.workArea.current?.panes)');
    await click(`#side-next .sn-map-cell[data-cell="${other}"]`);
    await waitFor(() => evaluate(`leaves()[${other}].dataset.focused === 'true' && document.querySelector('#side-next .sn-map-cell[data-cell="${other}"]').getAttribute('aria-current') === 'true'`), 'map jumps to panel');
    await click('#side-next [data-act=map-fold]');
    await waitFor(() => evaluate('!document.querySelector("#side-next .sn-map-cell") && hermitSidePanel.prefs().mapFolded === true'), 'map folded');
    await click('#side-next [data-act=map-fold]');

    // 예전 배치에 탭으로 저장된 관제는 탭으로 되살리지 않는다.
    assert.equal(await evaluate("restoreContentTab({ type: 'control', view: 'runs' }, workAreaFor()).then(tab => tab ?? null)"), null);
    assert.equal(await evaluate('hermitControl.isOpen()'), false);
  } finally {
    await evaluate(`(async () => { hermitControl.close(); liveRuns.delete('zz6-run'); if (window.__ct) { __ct.runId = null; __ct.launcher = 'shell'; await closeWorkAreaItems([__ct.tab]).catch(() => {}); } return true; })()`).catch(() => {});
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
