// 실행 서비스를 켠 채 셸 없이 띄운 에이전트: 앱을 강제로 끄고 다시 켜도 같은 CLI에 다시 붙어 입력이 되고,
// CLI가 끝나면 셸을 거치지 않은 실행과 똑같이 끝이 한 번 처리된다. 끝나면 서비스를 끄고 다시 띄운다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, sleep, assert, fs, path, profile, restart }) => {
  const client = require('../../main/service/client.cjs');
  const settings = path.join(profile, 'service-settings.json');
  const fake = setupFakeAgent(profile, 'direct-service');
  const q = JSON.stringify;
  const exeBefore = await evaluate(`localStorage.getItem('agent-exe-claude')`);
  fs.writeFileSync(settings, JSON.stringify({ enabled: true }));
  try {
    await restart();
    await waitFor(() => evaluate('api.serviceState().then(s=>s.running&&s.state==="connected")'), 'service connected', 20000);
    await waitFor(() => evaluate('window.hermitLayoutRestored'), 'initial layout restored');
    const prior = await evaluate('saveWorkbenchLayout(); localStorage.getItem(workspaceLayoutKey)');
    const id = await evaluate(`(localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}),
      openWorkspace(${q(profile)}, 'claude', ${q({ id: 'ec33ebf9-0cba-4100-8142-c61503f6c588' })}, ${q(fake.executable('claude'))}, workAreaFor()).then(pane => pane.id))`);
    const pane = `panes.get(${q(id)})`;
    const type = text => evaluate(`window.ptyBridge.pasteToActiveTerminal(${q(text)}, { pane: ${pane}, submit: true, label: '시험' })`);
    await waitFor(() => fake.events('ready').length === 1, 'direct ready', 30000);
    const start = fake.events('start')[0];
    assert.equal(await evaluate(`${pane}.direct`), start.run);
    await waitFor(() => evaluate(`${pane}.runId === ${q(start.run)}`), 'run recorded', 15000);
    const reattach = async layout => {
      await waitFor(() => JSON.parse(fs.readFileSync(path.join(profile, 'workbench-state.json'), 'utf8')).values['agent-workspace-layout-v3'] === layout, 'layout on disk');
      await restart();
      await waitFor(() => evaluate(`!!${pane}?.running`), 'reattached pane', 30000);
      process.kill(start.pid, 0); // 같은 CLI가 살아 있다
      assert.deepEqual(await evaluate(`[${pane}.attachedLive, ${pane}.direct, ${pane}.agentState]`), [true, start.run, 'started']);
      assert.deepEqual(await evaluate(`[${pane}.launcher, ${pane}.agentName]`), ['claude', 'claude']);
      await waitFor(() => evaluate(`${pane}.runId === ${q(start.run)}`), 'run after reattach', 15000);
      await waitFor(() => evaluate('window.hermitLayoutRestored'), 'layout restored after reattach');
    };
    const saved = await evaluate('saveWorkbenchLayout(); localStorage.getItem(workspaceLayoutKey)');
    assert.notEqual(saved, prior);
    await reattach(saved);
    // 배치에 새 탭을 쓰기 전에 창이 강제 종료된 경우도 같은 실행으로 이어져야 한다.
    await evaluate(`localStorage.setItem(workspaceLayoutKey, ${q(prior)}); 0`);
    await reattach(prior);
    await type('다시 붙은 뒤 요청');
    await waitFor(() => fake.submits().length === 1, 'input after reattach', 20000);
    assert.deepEqual(fake.submits(), ['다시 붙은 뒤 요청']);
    await waitFor(() => evaluate(`${pane}.hookState === 'done'`), 'turn done after reattach', 20000); // 훅이 같은 실행으로 들어온다

    // 서비스가 띄운 Claude의 훅은 서비스의 HTTP 훅 서버로 가야 한다(창의 주소로 보내면 토큰이 달라 403).
    assert.deepEqual(fake.events('hook').map(entry => [entry.hook, entry.status]), [['claude-prompt', 204], ['claude-stop', 204]]);

    await type('/exit');
    await waitFor(() => evaluate(`Boolean(${pane}.section.querySelector('.pane-ended'))`), 'ended bar', 15000);
    const ended = await waitFor(async () => (await evaluate('api.runsList()')).find(run => run.id === start.run && run.status === 'ended'), 'run ended', 10000);
    assert.deepEqual([ended.endReason, ended.exitCode], ['exited', 0]);
    assert.equal(await evaluate(`Boolean(${pane}.failure)`), false);
    assert.equal(fake.events('start').length, 1, '다시 띄우지 않았다');
    await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => true)`);
  } finally {
    fs.rmSync(settings, { force: true });
    // 시험 프로필의 서비스만 끈다.
    const info = client.locate(profile);
    if (info) {
      try {
        const gui = await client.connect(info, { kind: 'gui' });
        await gui.request('shutdown', { mode: 'stop-all' }).catch(() => {});
        await sleep(500);
        await gui.request('shutdown', { mode: 'if-idle' }).catch(() => {});
        gui.close();
      } catch {}
      for (let i = 0; i < 40 && client.locate(profile); i++) await sleep(100);
      if (client.locate(profile)) { try { process.kill(info.pid); } catch {} }
    }
    // 서비스가 먼저 종료돼도 실행기 설정이 디스크에 기록되기 전에는 창을 강제 종료하지 않는다.
    await evaluate(exeBefore === null ? "localStorage.removeItem('agent-exe-claude'); 0" : `localStorage.setItem('agent-exe-claude', ${q(exeBefore)}); 0`);
    await waitFor(() => (JSON.parse(fs.readFileSync(path.join(profile, 'workbench-state.json'), 'utf8')).values['agent-exe-claude'] ?? null) === exeBefore, 'restore direct executable');
    await restart();
    assert.equal(await evaluate("localStorage.getItem('agent-exe-claude')"), exeBefore);
  }
};
