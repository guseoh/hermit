// Task 03.3 터미널 스크롤 안정화: 크기를 연달아 바꾸면 PTY resize는 처음 곧바로, 그 뒤로는 150ms에 한 번까지(S1, C6에서 바꿈),
// 위로 올려 읽는 중 새 출력 표시(S5), 스크롤백 보존 설정(S4).
module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures }) => {
  await evaluate('newDockTerminal(' + JSON.stringify(fixtures[0].cwd) + ').then(() => true)');
  const pane = 'scratchShellTabs()[0]?.activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'scratch shell at prompt');
  const write = text => evaluate(`new Promise(resolve => ${pane}.terminal.write(${JSON.stringify(text)}, resolve)).then(() => true)`);

  try {
    // S1(C6에서 바꿈): 폭을 열 번 연달아 바꾼다 → 화면 맞춤은 매번, PTY resize는 처음 곧바로 하고 그 뒤로는 150ms에 한 번까지.
    // 마지막 변경 뒤 기다리기만 하면 그동안 xterm과 ConPTY의 크기가 어긋나 스크롤백에 줄이 겹쳤다(9zc-c5-c6 측정).
    // 분할선을 끄는 동안 보내지 않는 것은 9zc-c5-c6이 본다.
    await sleep(400);
    const before = await evaluate(pane + '.ptyResizes ?? 0');
    const width = await evaluate(pane + '.section.getBoundingClientRect().width');
    const started = Date.now();
    for (let step = 1; step <= 10; step++) {
      await evaluate(`(() => { const p = ${pane}; p.section.style.flex = 'none'; p.section.style.width = '${Math.round(width - step * 12)}px'; fitPane(p); return true; })()`);
      if (step === 1) assert.equal(await evaluate(pane + '.ptyResizes ?? 0'), before + 1, '처음 바뀔 때 곧바로 보낸다');
      await sleep(30);
    }
    const elapsed = Date.now() - started;
    await sleep(400);
    const sent = (await evaluate(pane + '.ptyResizes ?? 0')) - before;
    assert.ok(sent >= 2 && sent <= Math.ceil(elapsed / 150) + 2, `150ms에 한 번까지(${sent}번 / ${elapsed}ms)`);
    assert.deepEqual(await evaluate(`(() => { const p = ${pane}; return [p.size.cols, p.size.rows]; })()`),
      await evaluate(`(() => { const p = ${pane}; return [p.terminal.cols, p.terminal.rows]; })()`));
    await evaluate(`(() => { const p = ${pane}; p.section.style.flex = ''; p.section.style.width = ''; fitPane(p); return true; })()`);
    await sleep(400);

    // S5: 스크롤백을 만들고 위로 올린 뒤 새 출력 → 표시. 누르면 맨 아래로 가고 숨는다.
    await write(Array.from({ length: 200 }, (_, index) => 'line ' + index).join('\r\n') + '\r\n');
    const button = pane + '.section.querySelector(".terminal-new-output")';
    await waitFor(() => evaluate(button + '.hidden === true'), 'no indicator at bottom');
    await evaluate(pane + '.terminal.scrollLines(-40); true');
    await write('new output\r\n');
    await waitFor(() => evaluate(button + '.hidden === false'), 'new output indicator');
    await evaluate(button + '.click(); true');
    await waitFor(() => evaluate(`${button}.hidden === true && ${pane}.terminal.buffer.active.viewportY === ${pane}.terminal.buffer.active.baseY`), 'scrolled to bottom');

    // S4: 스크롤백 보존을 켜면 CSI 3 J가 스크롤백을 지우지 않는다. 끄면 지운다.
    await evaluate('window.hermitTerminalConfig.update({ keepScrollback: true }); true');
    await write('\x1b[3J');
    assert.ok(await evaluate(pane + '.terminal.buffer.active.baseY') > 0, '보존을 켜면 스크롤백이 남는다');
    await evaluate('window.hermitTerminalConfig.update({ keepScrollback: false }); true');
    await write('\x1b[3J');
    assert.equal(await evaluate(pane + '.terminal.buffer.active.baseY'), 0, '끄면 기본 동작(지움)');
  } finally {
    await evaluate('window.hermitTerminalConfig.update({ keepScrollback: false }); closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
  }
};
