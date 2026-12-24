// 상태 신호(OSC 7501): 가짜 CLI가 실제 터미널에 보낸 신호를 왼쪽 목록·패널 머리·관제가 같은 이름으로 보인다.
// 신호만으로는 승인 단추를 켜거나 다음 요청을 보내지 않고, 뒤이어 온 훅과 같은 완료를 두 번 세지 않는다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, sleep, assert, shot, profile, fixtures }) => {
  const q = JSON.stringify, cwd = q(fixtures[0].cwd), open = [];
  const was = await evaluate('hermitUi.get()');
  const start = async (tool, config) => {
    const fake = setupFakeAgent(profile, 'fake-signal-' + tool);
    fake.config(config).reset();
    const id = await evaluate(`openWorkspace(${cwd}, ${q(tool)}, undefined, ${q(fake.executable(tool))}, workAreaFor()).then(pane => pane.id)`);
    open.push(id);
    await waitFor(() => fake.events('ready').length === 1, tool + ' ready', 30000);
    await waitFor(() => evaluate(`!!liveRuns.get(panes.get(${q(id)})?.runId)`), tool + ' run', 15000);
    return { fake, id };
  };
  const ask = (id, text) => evaluate(`window.ptyBridge.pasteToActiveTerminal(${q(text)}, { pane: panes.get(${q(id)}), submit: true, label: '시험' })`);
  const view = id => evaluate(`(() => { const p = panes.get(${q(id)}), item = paneItem(p), run = liveRuns.get(p.runId);
    return { state: item.state, status: run?.status ?? null, name: hermitWorkState.workStateName(item), source: item.evidenceSource, evidence: run?.evidence ?? null, turns: run?.turnCount ?? 0,
      buttons: hermitApprovals.decisionButtons(item).length }; })()`);
  const until = (id, name, label) => waitFor(async () => (await view(id)).name === name, label, 15000);
  const notices = id => evaluate(`hermitNotices.list().filter(n => n.target?.paneId === ${q(id)} && /완료/.test(n.text ?? '')).length`);
  try {
    await evaluate(`toggleSidebar('workspaces-panel', false); 0`);

    // 1) Claude: 승인 → 작업 → 완료를 신호로 먼저 알리고, 훅의 완료는 그보다 늦게 온다.
    const claude = await start('claude', { workMs: 9000, signals: [[200, 'working'], [900, 'blocked:permission'], [4500, 'working'], [5500, 'done']] });
    await evaluate(`(() => { const p = panes.get(${q(claude.id)}); hermitComposerDock.queue.enqueue(p.id, { text: '다음 요청', attachments: [] }); return 0; })()`);
    await ask(claude.id, '첫 요청');
    await until(claude.id, '승인 대기', 'approval by signal');
    const asked = Date.now();
    const waiting = await view(claude.id);
    assert.deepEqual([waiting.source, waiting.evidence, waiting.buttons], ['osc', 'osc', 0], '신호뿐인 승인에는 답하는 단추가 없다: ' + q(waiting));
    await sleep(400);
    const shown = await evaluate(`(() => { const row = [...document.querySelectorAll('.sn-row, [data-terminal-row]')].find(node => node.dataset.key === ${q(claude.id)} || node.dataset.terminalRow === ${q(claude.id)});
      return { row: row?.innerText ?? '', title: row?.querySelector('[title]')?.title ?? '', glyph: row?.dataset.state + ' ' + [...(row?.querySelectorAll('[data-state], svg') ?? [])].map(n => (n.dataset?.state ?? '') + ' ' + n.getAttribute('class')).join('|') }; })()`);
    assert.match(shown.glyph + shown.title + shown.row, /approval|승인 대기/, '왼쪽 목록: ' + q(shown));
    await shot('9f-signal-approval');
    await sleep(Math.max(0, 2200 - (Date.now() - asked)));
    // 보고 있는 터미널은 끝나자마자 확인한 것이 되어 '유휴'로 보인다. 그래서 실행 기록의 상태를 본다.
    assert.equal(await evaluate(`hermitNotices.list().filter(n => n.target?.paneId === ${q(claude.id)} && (n.text ?? '').includes('승인 대기')).length`), 1, '승인 알림은 한 번');
    await waitFor(async () => (await view(claude.id)).status === 'done', 'done by signal', 15000);
    const early = await view(claude.id);
    assert.equal(early.evidence, 'osc');
    await sleep(800);
    assert.deepEqual(claude.fake.submits(), ['첫 요청'], '신호의 완료만으로 다음 요청을 보내지 않는다');
    await waitFor(async () => (await view(claude.id)).evidence === 'hook', 'hook confirms', 15000);
    // 가짜 CLI는 훅을 보낸 다음 기록하므로 앱이 먼저 알 수 있다.
    await waitFor(() => claude.fake.events('hook').filter(entry => entry.hook === 'claude-stop').length === 1, 'stop hook logged', 5000);
    // 가짜 CLI는 훅을 보낸 직후 잠깐 바빠, 그때 온 글은 submit-while-busy로 적는다. 어느 쪽이든 한 번 도착했으면 된다.
    const arrived = () => claude.fake.log().filter(entry => /^submit/.test(entry.event)).map(entry => entry.event + ':' + entry.text);
    try { await waitFor(() => arrived().length === 2, 'queue continues after the hook', 15000); }
    catch (error) { throw new Error(error.message + ' ' + q({ arrived: arrived(), view: await view(claude.id) })); }
    assert.match(arrived()[1], /다음 요청$/);
    const run = (await evaluate('api.runsList()')).find(item => item.paneId === claude.id && item.status !== 'ended');
    assert.deepEqual([run.turns[0].index, run.turns[0].status, run.turnCount], [1, 'done', claude.fake.submits().length], '한 요청은 한 턴: ' + q(run.turns));
    assert.ok(await notices(claude.id) <= 1, '완료 알림은 한 번');

    // 2) Codex와 Antigravity: 훅으로는 알 수 없던 기다림이 보인다.
    for (const [tool, signal, name] of [['codex', 'blocked:question', '입력 대기'], ['agy', 'blocked:auth', '로그인 필요']]) {
      const one = await start(tool, { workMs: 5000, signals: [[200, 'working'], [900, signal], [3500, 'working'], [4000, 'done']] });
      await ask(one.id, tool + ' 요청');
      await until(one.id, name, tool + ' wait');
      await sleep(500);
      const names = await evaluate(`(() => { const id = ${q(one.id)}, row = [...document.querySelectorAll('.sn-row, [data-terminal-row]')].find(node => node.dataset.key === id || node.dataset.terminalRow === id);
        return { list: [row?.innerText, row?.querySelector('[aria-label]')?.getAttribute('aria-label'), ...[...(row?.querySelectorAll('[title]') ?? [])].map(n => n.title)].join(' | '), glyph: hermitGlyphs.stateDisplayLabel(hermitGlyphs.glyphState(paneItem(panes.get(id)))) }; })()`);
      assert.match(names.list, new RegExp(name), tool + ' 왼쪽 목록: ' + q(names));
      assert.equal(names.glyph, name);
      await shot('9f-signal-' + tool);
      await waitFor(async () => (await view(one.id)).evidence === 'hook' && one.fake.events('hook').some(entry => /turn|stop/.test(entry.hook)), tool + ' hook', 20000);
      const end = await view(one.id);
      assert.equal(end.turns, 1, tool + ' 한 턴: ' + q(end));
      assert.ok(['done', 'idle'].includes(end.state), q(end));
    }

    // 3) 관제가 같은 이름으로 센다(새 화면).
    if (was === 'next') {
      const more = await start('claude', { workMs: 6000, signals: [[200, 'working'], [600, 'blocked:auth']] });
      await ask(more.id, '로그인 확인');
      await until(more.id, '로그인 필요', 'auth wait');
      await evaluate(`hermitControl.open({ view: 'status' }); 0`);
      await waitFor(() => evaluate(`document.querySelector('.ct-count[data-state=waiting]') !== null`), 'control counts waiting', 10000);
      await shot('9f-signal-control');
    }
  } finally {
    for (const id of open) await evaluate(`(() => { const p = panes.get(${q(id)}); return p ? closeTab(p.tab, { confirm: false }).then(() => 0) : 0; })()`).catch(() => {});
  }
};
