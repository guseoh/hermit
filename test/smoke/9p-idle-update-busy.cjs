// 유휴 자동 업데이트가 미룰 일을 렌더러가 main에 알리는지(트레이 상태 working·waiting·busy).
// 예전에는 작업 세션만 세서, 작업이 붙지 않은 터미널(스크래치·프로필로 연 에이전트)에서 턴이 돌거나
// 셸 명령이 돌아도 0을 보냈고, Hermit을 10분 쓰지 않으면 업데이트가 앱을 다시 시작해 그 일을 끊을 수 있었다.
module.exports = async ({ evaluate, waitFor, assert, fixtures }) => {
  const repo = fixtures[0].cwd;
  await evaluate('newDockTerminal(' + JSON.stringify(repo) + ').then(() => true)');
  const pane = 'scratchShellTabs()[0]?.activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'scratch shell at prompt');
  const paneId = JSON.stringify(await evaluate(pane + '.id'));
  // 마지막으로 main에 보낸 값(workspace.js의 scheduleTrayState가 남긴다).
  const sent = () => evaluate('JSON.parse(lastTray || "{}")');

  try {
    assert.equal(await evaluate(pane + '.tab.task ?? null'), null, '작업이 붙지 않은 터미널이다');

    // 셸에서 명령이 도는 동안: busy. 사용자가 친 것처럼 xterm 입력으로 보낸다(프롬프트에서 Enter = 명령 시작).
    const type = text => evaluate(`(() => { panes.get(${paneId}).terminal.input(${JSON.stringify(text)}, true); return true; })()`);
    await type('Start-Sleep -Seconds 60\r');
    await waitFor(() => evaluate('!!' + pane + '.commandRunning'), 'command started');
    await waitFor(async () => (await sent()).busy >= 1, 'running shell command counted as busy');

    // 명령이 끝나면(Ctrl+C로 프롬프트 복귀) busy가 빠진다. 느린 Windows CI에서는 Start-Sleep 진입 직전의 첫 Ctrl+C가 씹힐 수 있어 3초마다 한 번 더 보낸다.
    let lastInterrupt = 0;
    await waitFor(async () => {
      const done = await evaluate(pane + '.atPrompt === true && !' + pane + '.commandRunning');
      if (done) return true;
      if (Date.now() - lastInterrupt >= 3000) {
        lastInterrupt = Date.now();
        await type('\u0003');
      }
      return false;
    }, 'command interrupted', 30000);
    await waitFor(async () => (await sent()).busy === 0, 'busy cleared after command');
    // 끊은 명령은 '확인하지 않은 실패'로 남을 수 있다(창에 포커스가 없으면 보지 않은 것으로 둔다). 그러면 아래 턴 상태보다
    // 실패가 앞서 working이 0으로 나와 시험이 간헐적으로 실패했다. 사용자가 본 것으로 두고 턴 상태만 본다.
    await evaluate(`(() => { const p = panes.get(${paneId}); if (p.lastResult) p.lastResult.seen = true; return true; })()`);

    // 작업이 붙지 않은 터미널의 에이전트 턴: working. 승인·입력 대기: waiting.
    await evaluate(`(() => { const p = panes.get(${paneId}); p.hookState = 'working'; window.scheduleTerminalList(); return true; })()`);
    await waitFor(async () => (await sent()).working >= 1, 'non-task agent turn counted as working');
    await evaluate(`(() => { const p = panes.get(${paneId}); p.hookState = 'waiting'; window.scheduleTerminalList(); return true; })()`);
    await waitFor(async () => { const value = await sent(); return value.waiting >= 1 && value.working === 0; }, 'non-task agent waiting counted');
  } finally {
    await evaluate(`(() => { const p = panes.get(${paneId}); if (p) p.hookState = undefined; window.scheduleTerminalList(); return true; })()`);
    await evaluate('closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
  }
};
