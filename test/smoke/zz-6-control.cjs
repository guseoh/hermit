// 6단계(v3 6.3): 관제는 칸 위에 겹쳐 연다. 여닫아도 터미널 크기를 다시 보내지 않고, 뒤쪽으로 입력이 가지 않으며, 보던 탭과 초점이 돌아온다.
// 상태별 카드는 화면 끝줄 대신 요청과 답의 첫 줄을 보인다(S13).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[1].cwd);
  const was = await evaluate('hermitUi.get()');
  const key = async (name, code, keyCode, text) => {
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode });
  };
  const click = async selector => {
    const [x, y] = await evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); node.scrollIntoView({ block: 'nearest' }); const box = node.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
  };
  const sizes = () => evaluate('JSON.stringify([...panes.values()].map(pane => [pane.id, pane.ptyResizes ?? 0, pane.terminal.cols, pane.terminal.rows]))');
  const place = () => evaluate(`JSON.stringify([active?.activePane?.id, workAreaFor().current?.activePane?.id, Boolean(document.activeElement?.closest('.terminal-pane'))])`);
  const line = () => evaluate('(() => { const b = __ct.terminal.buffer.active; return b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? ""; })()');
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate('hermitUi.set("next"); hermitControl.close(); 0');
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

    // S13: 답이 있으면 답의 첫 줄, 없으면 확인한 동작. 터미널 끝줄은 에이전트 카드에 쓰지 않는다.
    await evaluate(`(() => { const now = Date.now(); __ct.launcher = 'claude'; __ct.runId = 'zz6-run';
      liveRuns.set('zz6-run', { id: 'zz6-run', agent: 'claude', state: 'idle', startedAt: now - 60000, lastEventAt: now, firstPrompt: '환불 고치기', prompt: { text: '환불 재시도 넣기\\n자세히', at: now - 50000 }, reply: { text: '## 재시도를 넣었습니다\\n끝', at: now }, tools: [], files: [], segments: [] }); return true; })()`);
    await evaluate("hermitControl.open({ view: 'status' }); 0");
    await waitFor(() => evaluate(`Boolean(document.querySelector('[data-agent-card="' + __ct.id + '"] .agent-board-line'))`), 'card facts');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-agent-card="' + __ct.id + '"] .agent-board-line')].map(node => node.textContent)`), ['요청환불 재시도 넣기', '답재시도를 넣었습니다']);
    assert.equal(await evaluate(`Boolean(document.querySelector('[data-agent-card="' + __ct.id + '"] .agent-board-preview'))`), false);
    await shot('zz-6-status');
    await evaluate("hermitControl.open({ view: 'flow' }); 0");
    await sleep(200);
    await shot('zz-6-flow');
    await evaluate("hermitControl.open({ view: 'status' }); 0");

    // 카드로 가면 관제가 비켜나고 그 터미널에 초점이 간다.
    await click('[data-agent-card="' + await evaluate('__ct.id') + '"] .agent-board-open');
    await waitFor(() => evaluate('!hermitControl.isOpen() && document.activeElement.closest(".terminal-pane") === __ct.host.closest(".terminal-pane")'), 'card goes to terminal');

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
    await evaluate(`(async () => { hermitControl.close(); liveRuns.delete('zz6-run'); if (window.__ct) { __ct.runId = null; __ct.launcher = 'shell'; await closeWorkAreaItems([__ct.tab]).catch(() => {}); } hermitUi.set(${JSON.stringify(was)}); return true; })()`).catch(() => {});
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
