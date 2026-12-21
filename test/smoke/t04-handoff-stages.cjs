// T04: 인계 하나를 한 handoffId로 준비→붙여넣음→제출→확인→실행까지 잇고, 시작 실패·대상 변경은 붙여 넣지 않는다.
// 가짜 에이전트 CLI(test/fixtures/fake-agent)로 실제 PTY·훅·실행 기록 경로를 지난다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, sleep, assert, profile }) => {
  const fake = setupFakeAgent(profile, 'fake-t04');
  const exe = JSON.stringify(fake.executable('claude'));
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), mode: hermitInitialPrompt.get() })`);
  // 대기 배너 기준(30초)을 3초로 줄여 '기준을 넘겨도 배너가 없다'를 짧게 본다.
  await evaluate(`localStorage.setItem('agent-exe-claude', ${exe}); hermitInitialPrompt.set('submit'); hermitHandoffWait.bannerMs = 3000; 0`);
  const handoff = (body, items) => evaluate(`(async () => {
    const source = tasks.find(t => t.name === 'Claude sample');
    const q = hermitAgentTurns;
    if (q.getQueue(source.id).length) q.clearQueue(source.id);
    q.setPaused(source.id, false);
    q.setQueue(source.id, ${JSON.stringify(items)});
    const tab = await executeHandoff(resolveHandoffSource(source), 'claude', ${JSON.stringify(body)}, { migrateQueue: true });
    window.__t04 = { source, target: tab.task, tab };
    return { target: tab.task.id, pane: tab.activePane.id };
  })()`);
  const view = () => evaluate(`(() => {
    const { source, target, tab } = window.__t04;
    const d = hermitDeliveries.get(target.id);
    return { state: d?.state, reason: d?.reason ?? null, handoffId: d?.handoffId, stages: Object.keys(d?.stages ?? {}), submission: d?.submission ?? null,
      source: hermitAgentTurns.getQueue(source.id).length, target: hermitAgentTurns.getQueue(target.id).length,
      banners: tab.host.querySelectorAll('.pending-prompt-banner').length };
  })()`);
  const cleanup = () => evaluate(`(async () => {
    const { source, target, tab } = window.__t04 ?? {};
    if (!tab) return true;
    hermitAgentTurns.clearQueue(source.id);
    hermitAgentTurns.clearQueue(target.id);
    await closeTab(tab, { confirm: false });
    if (tasks.includes(target)) tasks.splice(tasks.indexOf(target), 1);
    delete window.__t04;
    persist();
    return true;
  })()`);

  try {
    // 1) 정상: 인계 본문 1회 제출, 수락 뒤 원본 대기열 2건이 대상으로 옮겨져 순서대로 한 번씩 나간다.
    fake.config({ mode: 'ok', workMs: 200 }).reset();
    const first = await handoff('인계 본문 T04', ['후속 1', '후속 1']);
    await waitFor(async () => (await view()).state === 'done', 'handoff delivered and done', 60000);
    let seen = await view();
    assert.equal(seen.handoffId, first.target, 'handoffId = 받는 작업 ID');
    assert.deepEqual(seen.stages, ['preparing', 'pasted', 'sent', 'accepted', 'done']);
    assert.equal(seen.submission, 'auto');
    await waitFor(() => fake.submits().length >= 3, 'queued follow-ups sent', 60000);
    await sleep(2500);
    assert.deepEqual(fake.submits(), ['인계 본문 T04', '후속 1', '후속 1'], '본문 1회, 같은 문장 후속 2건은 각각 1회');
    seen = await view();
    assert.deepEqual([seen.source, seen.target], [0, 0]);
    await cleanup();

    // 2) 시작 실패: CLI가 곧바로 끝난다. 배너 기준을 넘겨도 원본 2·대상 0, 붙여넣기 0, 대기 배너 0.
    fake.config({ mode: 'fail-start' }).reset();
    await handoff('보내면 안 되는 본문', ['남을 1', '남을 2']);
    await waitFor(async () => (await view()).state === 'failed', 'start failure recorded', 30000);
    await sleep(3500);
    seen = await view();
    assert.equal(seen.reason, 'cli-exited');
    assert.deepEqual([seen.source, seen.target, seen.banners], [2, 0, 0]);
    assert.deepEqual(seen.stages, ['preparing', 'failed']);
    assert.equal(fake.events('paste').length + fake.submits().length, 0, '허위 전달 0');
    await cleanup();

    // 3) 대상 변경: 첫 요청을 기다리는 동안 같은 터미널에 다른 에이전트가 떴다 → 타이머·배너 정리, 붙여넣기 0.
    fake.config({ mode: 'ok', readyDelayMs: 4000 }).reset();
    const third = await handoff('다른 에이전트에게 가면 안 됨', ['남을 3']);
    await evaluate(`panes.get(${JSON.stringify(third.pane)}).terminal.write('\\x1b]777;workbench-agent;started;codex;\\x07'); 0`);
    await waitFor(async () => (await view()).state === 'failed', 'target change recorded', 15000);
    await sleep(6000);
    seen = await view();
    assert.equal(seen.reason, 'target-changed');
    assert.deepEqual([seen.source, seen.target, seen.banners], [1, 0, 0]);
    assert.equal(fake.events('paste').length + fake.submits().length, 0);
    assert.equal(await evaluate(`typeof panes.get(${JSON.stringify(third.pane)})?.revalidateInitialPrompt`), 'undefined', '재확인 훅도 해제');
  } finally {
    await cleanup().catch(() => {});
    await evaluate(`localStorage.setItem('agent-exe-claude', ${JSON.stringify(prior.exe)}); hermitInitialPrompt.set(${JSON.stringify(prior.mode)}); hermitHandoffWait.bannerMs = 30000; 0`);
  }
};
