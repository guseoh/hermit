// C3 셸 명령 블록과 C4 긴 줄 보기(고도화 #23).
// - 블록 메뉴: 명령 복사·출력 복사·다시 실행·채팅으로·줄바꿈 없이 보기·인계에 이 블록만.
// - 위로 올려 긴 출력을 읽는 동안 그 블록의 명령 한 줄을 위에 고정하고, 누르면 블록 시작으로 간다. 맨 아래에서는 숨는다.
// - Ctrl+Shift+↑/↓는 셸 터미널에서 이전·다음 실패 블록으로 간다(단축키 표에도 있다).
// - 긴 줄 보기: 꺾인 행을 이어 원래 줄로 되돌린 글을 읽기 전용 탭(white-space: pre, 가로 스크롤)에 연다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert }) => {
  const id = await evaluate('newShellTab().then(pane => pane.id)');
  const pane = `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${pane}?.atPrompt === true`), 'shell prompt', 30000);
  const run = async (text, count) => {
    await evaluate(`api.input(${JSON.stringify(id)}, ${JSON.stringify(text + '\r')}).then(() => 0)`);
    await waitFor(() => evaluate(`${pane}.records.length >= ${count} && ${pane}.atPrompt === true`), 'record ' + count + ': ' + text, 30000);
  };
  const longLine = 'x'.repeat(400) + 'END';
  await run('cmd /c exit 3', 1);
  await run('1..200 | ForEach-Object { "line $_" }', 2);
  await run(`Write-Output ('x' * 400 + 'END')`, 3);
  await run('cmd /c exit 4', 4);
  // 마지막 실패가 맨 아래 화면 밖으로 올라가게 출력을 더 낸다(화면 안이면 그 줄을 맨 위로 올릴 수 없다).
  await run('1..120 | ForEach-Object { "tail $_" }', 5);
  const records = await evaluate(`${pane}.records.map(r => ({ label: r.label, ok: r.ok, start: r.marker.line, end: r.endMarker.line }))`);
  assert.deepEqual(records.map(r => r.ok), [false, true, true, false, true]);
  assert.ok(records.every(r => r.end > r.start), JSON.stringify(records));
  assert.ok(records[1].end - records[1].start > 150, '200줄 출력 블록');

  // 1) 고정 헤더: 200줄 블록 중간을 보면 그 명령이 위에 고정되고, 누르면 블록 시작으로. 맨 아래에선 숨는다.
  const sticky = `${pane}.host.querySelector('.command-sticky')`;
  await evaluate(`${pane}.terminal.scrollToLine(${records[1].start + 60}); 0`);
  await waitFor(() => evaluate(`!${sticky}.hidden`), 'sticky header shows');
  assert.deepEqual(await evaluate(`[${sticky}.querySelector('.command-sticky-label').textContent, ${sticky}.dataset.status]`), [records[1].label, 'ok']);
  await shot('9za-sticky-header');
  await evaluate(`${sticky}.click(); 0`);
  await waitFor(() => evaluate(`${pane}.terminal.buffer.active.viewportY === ${records[1].start} && ${sticky}.hidden`), 'sticky click jumps to block start');
  await evaluate(`${pane}.terminal.scrollToBottom(); 0`);
  await sleep(80);
  assert.equal(await evaluate(`${sticky}.hidden`), true, '맨 아래에서는 숨긴다');

  // 2) Ctrl+Shift+↑/↓: 실패 블록으로만 움직인다(셸 터미널에 포커스가 있을 때).
  const key = async code => {
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: code, code, windowsVirtualKeyCode: code === 'ArrowUp' ? 38 : 40, modifiers: 10 });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: code, code, windowsVirtualKeyCode: code === 'ArrowUp' ? 38 : 40, modifiers: 10 });
  };
  await evaluate(`(() => { const p = ${pane}; activateWorkAreaTab(p.tab); selectPane(p, true); p.terminal.focus(); return 0; })()`);
  const top = () => evaluate(`${pane}.terminal.buffer.active.viewportY`);
  const typedBefore = await evaluate(`typedCommand(${pane})`);
  await key('ArrowUp');
  await waitFor(async () => (await top()) === records[3].start, 'ctrl+shift+up → last failure');
  await key('ArrowUp');
  await waitFor(async () => (await top()) === records[0].start, 'ctrl+shift+up → first failure');
  await key('ArrowDown');
  await waitFor(async () => (await top()) === records[3].start, 'ctrl+shift+down → next failure');
  assert.equal(await evaluate(`typedCommand(${pane})`), typedBefore, '단축키가 셸 입력으로 새지 않는다');
  const keys = await evaluate(`hermitKeybindings.list().filter(b => b.id.endsWith('Failed')).map(b => [b.id, b.keys, b.when])`);
  assert.deepEqual(keys, [['terminal.previousFailed', 'Ctrl+Shift+ArrowUp', 'shellTerminal'], ['terminal.nextFailed', 'Ctrl+Shift+ArrowDown', 'shellTerminal']]);

  // ConPTY는 가끔 긴 줄을 자동 줄바꿈 대신 커서 이동으로 그려 xterm이 이어진 행(isWrapped)으로 보지 못한다.
  // 그때는 이을 근거가 없으므로, 버퍼의 이어짐 표시가 온전할 때만 403자 한 줄을 요구한다(확인 직전에 잰다).
  const wrapChain = () => evaluate(`(() => { const p = ${pane}; const r = p.records[2]; const b = p.terminal.buffer.active;
    const rows = []; for (let i = r.marker.line; i < r.endMarker.line; i++) { const l = b.getLine(i); if (l.translateToString(true)) rows.push(l.isWrapped); }
    const out = rows.slice(-Math.ceil(403 / p.terminal.cols)); return { intact: out.slice(1).every(Boolean) && !out[0], cols: p.terminal.cols, rows: out.length }; })()`);
  // 3) 블록 메뉴(긴 줄 블록의 칩): 항목과 '줄바꿈 없이 보기'.
  await evaluate(`${pane}.terminal.scrollToLine(${records[2].start}); 0`);
  await waitFor(() => evaluate(`${pane}.records[2].decoration?.element?.getBoundingClientRect().width > 0`), 'long-line chip rendered');
  await evaluate(`${pane}.records[2].decoration.element.click(); 0`);
  await waitFor(() => evaluate(`document.querySelector('.record-menu')?.matches(':popover-open')`), 'record menu');
  const items = await evaluate(`[...document.querySelectorAll('.record-menu button')].map(b => b.textContent + (b.disabled ? ':off' : ''))`);
  assert.deepEqual(items, ['명령 복사', '출력 복사', '명령과 출력 복사', '다시 실행', '채팅으로 보내기', '줄바꿈 없이 보기', '인계에 이 블록만', '복사 대상으로 선택']);
  assert.ok(await evaluate(`(() => { const r = document.querySelector('.record-menu').getBoundingClientRect(); const c = ${pane}.records[2].decoration.element.getBoundingClientRect();
    return r.bottom <= innerHeight && r.top >= 0 && Math.abs(r.top - (c.bottom + 4)) < 2; })()`), '메뉴가 창 안, 칩 바로 아래');
  await shot('9za-block-menu');
  const chain = await wrapChain();
  await evaluate(`[...document.querySelectorAll('.record-menu button')].find(b => b.textContent === '줄바꿈 없이 보기').click(); 0`);
  await waitFor(() => evaluate(`!!workAreaFor().current?.textViewer`), 'viewer tab');
  const viewer = await evaluate(`(() => {
    const body = workAreaFor().current.host.querySelector('.text-viewer-body');
    const lines = body.textContent.split('\\n');
    return { white: getComputedStyle(body).whiteSpace, scrolls: body.scrollWidth > body.clientWidth + 100, first: lines[0], second: lines[1], count: lines.length,
      info: workAreaFor().current.host.querySelector('.text-viewer-info').textContent, saved: describeWorkTab(workAreaFor().current) };
  })()`);
  assert.equal(viewer.white, 'pre');
  assert.equal(viewer.scrolls, true, '가로로 스크롤한다');
  if (chain.intact) {
    assert.equal(viewer.second, longLine, '꺾인 403자 줄이 한 줄로');
    assert.equal(viewer.count, 2);
    assert.match(viewer.info, /^명령 블록 · 2줄 · 가장 긴 줄 403자$/);
  } else {
    console.log('note: ConPTY가 긴 줄을 끊어 보냈다(이어짐 표시 없음) ' + JSON.stringify(chain));
    assert.ok(viewer.second.startsWith('xxxx'), '끊긴 줄도 보인다');
  }
  assert.equal(viewer.saved, null, '임시 탭은 배치에 저장하지 않는다');
  await shot('9za-unwrapped-viewer');
  await evaluate(`closeWorkAreaItems([workAreaFor().current]).then(() => 0)`);

  // 4) 최근 출력·선택 영역 줄바꿈 없이 보기(터미널 메뉴 항목과 같은 함수).
  await evaluate(`activateWorkAreaTab(${pane}.tab); ${pane}.terminal.clearSelection(); 0`);
  const chain2 = await wrapChain();
  if (!chain2.intact) console.log('note: 최근 출력 확인 전 이어짐 표시 없음 ' + JSON.stringify(chain2));
  const recent = await evaluate(`(() => { const tab = openUnwrappedView(${pane}); const text = tab.host.querySelector('.text-viewer-body').textContent; const name = tab.host.querySelector('.source-header > span').textContent; closeWorkAreaItems([tab]); return { name, hasLong: text.split('\\n').includes(${JSON.stringify(longLine)}), has200: text.includes('line 200') }; })()`);
  // 이어짐 표시가 온전하면 반드시 한 줄로 이어진다. 끊겨 보여도(탭을 다시 보일 때 리플로 등) 이어지는 것은 괜찮다.
  assert.deepEqual({ name: recent.name, has200: recent.has200 }, { name: '최근 출력', has200: true });
  if (chain2.intact) assert.equal(recent.hasLong, true, '꺾인 403자 줄이 한 줄로');
  const selected = await evaluate(`(() => {
    const p = ${pane}; const r = p.records[2];
    // 출력의 꺾인 행 묶음(블록 끝 바로 위의 내용 행에서 isWrapped가 끊기는 곳까지)을 고른다. 프롬프트는 두 줄일 수 있다.
    const buffer = p.terminal.buffer.active;
    let last = r.endMarker.line - 1;
    while (last > r.marker.line && !buffer.getLine(last).translateToString(true)) last--;
    let first = last;
    while (first > r.marker.line && buffer.getLine(first).isWrapped) first--;
    p.terminal.selectLines(first, last);
    const tab = openUnwrappedView(p); const text = tab.host.querySelector('.text-viewer-body').textContent; const name = tab.host.querySelector('.source-header > span').textContent;
    closeWorkAreaItems([tab]); p.terminal.clearSelection(); return { name, text };
  })()`);
  assert.equal(selected.name, '선택 영역');
  if (chain2.intact) assert.equal(selected.text.trim(), longLine);

  // 5) 인계에 이 블록만: 고른 블록이 기본으로 켜지고 그 이름으로 실린다.
  await evaluate(`${pane}.terminal.scrollToLine(${records[0].start}); 0`);
  await waitFor(() => evaluate(`${pane}.records[0].decoration?.element?.getBoundingClientRect().width > 0`), 'failed chip rendered');
  await evaluate(`${pane}.records[0].decoration.element.click(); 0`);
  await waitFor(() => evaluate(`document.querySelector('.record-menu')?.matches(':popover-open')`), 'record menu 2');
  await evaluate(`[...document.querySelectorAll('.record-menu button')].find(b => b.textContent === '인계에 이 블록만').click(); 0`);
  await waitFor(() => evaluate(`byId('handoff-dialog').open && !!document.querySelector('#handoff-items [data-item=terminal]')`), 'handoff items', 20000);
  const handoff = await evaluate(`(() => {
    const row = document.querySelector('#handoff-items [data-item=terminal]');
    return { checked: row.querySelector('input').checked, source: row.querySelector('.handoff-item-source')?.textContent, text: byId('handoff-text').value };
  })()`);
  assert.equal(handoff.checked, true);
  assert.match(handoff.source, /^명령 블록 · cmd \/c exit 3 · \d+줄$/);
  assert.match(handoff.text, /### 명령 블록 · cmd \/c exit 3\ncmd \/c exit 3/);
  assert.doesNotMatch(handoff.text, /line 200/, '다른 블록은 싣지 않는다');
  await shot('9za-handoff-block');
  await evaluate(`byId('handoff-dialog').close(); 0`);
  // ConPTY는 프롬프트 신호를 마지막 출력이나 입력 줄보다 먼저 보내기도 한다.
  const write = data => evaluate(`new Promise(resolve => ${pane}.terminal.write(${JSON.stringify(data)}, () => resolve(true)))`);
  const marker = cmd => '\x1b]777;workbench-prompt;' + Buffer.from(cmd).toString('base64') + '\x07';
  const prompt = '\r\n' + 'p'.repeat(await evaluate(`${pane}.terminal.cols`) + 3) + '\r\n❯ ';
  await write(marker('') + prompt + 'echo first\r\n' + marker('echo first') + 'first' + prompt);
  await waitFor(() => evaluate(`${pane}.records.at(-1).output === 'first'`), '신호 뒤 마지막 출력');
  await write(marker('echo next') + 'echo next\r\nnext' + prompt);
  await waitFor(() => evaluate(`${pane}.records.at(-1).output === 'next'`), '신호 뒤 입력과 출력');
  await write('cmd /c exit 0\r\n' + marker('cmd /c exit 0') + prompt.slice(2));
  await sleep(200);
  assert.equal(await evaluate(`${pane}.records.at(-1).output`), '', '꺾인 프롬프트는 출력이 아니다');
  await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => 0)`);
};
