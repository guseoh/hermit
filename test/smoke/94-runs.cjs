// 실행 기록(Task 01) 끝에서 끝까지: 앱이 띄운 에이전트 터미널에서 실제 agent-hook.ps1을 실행해
// 파이프 → main 실행 기록(main/runs.cjs) → run-update → 작업 상태·배지로 이어지는지 본다.
module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures, path }) => {
  const id = JSON.stringify(fixtures[1].id);
  const runId = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1').replace(/'/g, "''");
  const pane = 'sessionTabs.get(' + id + ').activePane';
  const task = 'tasks.find(t => t.id === ' + id + ')';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'claude sample at prompt');
  const saved = await evaluate(`(() => { const p = ${pane}; return { agentState: p.agentState ?? null, agentName: p.agentName ?? null }; })()`);

  const runHook = event => evaluate(`api.input(${pane}.id, "$env:HERMIT_RUN_ID='${runId}'; & '${hook.replace(/\\/g, '\\\\')}' ${event}\\r").then(() => true)`);
  const tuiState = () => evaluate('runtime(' + task + ').tuiState ?? null');
  const run = () => evaluate('api.runsList().then(list => list.find(r => r.id === ' + JSON.stringify(runId) + ') ?? null)');

  try {
    // prompt.ps1이 보내는 시작 마커(실행 ID 포함) → 실행이 작업에 연결돼 열린다.
    await evaluate(`new Promise(resolve => ${pane}.terminal.write("\\x1b]777;workbench-agent;started;claude;${runId}\\x07", resolve)).then(() => true)`);
    await waitFor(async () => (await run())?.status === 'running', 'run started');
    assert.equal((await run()).taskId, fixtures[1].id);

    // 실제 훅 스크립트 → 작업 중 → 입력 대기
    await runHook('claude-prompt');
    await waitFor(async () => await tuiState() === 'working', 'working from hook');
    assert.equal(await evaluate('typeof runtime(' + task + ').workingSince'), 'number');
    await runHook('claude-notification');
    await waitFor(async () => await tuiState() === 'waiting', 'waiting from hook');
    assert.match(await evaluate(pane + '.badge.textContent'), /Claude · 입력 대기/);

    // 완료 뒤의 유휴 알림은 완료를 덮지 않는다.
    await runHook('claude-stop');
    await waitFor(async () => await tuiState() === 'done', 'done from hook');
    await runHook('claude-notification');
    await sleep(2500);
    assert.equal(await tuiState(), 'done');
    assert.equal((await run()).hook, true);

    // 복귀 마커 → 실행 종료, 작업 상태가 비워진다. 끝난 실행에 늦게 온 훅은 버린다.
    await evaluate(`new Promise(resolve => ${pane}.terminal.write("\\x1b]777;workbench-agent;returned;0\\x07", resolve)).then(() => true)`);
    await waitFor(async () => (await run())?.status === 'ended', 'run ended');
    assert.equal(await tuiState(), null);
    assert.equal((await run()).exitCode, 0);
    await runHook('claude-prompt');
    await sleep(2500);
    assert.equal(await tuiState(), null, '끝난 실행의 늦은 훅은 상태를 바꾸지 않는다');
  } finally {
    await evaluate(`(() => {
      const p = ${pane};
      api.input(p.id, "Remove-Item Env:HERMIT_RUN_ID -ErrorAction SilentlyContinue\\r");
      Object.assign(p, ${JSON.stringify(saved)});
      p.hookState = undefined;
      setPaneBadge(p, null);
      return true;
    })()`);
  }
};
