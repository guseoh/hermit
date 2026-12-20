// Task 02: 앱 셸(스크래치)에서 직접 친 에이전트 CLI도 실행 기록에 오르고 훅 신호를 받는다.
// 가짜 claude.cmd가 실제 agent-hook.ps1로 작업 중 → 완료를 알리고 끝난다.
module.exports = async ({ evaluate, waitFor, assert, fixtures, fs, path, profile }) => {
  const repo = fixtures[0].cwd;
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1');
  const bin = path.join(profile, 'fake-cli');
  fs.mkdirSync(bin, { recursive: true });
  const fake = path.join(bin, 'claude.cmd');
  const callHook = event => '@powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + hook + '" ' + event + ' <nul\r\n';
  fs.writeFileSync(fake, callHook('claude-prompt') + '@ping -n 2 127.0.0.1 >nul\r\n' + callHook('claude-stop') + '@exit /b 0\r\n');

  await evaluate('newDockTerminal(' + JSON.stringify(repo) + ').then(() => true)');
  const pane = 'scratchShellTabs()[0]?.activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'scratch shell at prompt');
  const paneId = await evaluate(pane + '.id');
  const runs = () => evaluate('api.runsList().then(list => list.filter(r => r.paneId === ' + JSON.stringify(paneId) + '))');

  try {
    await evaluate(`api.input(${JSON.stringify(paneId)}, ${JSON.stringify("& '" + fake.replace(/'/g, "''") + "'\r")}).then(() => true)`);
    await waitFor(async () => (await runs()).some(run => run.status === 'ended'), 'shell run ended');
    const [run] = await runs();
    assert.equal(run.agent, 'claude');
    assert.equal(run.hook, true, '셸 터미널에도 훅 파이프가 있어 상태 신호가 온다');
    assert.equal(run.lastEvent, 'claude-stop');
    assert.deepEqual([run.exitCode, run.endReason], [0, 'exited']);
  } finally {
    await evaluate('closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
  }
};
