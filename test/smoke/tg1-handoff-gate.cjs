// G1 인계 안전성 승인: 실행 전 실패 → 알림 이동 → 인계 중 추가 입력 → 정상 인계 → 제출 직후 단절 → 앱 강제 종료·재시작을
// 한 흐름으로 지난다. 기준: 같은 queueItemId의 소유자 1곳, 미확인 자동 재전송 0건, 잘못된 대상 입력 0건, 대기열 유실 0건.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, sleep, assert, profile, restart }) => {
  const fake = setupFakeAgent(profile, 'fake-g1');
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), mode: hermitInitialPrompt.get() })`);
  const setup = () => evaluate(`localStorage.setItem('agent-exe-claude', ${JSON.stringify(fake.executable('claude'))}); hermitInitialPrompt.set('submit'); 0`);
  await setup();
  const sourceId = await evaluate(`tasks.find(t => t.name === 'Claude sample').id`);
  const S = JSON.stringify(sourceId);
  // 소유권: 모든 대기열의 항목 ID가 한 번씩만, 그리고 기대한 문구가 하나도 사라지지 않는다.
  const ownership = async expected => {
    const snap = await evaluate('hermitAgentTurns.snapshotForTest()');
    const rows = Object.entries(snap.queues).flatMap(([task, list]) => list.map(item => ({ task, ...item })));
    const ids = rows.map(row => row.queueItemId);
    assert.equal(new Set(ids).size, ids.length, '같은 queueItemId의 소유자는 1곳');
    for (const text of expected) assert.ok(rows.some(row => row.text === text), '대기열 유실 없음: ' + text);
    return { snap, rows };
  };
  const handoff = body => evaluate(`(async () => {
    const source = tasks.find(t => t.id === ${S});
    const tab = await executeHandoff(resolveHandoffSource(source), 'claude', ${JSON.stringify(body)}, { migrateQueue: true });
    return { target: tab.task.id, pane: tab.activePane.id };
  })()`);
  const delivery = id => evaluate(`hermitDeliveries.get(${JSON.stringify(id)})?.state ?? null`);
  const targets = [];
  try {
    await evaluate(`(() => { const q = hermitAgentTurns; q.clearQueue(${S}); q.setPaused(${S}, false); q.setQueue(${S}, ['G1-a', 'G1-b']); return 0; })()`);
    const ids = (await ownership(['G1-a', 'G1-b'])).rows.map(row => row.queueItemId);

    // 1) 실행 전 실패: 붙여넣기 0, 원본 2.
    fake.config({ mode: 'fail-start' }).reset();
    const failed = await handoff('G1 실패할 본문');
    targets.push(failed.target);
    await waitFor(async () => (await delivery(failed.target)) === 'failed', 'pre-run failure', 30000);
    assert.equal(fake.events('paste').length, 0);
    await ownership(['G1-a', 'G1-b']);

    // 2) 알림 이동: 인계 실패 알림에서 그 작업으로.
    await evaluate(`hermitNotices.open('handoff:' + ${JSON.stringify(failed.target)}); 0`);
    await waitFor(() => evaluate(`(() => { const tab = sessionTabs.get(${JSON.stringify(failed.target)}); return !!tab && tab.workArea?.current === tab; })()`), 'notice jump', 15000);

    // 3) 인계 중 추가 입력: 준비 중에 원본에 새 요청 → 보류 항목만 옮겨지고 새 요청은 원본에 남는다.
    // CLI가 시작 표지보다 6초 늦게 준비돼도 한 줄 본문이 사라지지 않아야 한다(예전에는 약 3초 뒤에 보내 버렸다).
    fake.config({ mode: 'ok', readyDelayMs: 6000, workMs: 200 }).reset();
    const ok = await handoff('G1 정상 본문');
    targets.push(ok.target);
    assert.equal(await evaluate(`hermitAgentTurns.enqueuePrompt(${S}, 'G1-c')`), true, '인계 중에도 원본에 추가할 수 있다');
    // 시간 초과면 인계가 어디서 멈췄는지 함께 남긴다(CI에서 한 번 멈췄는데 로그에 까닭이 없었다).
    await waitFor(async () => (await delivery(ok.target)) === 'done', 'handoff done', 60000).catch(async error => {
      const entry = await evaluate(`(() => { const d = hermitDeliveries.get(${JSON.stringify(ok.target)}), p = panes.get(${JSON.stringify(ok.pane)}), run = p && liveRuns.get(p.runId);
        return { state: d?.state, reason: d?.reason, stages: d?.stages, sameRun: d?.executionId === p?.runId, agent: p?.agentState, exited: p?.exited, run: run && { status: run.status, turnStartedAt: run.turnStartedAt } }; })()`);
      throw new Error(error.message + ' ' + JSON.stringify({ entry, agent: fake.log().map(item => [item.event, item.hook, item.at]) }));
    });
    await waitFor(() => fake.submits().length >= 3, 'held items dispatched', 60000);
    await sleep(2500);
    assert.deepEqual(fake.submits(), ['G1 정상 본문', 'G1-a', 'G1-b'], '본문 1회, 보류 항목 각 1회, 인계 뒤 추가분은 보내지 않음');
    assert.ok(fake.log().filter(e => ['paste', 'submit'].includes(e.event)).every(e => e.pane === ok.pane), '잘못된 터미널 입력 0');
    const afterOk = await ownership(['G1-c']);
    assert.deepEqual(afterOk.rows.map(row => [row.task === sourceId, row.text]), [[true, 'G1-c']]);
    assert.ok(!afterOk.rows.some(row => ids.includes(row.queueItemId)), '보낸 항목은 어디에도 남지 않는다');

    // 4) 제출 직후 단절: 붙여넣기를 받자마자 CLI가 끝난다 → 수신 불명/실패, 원본 대기열 유지, 자동 재전송 0.
    fake.config({ mode: 'exit-after-paste' }).reset();
    const cut = await handoff('G1 단절 본문');
    targets.push(cut.target);
    await waitFor(async () => ['uncertain', 'failed'].includes(await delivery(cut.target)), 'disconnect recorded', 30000);
    await sleep(4000);
    assert.equal(fake.events('paste').length, 1, '붙여넣기는 한 번뿐');
    assert.equal(fake.submits().length, 0, '자동 재전송 0');
    await ownership(['G1-c']);
    assert.deepEqual(await evaluate(`hermitAgentTurns.getQueue(${S})`), ['G1-c'], '원본 대기열 그대로');

    // 5) 인계 진행 중 강제 종료 → 재시작: 보류는 확정되지 않고 원본은 멈춤, 재시작 뒤 자동 실행 0.
    await evaluate(`hermitAgentTurns.enqueuePrompt(${S}, 'G1-d')`);
    fake.config({ mode: 'ok', readyDelayMs: 15000 }).reset();
    const pending = await handoff('G1 재시작 직전 본문');
    targets.push(pending.target);
    const held = await evaluate('hermitAgentTurns.snapshotForTest()');
    assert.ok(held.holds.includes(pending.target), '보류 중');
    const restartedAt = Date.now();
    await restart();
    await waitFor(() => evaluate('!!window.hermitAgentTurns && !!window.hermitDeliveries'), 'modules after restart', 30000);
    await setup();
    await sleep(6000);
    const snap = (await ownership(['G1-c', 'G1-d'])).snap;
    assert.deepEqual(snap.holds, [], '재시작은 보류를 확정하지 않는다');
    assert.deepEqual(snap.queues[sourceId].map(item => item.text), ['G1-c', 'G1-d']);
    assert.ok(snap.paused.includes(sourceId), '원본 멈춤(미확인 작업 자동 실행 0)');
    assert.equal(fake.log().filter(e => ['paste', 'submit'].includes(e.event) && e.at > restartedAt).length, 0, '재시작 뒤 입력 0');
    assert.ok(['uncertain', 'failed', null].includes(await delivery(pending.target)), '진행 중이던 인계는 확인 필요로');
    console.log('G1 gate', JSON.stringify({ owners: 'unique', autoResend: 0, wrongTarget: 0, lost: 0, restartInputs: 0 }));
  } finally {
    await evaluate(`(async () => {
      hermitAgentTurns.clearQueue(${S});
      const ids = ${JSON.stringify(targets)};
      for (const task of tasks.filter(t => ids.includes(t.id) || t.handoffFrom === ${S})) {
        hermitAgentTurns.clearQueue(task.id);
        const tab = sessionTabs.get(task.id);
        if (tab) await closeTab(tab, { confirm: false });
        tasks.splice(tasks.indexOf(task), 1);
      }
      persist();
      return true;
    })()`).catch(() => {});
    await evaluate(`localStorage.setItem('agent-exe-claude', ${JSON.stringify(prior.exe)}); hermitInitialPrompt.set(${JSON.stringify(prior.mode)}); 0`).catch(() => {});
  }
};
