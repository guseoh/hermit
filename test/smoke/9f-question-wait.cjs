// Claude가 고르기 질문(AskUserQuestion)을 띄우면 훅은 '승인 필요'라고 알린다. 승인 단추(Enter)를 켜면 첫 항목이 골라지므로 질문으로 보여야 한다.
// 실제 훅 스크립트 + 지어낸 Claude 대화 기록으로 본다. 이어서 온 명령 승인에는 단추가 다시 나온다.
// 관제에서는 항목 단추로 바로 답하고(터미널에 그 질문이 보일 때만), 10분 미룰 수 있다(E-2).
module.exports = async ({ evaluate, waitFor, sleep, shot, assert, fixtures, path, fs, profile }) => {
  const q = JSON.stringify, id = q(fixtures[1].id), cwd = fixtures[1].cwd, runId = '7c6b5a4d-3e2f-4a1b-9c8d-0e1f2a3b4c5e';
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1');
  await evaluate(`openTaskSession(tasks.find(t => t.id === ${id})).then(() => true)`);
  const pane = 'sessionTabs.get(' + id + ').activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'claude sample at prompt');
  const saved = await evaluate(`(() => { const p = ${pane}; return { agentState: p.agentState ?? null, agentName: p.agentName ?? null }; })()`);
  const mark = text => evaluate(`new Promise(resolve => ${pane}.terminal.write("\\x1b]777;workbench-agent;${text}\\x07", resolve)).then(() => true)`);
  // Claude처럼 알림 내용을 표준 입력으로 준다. PowerShell 5.1의 파이프는 내용이 훅에 닿지 않아 cmd로 넘긴다.
  const body = path.join(profile, 'question-hook.json');
  const runHook = (event, value = {}) => {
    fs.writeFileSync(body, JSON.stringify(value));
    return evaluate(`api.input(${pane}.id, ${q(`$env:HERMIT_RUN_ID='${runId}'; cmd /c "type ${body} | powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${hook} ${event}"\r`)}).then(() => true)`);
  };
  const view = () => evaluate(`(() => { const r = liveRuns.get('${runId}'), item = paneItem(${pane}); return { status: r?.status ?? null, waitKind: r?.waitKind ?? null, detail: r?.waitDetail ?? null, name: hermitWorkState.workStateName(item),
    buttons: hermitApprovals.decisionButtons(item).map(b => b.textContent), page: document.body.innerText.includes('Claude needs your permission'), tools: (r?.tools ?? []).map(t => t.name + ':' + t.done) }; })()`);
  const { encodeClaudeProjectDir } = require('../../main/handoff-context.cjs');
  const session = await evaluate(`tasks.find(t => t.id === ${id}).sessionId ?? null`);
  const dir = path.join(profile, 'claude-config', 'projects', encodeClaudeProjectDir(cwd));
  const file = path.join(dir, (session ?? '33333333-4444-4555-8666-777777777778') + '.jsonl');
  const write = (...lines) => fs.appendFileSync(file, lines.map(line => JSON.stringify({ timestamp: new Date().toISOString(), ...line })).join('\n') + '\n');
  const use = (toolId, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: toolId, name, input }] } });
  const asks = { notification_type: 'permission_prompt', message: 'Claude needs your permission' };
  try {
    await mark('started;claude;' + runId);
    await waitFor(async () => (await view()).status === 'running', 'run started');
    fs.mkdirSync(dir, { recursive: true });
    write({ type: 'user', message: { role: 'user', content: '색을 골라 달라고 물어봐' }, origin: { kind: 'human' } });
    await runHook('claude-prompt');
    await waitFor(async () => (await view()).status === 'working', 'working');
    write(use('ask-1', 'AskUserQuestion', { questions: [{ question: '어느 색으로 할까요?', options: [{ label: '파랑' }, { label: '초록' }] }] }));
    await waitFor(async () => (await view()).tools.includes('AskUserQuestion:false'), 'question tool noted');
    await runHook('claude-notification', asks);
    await waitFor(async () => (await view()).waitKind !== null, 'waiting');
    await sleep(600);
    const asked = await view();
    assert.deepEqual([asked.waitKind, asked.detail, asked.name, asked.buttons], ['question', null, '입력 대기', []], q(asked));
    await shot('9f-question-wait');

    // 관제: 질문과 항목이 보인다. 터미널에 그 질문이 없으면 보내지 않고, 보이면 그 번호 하나만 보낸다.
    await evaluate("hermitControl.open({ view: 'flow' }); 0");
    const card = `[...document.querySelectorAll('.ct-need')].find(node => node.textContent.includes('어느 색으로'))`, press = decision => evaluate(`${card}.querySelector('[data-decision="${decision}"]').click(); 0`);
    const typed = () => evaluate(`(() => { const b = ${pane}.terminal.buffer.active; return b.getLine(b.baseY + b.cursorY).translateToString(true).replace(/^❯/, '').trim(); })()`); // 프롬프트에 친 글자. 셸이 뒤에 지난 명령을 흐리게 제안할 수 있다
    await waitFor(() => evaluate(`${card}?.querySelectorAll('[data-decision^=choice-]').length === 2`), 'choices in control');
    assert.deepEqual(await evaluate(`[...${card}.querySelectorAll('.ct-need-acts button')].map(b => b.textContent)`), ['파랑', '초록', '요청 보기', '10분 뒤에']);
    assert.equal(await evaluate(`Boolean([...document.querySelectorAll('.sn-need-row')].find(node => node.textContent.includes('어느 색으로'))?.querySelector('[data-decision=choice-2]'))`), true, '왼쪽 목록에도 같은 단추가 있다');
    await shot('9f-question-control');
    await press('choice-2');
    await sleep(400);
    assert.equal(await typed(), '', '터미널에 질문이 없으면 보내지 않는다');
    // 커서가 맨 아래에 있어도 셸의 입력 줄을 밀어내지 않는 빈 영역에 질문을 그린다.
    await evaluate(`new Promise(ok => {
      const term = ${pane}.terminal;
      const top = term.buffer.active.cursorY >= 4 ? 1 : term.buffer.active.cursorY + 2;
      const lines = ['어느 색으로 할까요?', '❯ 1. 파랑', '  2. 초록', '  3. Type something else'];
      term.write('\\x1b7' + lines.map((text, i) => '\\x1b[' + (top + i) + ';1H\\x1b[2K  ' + text).join('') + '\\x1b8', ok);
    }).then(() => true)`);
    await press('choice-2');
    await waitFor(async () => (await typed()).startsWith('2'), 'choice sent');
    await evaluate(`api.input(${pane}.id, String.fromCharCode(27)).then(() => true)`);
    await evaluate('hermitControl.close(); 0');

    // 사용자가 Enter나 숫자 키로 답하면 '작업 중'이 되고, 그때부터 기록을 다시 읽는다.
    await evaluate(`api.runReport({ kind: 'turn-start', paneId: ${pane}.id, runId: '${runId}', source: 'input' }).then(() => true)`);
    await waitFor(async () => (await view()).status === 'working', 'answered');
    write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'ask-1', content: '파랑' }] } }, use('bash-1', 'Bash', { command: 'npm test' }));
    await waitFor(async () => (await view()).tools.includes('Bash:false'), 'command noted');
    await runHook('claude-notification', asks);
    await waitFor(async () => (await view()).waitKind === 'permission', 'permission wait');
    await sleep(600);
    const allow = await view();
    assert.equal(allow.name, '승인 대기');
    assert.equal(allow.buttons.length, 2, '명령 승인에는 단추가 있다: ' + q(allow));
    await shot('9f-question-then-approval');

    // 미루기: 답할 것과 왼쪽 목록에서 빠지고 개수가 남는다. 작업의 상태는 그대로다. 때가 되면 돌아온다.
    await evaluate("hermitControl.open({ view: 'flow' }); 0");
    const mine = () => evaluate(`(() => { const item = paneItem(${pane}), has = list => list.some(entry => entry.item?.id === item.id); return [has(hermitSidePanel.needEntries(terminalItems())), has(hermitSidePanel.putOff()), item.state, Boolean(document.querySelector('.ct-later'))]; })()`);
    const later = `[...document.querySelectorAll('.ct-need')].find(node => node.dataset.key.includes('${runId}'))?.querySelector('[data-act=need-later]')`;
    await waitFor(() => evaluate(`Boolean(${later})`), 'later button');
    await evaluate(`(() => { const real = window.setTimeout; window.__later = null; window.setTimeout = (run, ms, ...rest) => (ms === 600000 ? (window.__later = run, 0) : real(run, ms, ...rest)); window.__realTimeout = real; ${later}.click(); return true; })()`);
    await waitFor(async () => q(await mine()) === q([false, true, 'waiting', true]), 'put off');
    await shot('9f-question-later');
    await evaluate("document.querySelector('.ct-later').click(); 0");
    await waitFor(async () => q(await mine()) === q([true, false, 'waiting', false]), 'brought back');
    await waitFor(() => evaluate(`Boolean(${later})`), 'later button again');
    await evaluate(`${later}.click(); 0`);
    await waitFor(async () => (await mine())[1], 'put off again');
    await evaluate('__later(); 0');
    await waitFor(async () => q(await mine()) === q([true, false, 'waiting', false]), 'back in time');
    assert.equal(await evaluate("hermitNotices.list().some(notice => notice.text.startsWith('미룬 일이 아직 기다립니다'))"), true);
  } finally {
    await evaluate('window.__realTimeout && (window.setTimeout = window.__realTimeout); hermitSidePanel.bringBack(); hermitControl.close(); 0').catch(() => {});
    // 선택 입력 검사에서 중단돼도 공유 시험 셸의 다음 명령 앞에 숫자가 남지 않게 한다.
    await evaluate(`api.input(${pane}.id, String.fromCharCode(27)).then(() => true)`);
    await mark('returned;claude;0;' + runId).catch(() => {});
    await evaluate(`(() => { const p = ${pane}, s = ${q(saved)}; p.agentState = s.agentState; p.agentName = s.agentName; return true; })()`).catch(() => {});
    fs.rmSync(file, { force: true });
    fs.rmSync(body, { force: true });
  }
};
