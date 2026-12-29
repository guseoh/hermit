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
    const id = await evaluate(`(localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}),
      openWorkspace(${q(profile)}, 'claude', ${q({ id: 'ec33ebf9-0cba-4100-8142-c61503f6c588' })}, ${q(fake.executable('claude'))}, workAreaFor()).then(pane => pane.id))`);
    const pane = `panes.get(${q(id)})`;
    const type = text => evaluate(`window.ptyBridge.pasteToActiveTerminal(${q(text)}, { pane: ${pane}, submit: true, label: '시험' })`);
    await waitFor(() => fake.events('ready').length === 1, 'direct ready', 30000);
    const start = fake.events('start')[0];
    assert.equal(await evaluate(`${pane}.direct`), start.run);
    await waitFor(() => evaluate(`${pane}.runId === ${q(start.run)}`), 'run recorded', 15000);
    await evaluate('saveWorkbenchLayout(); true');
    await sleep(800);

    await restart();
    await waitFor(() => evaluate(`!!${pane}?.running`), 'reattached pane', 30000);
    process.kill(start.pid, 0); // 같은 CLI가 살아 있다
    assert.deepEqual(await evaluate(`[${pane}.attachedLive, ${pane}.direct, ${pane}.agentState]`), [true, start.run, 'started']);
    await waitFor(() => evaluate(`${pane}.runId === ${q(start.run)}`), 'run after reattach', 15000);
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
    await evaluate(exeBefore === null ? `localStorage.removeItem('agent-exe-claude')` : `localStorage.setItem('agent-exe-claude', ${q(exeBefore)})`).catch(() => {});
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
    await restart();
  }
};
