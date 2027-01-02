// 패널 단축키: Alt+1(왼쪽)·Alt+2(오른쪽)는 터미널에 포커스가 있어도 앱이 받고, 터미널에는 아무것도 가지 않는다.
module.exports = async ({ evaluate, command, waitFor, sleep, assert }) => {
  await evaluate('newShellTab().then(pane => { window.__panelKeys = { pane, sent: [] }; return true; })');
  await waitFor(() => evaluate('!!window.__panelKeys.pane.running && !!window.__panelKeys.pane.section.offsetParent'), 'panel-keys shell');
  await evaluate('(() => { const probe = window.__panelKeys; probe.listener = probe.pane.terminal.onData(data => probe.sent.push(data)); probe.pane.terminal.focus(); return true; })()');
  const collapsed = id => evaluate('byId("' + id + '").dataset.collapsed');
  const press = async (digit) => {
    const base = { key: digit, code: 'Digit' + digit, windowsVirtualKeyCode: 48 + Number(digit), nativeVirtualKeyCode: 48 + Number(digit), modifiers: 1 };
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(150);
  };
  // 48px 띠도 패널 자체는 보인다. 이때 첫 Alt+1은 목록을 펼친다.
  const left = () => evaluate(`[document.body.dataset.left, byId('window-project-toggle').getAttribute('aria-expanded')]`);
  if (await evaluate('document.body.dataset.left === "rail" && !document.body.dataset.overlay')) {
    assert.deepEqual(await left(), ['rail', 'false']);
    await press('1');
    assert.deepEqual(await left(), ['open', 'true']);
    assert.equal(await evaluate('document.activeElement?.closest(".terminal-pane")?.dataset.paneId === window.__panelKeys.pane.id'), true);
  }
  for (const [digit, id] of [['1', 'workspaces-panel'], ['2', 'results-panel']]) {
    const before = await collapsed(id);
    await press(digit);
    assert.notEqual(await collapsed(id), before, 'Alt+' + digit + ' toggles ' + id);
    assert.equal(await evaluate('document.activeElement?.closest(".terminal-pane")?.dataset.paneId === window.__panelKeys.pane.id'), true, 'terminal keeps focus');
    await press(digit);
    assert.equal(await collapsed(id), before);
  }
  // 포커스 보고([I·[O)는 ConPTY focus 모드 때문에 섞일 수 있다. 키 입력만 본다.
  assert.deepEqual(await evaluate('window.__panelKeys.sent.filter(data => data !== "\x1b[I" && data !== "\x1b[O")'), [], 'nothing reaches the terminal');
  await evaluate('(async () => { const { pane, listener } = window.__panelKeys; listener.dispose(); delete window.__panelKeys; await closeTab(pane.tab, { confirm: false }); return true; })()');
};
