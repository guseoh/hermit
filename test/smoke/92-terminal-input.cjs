// 터미널 입력·스크롤바: Shift+Enter가 \r(제출)로 나가지 않고, 스크롤백이 있으면 스크롤바가 사라지지 않는다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert }) => {
  // 보이는 터미널 하나를 골라 테스트용 핸들로 잡는다.
  // 좁은 창에선 변경 패널이 터미널 위에 뜬다. 조작할 칸을 드러내고 시험이 끝나면 되돌린다.
  const restorePanel = await evaluate('byId("results-panel").dataset.collapsed === "false"');
  if (restorePanel) await evaluate('toggleSidebar("results-panel",true);0');
  const found = await evaluate(`(() => {
    const pane = [...panes.values()].find(p => p.terminal && p.section.offsetParent && p.running);
    if (!pane) return false;
    activateWorkAreaTab(pane.tab); selectPane(pane, true);
    window.__inputProbe = { pane, sent: [] };
    // 끝날 때 떼어 낸다. 남겨 두면 뒤 시나리오의 터미널 입력(포커스 알림 등)에서 지운 핸들을 읽다 오류가 난다.
    window.__inputProbe.listener = pane.terminal.onData(data => window.__inputProbe.sent.push(data));
    return true;
  })()`);
  assert.ok(found, 'visible running terminal');

  // 스크롤바: 줄을 넘치게 쓰고, xterm이 스크롤바를 감추는 시간(약 1초)이 지나도 보인다.
  await evaluate(`(() => { const t = window.__inputProbe.pane.terminal; for (let i = 0; i < 200; i++) t.write('scroll probe ' + i + '\\r\\n'); return true; })()`);
  await waitFor(() => evaluate('window.__inputProbe.pane.section.dataset.scrollable === "true"'), 'scrollable flag');
  await sleep(1600);
  const bar = await evaluate(`(() => {
    const el = window.__inputProbe.pane.terminal.element.querySelector('.xterm-scrollable-element > .scrollbar.vertical');
    const slider = el?.querySelector('.slider');
    return { opacity: el && getComputedStyle(el).opacity, cls: el?.className, slider: slider && getComputedStyle(slider).backgroundColor };
  })()`);
  assert.equal(bar.opacity, '1', 'scrollbar stays visible: ' + JSON.stringify(bar));
  assert.match(bar.slider, /rgba\(\d+, \d+, \d+, 0\.42\)/); // terminal-config.mjs의 손잡이 농도
  // 얇은 스크롤바: 6px, 마우스를 올리면 10px(styles.css). 터미널 오른쪽 끝에 붙어 있다.
  const geometry = () => evaluate(`(() => {
    const el = window.__inputProbe.pane.terminal.element.querySelector('.xterm-scrollable-element > .scrollbar.vertical');
    const box = el.getBoundingClientRect(), host = el.parentElement.getBoundingClientRect();
    return { width: Math.round(box.width), slider: Math.round(el.querySelector('.slider').getBoundingClientRect().width), right: Math.round(host.right - box.right), scrollbar: window.__inputProbe.pane.section.dataset.scrollbar };
  })()`);
  assert.deepEqual(await geometry(), { width: 6, slider: 6, right: 0, scrollbar: 'thin' });
  // 패널 맞춤 뒤 실제로 포인터를 받을 수 있는 위치를 찾고 전환이 끝날 때까지 기다린다.
  const barBox = await waitFor(() => evaluate(`(() => {
    const bar = window.__inputProbe.pane.terminal.element.querySelector('.xterm-scrollable-element > .scrollbar.vertical');
    const r = bar.getBoundingClientRect();
    for (const fraction of [0.5, 0.25, 0.75, 0.1, 0.9]) {
      const x = r.left + r.width / 2, y = r.top + r.height * fraction;
      if (bar.contains(document.elementFromPoint(x, y))) return {x, y};
    }
  })()`), '터미널 스크롤바 포인터 위치');
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: barBox.x, y: barBox.y });
  await waitFor(async () => (await geometry()).width === 10, '스크롤바 펼침');
  assert.deepEqual(await geometry(), { width: 10, slider: 10, right: 0, scrollbar: 'thin' });
  await shot('92-terminal-scrollbar-hover');
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await shot('92-terminal-scrollbar');

  // Shift+Enter (실제 키 입력): 프롬프트가 아니면(TUI로 간주) ESC CR, 어느 경우에도 \r 하나만 나가지 않는다.
  const pressShiftEnter = async () => {
    await evaluate('window.__inputProbe.sent.length = 0; window.__inputProbe.pane.terminal.focus(); true');
    const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 8 };
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await command('Input.dispatchKeyEvent', { type: 'char', text: '\r', unmodifiedText: '\r', ...base });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(150);
    // 포커스 보고([I·[O)는 ConPTY가 켠 focus 모드 때문에 섞여 나온다. 키 입력만 본다.
    return evaluate('window.__inputProbe.sent.filter(data => data !== "\x1b[I" && data !== "\x1b[O")');
  };

  await evaluate('window.__inputProbe.pane.atPrompt = false; true');
  assert.deepEqual(await pressShiftEnter(), ['\x1b\r']);

  // PowerShell 프롬프트: PSReadLine이 줄 추가로 받는 진짜 Shift+Enter(win32-input-mode).
  await evaluate('window.__inputProbe.pane.atPrompt = true; true');
  assert.deepEqual(await pressShiftEnter(), ['\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_']);
  // PSReadLine에 남은 여러 줄 입력을 지운다(Esc = RevertLine).
  await evaluate('window.__inputProbe.pane.terminal.input("\\x1b", true); true');

  // PowerShell에서 직접 친 에이전트(prompt.ps1이 started;claude → returned를 보낸다): 도는 동안 Ctrl+T는 CLI로 간다.
  await evaluate(`(() => {
    const pane = window.__inputProbe.pane;
    window.__inputProbe.saved = { launcher: pane.launcher, agentState: pane.agentState, agentName: pane.agentName };
    pane.launcher = 'shell';
    pane.agentState = undefined;
    pane.atPrompt = true;
    return true;
  })()`);
  const tabCount = () => evaluate('document.querySelectorAll(".workspace-tab, [role=tab]").length');
  const pressCtrlT = async () => {
    await evaluate('window.__inputProbe.sent.length = 0; window.__inputProbe.pane.terminal.focus(); true');
    const base = { key: 't', code: 'KeyT', windowsVirtualKeyCode: 84, nativeVirtualKeyCode: 84, modifiers: 2 };
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(300);
    return evaluate('window.__inputProbe.sent.filter(data => data !== "\\x1b[I" && data !== "\\x1b[O")');
  };
  await evaluate('new Promise(resolve => window.__inputProbe.pane.terminal.write("\\x1b]777;workbench-agent;started;claude\\x07", resolve)).then(() => true)');
  const started = await evaluate(`(() => {
    const pane = window.__inputProbe.pane;
    return { agent: window.hermitTerminalConfig.isAgentTerminal(pane), name: pane.agentName, atPrompt: pane.atPrompt, badge: pane.badge.textContent };
  })()`);
  assert.deepEqual(started, { agent: true, name: 'claude', atPrompt: false, badge: 'Claude 실행 중' });
  const before = await tabCount();
  assert.deepEqual(await pressCtrlT(), ['\x14'], 'Ctrl+T goes to the CLI');
  assert.equal(await tabCount(), before, 'no new tab while the agent runs');
  assert.deepEqual(await pressShiftEnter(), ['\x1b\r']);

  await evaluate('new Promise(resolve => window.__inputProbe.pane.terminal.write("\\x1b]777;workbench-agent;returned\\x07", resolve)).then(() => true)');
  assert.equal(await evaluate('window.hermitTerminalConfig.isAgentTerminal(window.__inputProbe.pane)'), false);

  // 실제 셸에 보낸 Ctrl+T와 줄바꿈이 입력 줄에 남으면 다음 시나리오의 명령 앞에 붙는다. Ctrl+C로 버리고 새 프롬프트까지 기다린다.
  // (Esc를 보내면 바로 뒤에 오는 글자와 묶여 다음 명령의 첫 글자가 사라진다.)
  const promptLine = '(() => { const b = window.__inputProbe.pane.terminal.buffer.active; return b.getLine(b.baseY + b.cursorY)?.translateToString(true).trim() ?? ""; })()';
  await evaluate('window.__inputProbe.pane.terminal.input("\\x03", true); true');
  await waitFor(async () => /^\S?$/.test(await evaluate(promptLine)), 'empty prompt line', 15000);
  if (restorePanel) await evaluate('toggleSidebar("results-panel",false);0');
  await evaluate(`(() => { const { pane, saved, listener } = window.__inputProbe; listener.dispose(); Object.assign(pane, saved); delete window.__inputProbe; return true; })()`);
};
