// 7단계 선택 기능: 지침 보기는 펼칠 때만 읽고, 재우기는 조건이 맞는 것만 끝낸 뒤 같은 대화로 이어 열며, 한도 회복은 묻기만 한다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, profile, fixtures }) => {
  const fake = setupFakeAgent(profile, 'zz7-agent'), q = JSON.stringify, cwd = fixtures[1].cwd;
  const before = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), ui: hermitUi.get(), mode: hermitInitialPrompt.get() })`);
  const rules = path.join(cwd, 'AGENTS.md'), had = fs.existsSync(rules);
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`hermitUi.set('next'); window.hermitControl?.close(); hermitInitialPrompt.set('submit'); localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}); 0`);
    if (!had) fs.writeFileSync(rules, '# 시험 규칙\n');
    assert.deepEqual(await evaluate('[hermitSessionSleep.isRunning(), hermitLimitResume.isRunning()]'), [false, false], '꺼져 있으면 타이머가 없다');

    // 작업 세션 하나와, 작업 없이 띄운 에이전트 하나.
    const id = await evaluate(`createPipelineTaskSession({ name: '재울 작업', provider: 'claude', cwd: ${q(cwd)}, prompt: '첫 요청', area: workAreaFor() }).then(made => made.task.id)`);
    const pane = `sessionTabs.get(${q(id)})?.activePane`;
    await waitFor(() => evaluate(`${pane}?.hookState === 'done'`), 'first turn', 40000);
    const conversation = await evaluate(`liveRuns.get(${pane}.runId).session`);

    // 지침: 접힌 채로는 읽지 않고, 펼치면 발견한 파일과 전달 여부를 나눠 적는다. 적용은 늘 확인 불가다.
    await evaluate(`selectTab(${pane}.tab, true); openReview('execution'); 0`);
    await waitFor(() => evaluate('Boolean(document.querySelector("#progress-view [data-act=instructions]"))'), 'instructions row');
    assert.equal(await evaluate('document.querySelector("#progress-view .rp-instructions")'), null);
    await evaluate('document.querySelector("#progress-view [data-act=instructions]").click(); 0');
    await waitFor(() => evaluate('Boolean(document.querySelector("#progress-view .rp-instructions li"))'), 'instruction files');
    const row = await evaluate('[...document.querySelectorAll("#progress-view .rp-instructions li")].map(li => [li.dataset.state, li.textContent]).find(([, text]) => text.startsWith("AGENTS.md"))');
    assert.equal(row[0], 'unknown', '기록이 없는 대화를 전달됨으로 보이지 않는다');
    assert.match(row[1], /확인 불가/);
    await sleep(200);
    await shot('zz-7-instructions');
    await evaluate("hermitFeatures.set('instructionView', false); 0");
    await waitFor(() => evaluate('!document.querySelector("#progress-view [data-act=instructions]")'), 'instructions off');
    await evaluate("hermitFeatures.set('instructionView', true); 0");

    // 재우기: 보이는 것, 확인하지 않은 것, 쓰다 만 글이 있는 것은 재우지 않는다.
    await evaluate("hermitFeatures.set('sleep', true); 0");
    assert.equal(await evaluate('hermitSessionSleep.isRunning()'), true);
    assert.equal(await evaluate(`hermitSessionSleep.sleep(${pane})`), '화면에 보이는 중입니다');
    await evaluate(`newShellTab(${q(cwd)}, ${pane}.tab.workArea).then(made => { window.__z7 = made; return true; })`);
    await waitFor(() => evaluate('__z7.running && __z7.atPrompt === true'), 'other shell');
    await evaluate('selectTab(__z7.tab, true); 0');
    await evaluate(`hermitModelSwitch.recordUserInput(${pane}.id, 'abc'); 0`);
    assert.equal(await evaluate(`hermitSessionSleep.sleep(${pane})`), '보내지 않은 글이 있습니다');
    await evaluate(`hermitModelSwitch.recordUserInput(${pane}.id, '\\u0003'); 0`);
    assert.equal(await evaluate('hermitSessionSleep.tick()'), 0, '30분이 지나기 전에는 저절로 재우지 않는다');
    const order = await evaluate(`${pane}.tab.workArea.tabOrder.indexOf(${pane}.tab)`);
    const focus = await evaluate('active?.id');
    const slept = await evaluate(`(window.__z7old = ${pane}.id, hermitSessionSleep.tick({ now: Date.now() + 3600000 }))`);
    assert.equal(slept, 1, '가려진 채 30분이 지나면 재운다');
    assert.equal(await evaluate('panes.has(__z7old)'), false, '프로세스가 끝난다');
    assert.equal(await evaluate('active?.id'), focus, '보던 탭은 그대로다');
    assert.deepEqual(await evaluate(`(() => { const tab = sessionTabs.get(${q(id)}); return [tab.workArea.tabOrder.indexOf(tab), Boolean(tab.slept), terminalItems().find(item => item.task?.id === ${q(id)}).text]; })()`), [order, true, '재움']);
    assert.ok(await evaluate(`api.scrollbackList().then(list => list.some(entry => entry.id === ${q(id)}))`), '화면 기록이 저장돼 있다');
    await sleep(300);
    await shot('zz-7-slept');
    // 탭을 열면 같은 대화로 이어 연다.
    const starts = fake.events('start').length;
    await evaluate(`activateWorkAreaTab(sessionTabs.get(${q(id)})); 0`);
    await waitFor(() => fake.events('start').length > starts, 'woken', 40000);
    assert.equal(fake.events('start').at(-1).session, conversation, '같은 대화 번호');
    await waitFor(() => evaluate(`Boolean(${pane}?.running)`), 'pane back');
    await evaluate("hermitFeatures.set('sleep', false); 0");
    assert.equal(await evaluate('hermitSessionSleep.isRunning()'), false);

    // 한도 회복: 켜져 있을 때만 기억하고, 풀린 것이 확인되면 배너로 묻기만 한다(보내지 않는다).
    const hit = `document.dispatchEvent(new CustomEvent('hermit-quota-hit', { detail: { pane: ${pane}, hit: { provider: 'claude', matched: 'x', resetText: '' } } }))`;
    await evaluate(hit + '; 0');
    assert.deepEqual(await evaluate('hermitLimitResume.waiting()'), [], '꺼져 있으면 기억하지 않는다');
    await evaluate(`hermitFeatures.set('limitResume', true); ${hit}; 0`);
    assert.equal(await evaluate('hermitLimitResume.waiting().length'), 1);
    const sent = fake.submits().length;
    await evaluate(`hermitAgentUsage.setDataForTest({ claude: { installed: true, status: 'ok', updatedAt: Date.now() + 1000, session: { usedPercent: 5 }, weekly: { usedPercent: 10 } } }); hermitLimitResume.check({ now: Date.now() + 86400000, refresh: false }).then(() => 0)`);
    await waitFor(() => evaluate('Boolean(document.querySelector(".pane-limit-back"))'), 'limit banner');
    assert.match(await evaluate('document.querySelector(".pane-limit-back").textContent'), /한도가 풀렸습니다/);
    assert.deepEqual(await evaluate('[hermitLimitResume.waiting().length, hermitLimitResume.isRunning()]'), [0, false]);
    await sleep(300);
    await shot('zz-7-limit');
    assert.equal(fake.submits().length, sent, '저절로 보내지 않는다');
    await evaluate("hermitFeatures.set('limitResume', false); 0");
  } finally {
    if (!had) fs.rmSync(rules, { force: true });
    await evaluate(`(async () => { for (const id of ['sleep', 'limitResume']) hermitFeatures.set(id, false); hermitFeatures.set('instructionView', true);
      document.querySelectorAll('.pane-limit-back').forEach(node => node.remove());
      for (const task of tasks.filter(task => task.name === '재울 작업')) await closeWorkTab(task, { confirm: false });
      if (window.__z7 && panes.has(__z7.id)) await closeTab(__z7.tab, { confirm: false });
      ${before.exe === null ? "localStorage.removeItem('agent-exe-claude')" : `localStorage.setItem('agent-exe-claude', ${q(before.exe)})`}; hermitInitialPrompt.set(${q(before.mode)}); hermitUi.set(${q(before.ui)}); return 0; })()`).catch(() => {});
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
