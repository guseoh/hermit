// 한도 회복 알림(E-4): 채팅과 작업이 한도에 걸린 것을 기억하고, 앱을 껐다 켜도 남으며, 풀리면 묻기만 한다(보내지 않는다).
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, profile, fixtures, restart }) => {
  const fake = setupFakeAgent(profile, 'zz7-limit'), q = JSON.stringify, cwd = fixtures[1].cwd, key = 'hermit-limit-waits-v1';
  const before = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), mode: hermitInitialPrompt.get(), talk: localStorage.getItem('hermit-talk-v1') })`);
  const saved = () => evaluate(`JSON.parse(localStorage.getItem('${key}') ?? '[]')`);
  const banner = where => evaluate(`${where}?.querySelector('.pane-limit-back .pane-quota-text')?.textContent ?? null`);
  // 시험용 앱은 강제로 끝난다. 바꾼 값이 디스크에 적힌 뒤에 끈다.
  const written = () => waitFor(async () => {
    const all = JSON.parse(fs.readFileSync(path.join(profile, 'workbench-state.json'), 'utf8')).values, keys = ['agent-workspace-layout-v3', 'hermit-features-v1', 'agent-exe-claude', 'hermit-talk-v1', key];
    const now = await evaluate(`${q(keys)}.map(name => localStorage.getItem(name))`);
    return keys.every((name, i) => (all[name] ?? null) === now[i]);
  }, 'state on disk');
  const reopen = async () => {
    await evaluate('saveWorkbenchLayout()');
    await written();
    await restart();
    await waitFor(() => evaluate('window.hermitLayoutRestored === true'), 'layout restored', 60000);
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  };
  let id = null, task = null;
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`hermitInitialPrompt.set('submit'); localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}); localStorage.setItem('hermit-talk-v1', '1'); hermitFeatures.set('limitResume', true); 0`);

    // 작업은 사건으로, 채팅은 Codex가 한도로 끝낸 요청으로 걸린다. 채팅을 앞에 둔다.
    task = await evaluate(`createPipelineTaskSession({ name: '한도 작업', provider: 'claude', cwd: ${q(cwd)}, prompt: '첫 요청', area: workAreaFor() }).then(made => made.task.id)`);
    const tab = `sessionTabs.get(${q(task)})`;
    await waitFor(() => evaluate(`${tab}?.activePane?.hookState === 'done'`), 'first turn', 40000);
    // 사용량에 적힌 초기화 시각이 우선한다. 여기서는 CLI가 말한 시각만 있는 조건을 만든다.
    await evaluate('hermitAgentUsage.setDataForTest({ claude: null, codex: null }); 0');
    await evaluate(`document.dispatchEvent(new CustomEvent('hermit-quota-hit', { detail: { pane: ${tab}.activePane, hit: { provider: 'claude', matched: 'x', resetText: '11:59 pm' } } })); 0`);
    id = await evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(cwd)} }).chatId`);
    const chat = `hermitAgentChat.activeChats.get(${q(id)})`;
    await evaluate(`${chat}.dispatchTurn('한도', []); 0`);
    await waitFor(async () => (await saved()).length === 2, 'both remembered');
    const first = await saved();
    assert.deepEqual(first.map(entry => [entry.key, entry.provider, entry.ready]), [['task:' + task, 'claude', ''], ['chat:' + id, 'codex', '']]);
    assert.ok(first.every(entry => entry.at > Date.now() && new Date(entry.at).getMinutes() === 59), '말한 시각을 읽는다');
    assert.equal(await evaluate(`${chat}.turns.at(-1).status`), 'error');
    await sleep(700); // 대화 저장

    // 껐다 켜도 그대로 기다린다. 풀리면 보이는 채팅에는 배너를, 아직 켜지 않은 작업에는 알림만 띄운다.
    await reopen();
    assert.deepEqual(await saved(), first);
    assert.equal(await evaluate('hermitLimitResume.isRunning()'), true);
    assert.equal(await banner(`${chat}.tab.host`), null);
    const turns = await evaluate(`${chat}.turns.length`), sent = fake.submits().length;
    await evaluate(`hermitAgentUsage.setDataForTest({ claude: null, codex: { installed: true, status: 'ok', updatedAt: Date.now() + 1000, session: { usedPercent: 5 }, weekly: { usedPercent: 10 } } }); hermitLimitResume.check({ now: Date.now() + 86400000, refresh: false }).then(() => 0)`);
    assert.match(await banner(`${chat}.tab.host`), /Codex 한도가 풀렸습니다/);
    assert.equal(await evaluate(`Boolean(${tab}.placeholder)`), true);
    assert.deepEqual((await saved()).map(entry => entry.ready), ['passed', 'recovered'], '확인하지 못한 것은 풀렸다고 하지 않는다');
    await evaluate(`activateWorkAreaTab(${chat}.tab); 0`);
    await sleep(300);
    await shot('zz-7-limit-chat');

    // 답하기 전에 또 껐다 켜도 다시 묻는다. 작업은 탭을 열어 터미널이 뜰 때 묻는다.
    await reopen();
    assert.match(await banner(`${chat}.tab.host`), /Codex 한도가 풀렸습니다/);
    await evaluate(`activateWorkAreaTab(${tab}); 0`);
    await waitFor(() => evaluate(`${tab}?.activePane?.running === true && !${tab}.activePane.shellStartPending`), 'task opened', 40000);
    assert.match(await banner(`${tab}.host`), /Claude.* 한도가 풀릴 시각이 지났습니다/);
    await shot('zz-7-limit-task');
    await evaluate(`${tab}.host.querySelector('.pane-limit-back .ghost').click(); 0`);
    assert.deepEqual((await saved()).map(entry => entry.key), ['chat:' + id]);

    // 글은 입력칸에만 넣는다. 보내는 것은 사용자다.
    await evaluate(`${chat}.tab.host.querySelector('.pane-limit-back .primary').click(); 0`);
    assert.equal(await evaluate(`${chat}.composerBar.getValue()`), '이어서 진행해 주세요');
    assert.deepEqual([await evaluate(`${chat}.turns.length`), fake.submits().length, await saved(), await banner(`${chat}.tab.host`)], [turns, sent, [], null]);

    // 먼저 이어서 시키면 잊는다. 끄면 저장한 것도 지운다.
    await evaluate(`${chat}.dispatchTurn('한도', []); 0`);
    await waitFor(async () => (await saved()).length === 1, 'remembered again');
    await evaluate(`${chat}.dispatchTurn('답', []); 0`);
    await waitFor(async () => !(await saved()).length, 'forgotten');
    await evaluate(`${chat}.dispatchTurn('한도', []); 0`);
    await waitFor(async () => (await saved()).length === 1, 'remembered once more');
    await evaluate("hermitFeatures.set('limitResume', false); 0");
    assert.deepEqual([await saved(), await evaluate('hermitLimitResume.isRunning()')], [[], false]);
  } finally {
    await evaluate(`(async () => { hermitFeatures.set('limitResume', false);
      const chat = hermitAgentChat.activeChats.get(${q(id)}); if (chat) { removeWorkAreaTab(chat.tab); hermitAgentChat.activeChats.delete(${q(id)}); }
      for (const item of tasks.filter(item => item.name === '한도 작업')) await closeWorkTab(item, { confirm: false });
      for (const [name, value] of [['agent-exe-claude', ${q(before.exe)}], ['hermit-talk-v1', ${q(before.talk)}]]) if (value === null) localStorage.removeItem(name); else localStorage.setItem(name, value);
      hermitInitialPrompt.set(${q(before.mode)}); return 0; })()`).catch(() => {});
    await written();
    await restart(); // 설정의 스위치는 켤 때 만들어진다. 끈 모양으로 돌려놓는다
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
