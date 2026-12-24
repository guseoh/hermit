// 이어받을 때 에이전트뿐 아니라 모델과 추론 수준도 고른다. 고른 값이 가짜 CLI의 인자까지 가는지 본다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, command, waitFor, assert, shot, profile }) => {
  const fake = setupFakeAgent(profile, 'fake-handoff-target');
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), mode: hermitInitialPrompt.get(), prefs: hermitQuotaWatch.getPrefs(), ids: tasks.map(t => t.id) })`);
  const sourceId = await evaluate(`tasks.find(t => t.provider === 'codex').id`);
  const claudeId = await evaluate(`tasks.find(t => t.provider === 'claude').id`);
  const dialog = 'byId("handoff-dialog")';
  const open = async id => {
    await evaluate(`openHandoff(tasks.find(t => t.id === ${JSON.stringify(id)})); 0`);
    await waitFor(() => evaluate(`${dialog}.open && !byId("handoff-items").hidden && !byId("handoff-prepare").disabled`), 'handoff dialog ready', 20000);
  };
  const pick = id => evaluate(`${dialog}.querySelector('.handoff-agent[data-id=${id}]').click(); 0`);
  const set = (label, value) => evaluate(`(() => { const box = ${dialog}.querySelector('select[aria-label="${label}"]'); box.value = ${JSON.stringify(value)}; box.dispatchEvent(new Event('change')); return box.value; })()`);
  const fields = () => evaluate(`({ model: ${dialog}.querySelector('select[aria-label="모델"]').value, effort: ${dialog}.querySelector('select[aria-label="추론 수준"]').value,
    note: ${dialog}.querySelector('.sd-model-note').textContent, button: byId('handoff-prepare').textContent, chosen: ${dialog}.querySelector('.handoff-agent[aria-checked=true]').dataset.id })`);
  // 이어받기를 누르고 새 작업과 가짜 CLI가 받은 인자를 돌려준다.
  const accept = async () => {
    const known = await evaluate('tasks.map(t => t.id)');
    fake.reset();
    await evaluate('byId("handoff-prepare").click(); 0');
    await waitFor(() => fake.events('start').length === 1, 'fake CLI start', 40000);
    const task = await evaluate(`(() => { const t = tasks.find(item => !${JSON.stringify(known)}.includes(item.id)); return t && { model: t.model, effort: t.effort, last: t.lastModel, provider: t.provider }; })()`);
    return { task, args: fake.events('start')[0].args };
  };
  const after = (args, flag) => args[args.indexOf(flag) + 1];
  try {
    await evaluate(`localStorage.setItem('agent-exe-claude', ${JSON.stringify(fake.executable('claude'))}); hermitInitialPrompt.set('paste'); hermitQuotaWatch.savePrefs({ targets: {} }); 0`);
    fake.config({ mode: 'ok', workMs: 100 });

    await open(sourceId);
    const rows = await evaluate(`[...${dialog}.querySelectorAll('.handoff-agent')].map(row => [row.dataset.id, row.querySelector('.handoff-agent-detail')?.textContent ?? ''])`);
    assert.deepEqual(rows.map(row => row[0]).sort(), ['agy', 'claude', 'codex']);
    assert.deepEqual(rows.at(-1), ['codex', '같은 에이전트 · 새 대화로'], '같은 에이전트는 맨 아래');
    await pick('claude');
    assert.deepEqual(await fields(), { model: '', effort: '', note: '', button: 'Claude로 이어받기', chosen: 'claude' }, '처음에는 CLI 기본값이고 앱이 추천하지 않는다');
    await set('모델', 'opus');
    await set('추론 수준', 'high');
    // 에이전트를 바꿨다 돌아오면 다른 에이전트의 값이 섞이지 않는다.
    await shot('handoff-target');
    const first = await accept();
    assert.deepEqual(first.task, { model: 'opus', effort: 'high', provider: 'claude' });
    assert.deepEqual([after(first.args, '--model'), after(first.args, '--effort')], ['opus', 'high'], first.args.join(' '));

    // 다음번에는 지난번 값으로 시작하고, 그대로 쓰면 지난번 값이라고 남긴다.
    await open(sourceId);
    await pick('claude');
    const last = await fields();
    assert.deepEqual([last.model, last.effort], ['opus', 'high']);
    await waitFor(async () => /지난번 Claude/.test((await fields()).note), 'last-used hint');
    const second = await accept();
    assert.equal(second.task.last, 'opus');
    assert.deepEqual([after(second.args, '--model'), after(second.args, '--effort')], ['opus', 'high']);

    // 한도 배너: 누르면 무엇으로 시작하는지 보이고, 창을 열지 않아도 지난번 값으로 넘긴다.
    const banner = await evaluate(`(() => {
      const task = tasks.find(t => t.id === ${JSON.stringify(sourceId)}), pane = sessionTabs.get(task.id).activePane;
      hermitQuotaWatch.savePrefs({ autoSwitch: true, delaySec: 60 });
      task.model = 'gpt-5.4';
      hermitQuotaWatch.triggerForTest(pane, { provider: 'codex', matched: 'smoke', resetText: '' });
      const node = pane.host.previousElementSibling, button = [...node.querySelectorAll('.pane-quota-actions button')].find(item => item.textContent.startsWith('Claude로'));
      const seen = { text: button.textContent, notice: node.querySelector('.pane-quota-countdown').textContent };
      delete task.model;
      button.click();
      return seen;
    })()`);
    assert.match(banner.text, /^Claude로 이어받기.* · Opus · 추론 높음$/);
    assert.match(banner.notice, /직접 고른 작업이라 자동으로 넘기지 않습니다/);
    fake.reset();
    await waitFor(() => fake.events('start').length === 1, 'banner handoff start', 40000);
    const fast = fake.events('start')[0].args;
    assert.deepEqual([after(fast, '--model'), after(fast, '--effort')], ['opus', 'high'], fast.join(' '));

    // 다시 인계: 지난번 값이 그사이 바뀌어도 실패한 작업이 쓰던 값으로 연다.
    const redo = `tasks.filter(t => t.handoffFrom === ${JSON.stringify(sourceId)}).at(-1)`;
    fake.reset();
    await evaluate(`(() => { const t = ${redo}; hermitQuotaWatch.savePrefs({ targets: { claude: { model: 'haiku', effort: 'low' } } }); hermitHandoff.retry(t); return 0; })()`);
    await waitFor(() => fake.events('start').length === 1, 'retry start', 40000);
    assert.equal(after(fake.events('start')[0].args, '--model'), 'opus');

    // 같은 에이전트로 새 대화. 원래 작업과 다른 세션 번호로 연다.
    await open(claudeId);
    await pick('claude');
    await set('모델', '');
    await set('추론 수준', '');
    const same = await accept();
    assert.ok(!same.args.includes('--model') && !same.args.includes('--effort'), '기본값이면 인자를 붙이지 않는다: ' + same.args.join(' '));
    assert.notEqual(after(same.args, '--session-id'), await evaluate(`tasks.find(t => t.id === ${JSON.stringify(claudeId)}).sessionId ?? null`));

    // 좁고 낮은 창에서도 단추가 보이고 가로로 넘치지 않는다.
    await open(sourceId);
    for (const [width, height] of [[1000, 720], [640, 480]]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const fit = await evaluate(`(() => { const box = byId('handoff-prepare').getBoundingClientRect(), d = ${dialog}, s = d.querySelector('.handoff-scroll');
        return { seen: box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth && box.width > 60, wide: d.scrollWidth > d.clientWidth || s.scrollWidth > s.clientWidth }; })()`);
      assert.deepEqual(fit, { seen: true, wide: false }, width + 'x' + height);
      await shot('handoff-target-' + width);
    }
  } finally {
    await command('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await evaluate(`(async () => {
      if (${dialog}.open) ${dialog}.close();
      for (const task of tasks.filter(t => !${JSON.stringify(prior.ids)}.includes(t.id))) {
        const tab = sessionTabs.get(task.id);
        if (tab) await closeTab(tab, { confirm: false });
        tasks.splice(tasks.indexOf(task), 1);
      }
      persist();
      hermitInitialPrompt.set(${JSON.stringify(prior.mode)});
      hermitQuotaWatch.savePrefs(${JSON.stringify(prior.prefs)});
      ${prior.exe === null ? `localStorage.removeItem('agent-exe-claude')` : `localStorage.setItem('agent-exe-claude', ${JSON.stringify(prior.exe)})`};
      return 0;
    })()`).catch(() => {});
  }
};
