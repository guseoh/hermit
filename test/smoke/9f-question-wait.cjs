// Claude가 고르기 질문(AskUserQuestion)을 띄우면 훅은 '승인 필요'라고 알린다. 승인 단추(Enter)를 켜면 첫 항목이 골라지므로 질문으로 보여야 한다.
// 실제 훅 스크립트 + 지어낸 Claude 대화 기록으로 본다. 이어서 온 명령 승인에는 단추가 다시 나온다.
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
  } finally {
    await mark('returned;claude;0;' + runId).catch(() => {});
    await evaluate(`(() => { const p = ${pane}, s = ${q(saved)}; p.agentState = s.agentState; p.agentName = s.agentName; return true; })()`).catch(() => {});
    fs.rmSync(file, { force: true });
    fs.rmSync(body, { force: true });
  }
};
