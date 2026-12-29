// 닫은 셸 되돌리기와 여러 줄 붙여넣기 확인(6단계). 10초를 실제로 기다린다.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, pane = 'window.__t22', alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const text = () => evaluate(`(() => { const b = ${pane}.terminal.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join('\\n'); })()`);
  const open = async () => {
    await evaluate(`(async () => { ${pane} = await newShellTab(${q(fixtures[0].cwd)}, workAreaFor()); return 0; })()`);
    await waitFor(() => evaluate(`${pane}.atPrompt === true`), '프롬프트', 30000);
    return evaluate(`${pane}.id`);
  };
  const type = value => evaluate(`${pane}.terminal.input(${q(value)}, true); 0`);
  const run = async () => {
    await type('$PID; 1..400 | % { "tick$_"; Start-Sleep -Milliseconds 200 }\r');
    await waitFor(async () => /tick2\b/.test(await text()), '명령 시작');
    return Number(/^(\d+)\s*$/m.exec(await text())[1]);
  };
  const toastButton = label => `[...document.querySelectorAll('.toast button')].find(b => b.textContent === ${q(label)})`;
  const asking = () => evaluate(`document.getElementById('confirm-dialog').open`);
  const paste = value => evaluate(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${q(value)}); ${pane}.terminal.textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return 0; })()`);
  try {
    // 도는 셸을 닫고 되돌린다: 같은 프로세스, 그 사이의 출력.
    let id = await open();
    const pid = await run();
    assert.equal(await evaluate(`closeTab(${pane}.tab)`), true);
    assert.deepEqual(await evaluate(`[panes.has(${q(id)}), tabs.has(${pane}.tab.id), terminalItems().some(item => item.id === ${q(id)})]`), [false, false, false], '닫힌 것으로 보인다');
    await waitFor(() => evaluate(`!!${toastButton('되돌리기')}`), '되돌리기 알림');
    await shot('t22-closed');
    await evaluate(`api.input(${q(id)}, '\\x03'); 0`); // 닫힌 동안의 입력은 가지 않는다
    const last = Number((await text()).match(/tick(\d+)/g).at(-1).slice(4));
    await sleep(1500);
    await evaluate(`${toastButton('되돌리기')}.click(); 0`);
    await waitFor(() => evaluate(`panes.get(${q(id)}) === ${pane} && currentPane() === ${pane}`), '되돌아옴');
    await waitFor(async () => new RegExp('tick' + (last + 12) + '\\b').test(await text()), '출력이 이어짐');
    for (let n = last; n <= last + 12; n++) assert.match(await text(), new RegExp('tick' + n + '\\b'), '닫힌 동안의 출력 ' + n);
    assert.equal(alive(pid), true);
    await type('\x03');
    await waitFor(() => evaluate(`${pane}.atPrompt === true && !${pane}.commandRunning`), '되돌린 뒤 입력이 듣는다');

    // 여러 줄 붙여넣기: 셸에서는 묻고, 취소하면 아무것도 들어가지 않는다.
    await paste('echo one1\necho two2');
    await waitFor(asking, '붙여넣기 확인');
    assert.match(await evaluate(`document.getElementById('confirm-dialog').innerText`), /2줄을 붙여넣을까요[\s\S]*echo one1\s+echo two2/);
    await shot('t22-paste');
    await evaluate(`document.querySelector('#confirm-dialog button[value=cancel], #confirm-cancel').click(); 0`);
    await sleep(300);
    assert.doesNotMatch(await text(), /one1/);
    await paste('echo single3');
    await waitFor(async () => /single3/.test(await text()), '한 줄은 바로');
    assert.equal(await asking(), false);
    await type('\x03');
    await sleep(200);
    await evaluate(`${pane}.agentState = 'started'; ${pane}.agentName = 'claude'; 0`);
    await paste('echo agent4\r');
    await sleep(200);
    assert.equal(await asking(), false, '에이전트 입력창에는 묻지 않는다');
    await evaluate(`${pane}.agentState = undefined; ${pane}.agentName = undefined; 0`);
    await waitFor(() => evaluate(`${pane}.atPrompt === true && !${pane}.commandRunning`), '다시 프롬프트');

    // 쉬는 셸은 바로 끝난다. 도는 셸은 10초 뒤에 끝나고 남는 프로세스가 없다.
    await evaluate(`closeTab(${pane}.tab)`);
    assert.equal(await evaluate(`parkedTabs.size`), 0, '쉬는 셸은 붙들지 않는다');
    await waitFor(() => !alive(pid), '쉬는 셸의 프로세스가 끝남');
    id = await open();
    const second = await run(), at = Date.now();
    await evaluate(`closeTab(${pane}.tab)`);
    await sleep(7000);
    assert.equal(alive(second), true, '7초에는 살아 있다');
    await waitFor(() => !alive(second), '10초 뒤 끝남', 9000);
    assert.ok(Date.now() - at >= 9500);
    assert.equal(await evaluate(`parkedTabs.size`), 0);
  } finally {
    await evaluate(`(async () => { document.getElementById('confirm-dialog').close(); const p = ${pane}; if (p && panes.has(p.id)) await closeTab(p.tab, { confirm: false }); delete ${pane}; return 0; })()`).catch(() => {});
  }
};
