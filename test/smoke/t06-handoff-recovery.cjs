// T06: 실패한 인계를 상단·좌측·세션 현황·알림이 같은 상태로 보이고, 원본 복귀·다시 인계가 같은 경로이며 원본 대기열을 지킨다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, profile }) => {
  const fake = setupFakeAgent(profile, 'fake-t06');
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), mode: hermitInitialPrompt.get() })`);
  await evaluate(`localStorage.setItem('agent-exe-claude', ${JSON.stringify(fake.executable('claude'))}); hermitInitialPrompt.set('submit'); 0`);
  try {
    fake.config({ mode: 'fail-start' }).reset();
    await evaluate(`(async () => {
      const source = tasks.find(t => t.name === 'Claude sample');
      const q = hermitAgentTurns;
      q.clearQueue(source.id); q.setPaused(source.id, false);
      q.setQueue(source.id, ['남을 1', '남을 2']);
      const tab = await executeHandoff(resolveHandoffSource(source), 'claude', '실패할 인계 T06', { migrateQueue: true });
      window.__t06 = { source, targets: [tab.task], tabs: [tab] };
      return true;
    })()`);
    await waitFor(() => evaluate(`hermitDeliveries.get(window.__t06.targets[0].id)?.state === 'failed'`), 'handoff failed', 30000);
    await sleep(800);

    // 1) 같은 상태: 좌측(목록 항목)·세션 현황 칸·상단 헤더·알림.
    const views = await evaluate(`(async () => {
      const target = window.__t06.targets[0];
      const items = terminalItems().filter(item => item.task?.id === target.id);
      activateWorkAreaTab(window.__t06.tabs[0]);
      hermitReviewHeader.render();
      // 새 화면은 전달 상태를 실행 탭에 두고, 탭이 보일 때만 그린다. 열고 잰다.
      if (hermitUi.isNext()) { window.__t06.review = byId('results-panel').dataset.review; toggleSidebar('results-panel', false); setReview('execution'); await new Promise(done => setTimeout(done, 1200)); }
      const header = document.querySelector('.review-task-delivery');
      const board = openAgentsBoard();
      renderAgentsBoard();
      const failedLane = board.host.querySelector('[data-agent-lane="failed"]');
      // 인계받은 작업은 원본의 이름을 이어 쓰므로(F9) 이름이 아니라 작업 식별자로 찾는다.
      const card = [...failedLane.querySelectorAll('.agent-board-card')].find(node => node.dataset.taskId === target.id);
      const notice = recentNotices.find(n => n.key === 'handoff:' + target.id);
      return {
        rows: items.map(item => [item.state, item.text, item.handoff?.state]),
        header: header && [header.textContent, header.dataset.state],
        card: card ? [...card.querySelectorAll('.agent-board-actions button')].map(b => b.textContent) : null,
        notice: notice && [notice.action?.label, ...(notice.actions ?? []).map(a => a.label)],
        menu: hermitHandoff.actions(target).map(entry => entry[0]),
        failedCount: terminalItems().filter(item => item.task?.id === target.id && item.state === 'failed').length
      };
    })()`);
    assert.deepEqual(views.rows, [['failed', '인계 실패 · CLI가 종료됨', 'failed']], '좌측: 셸이 살아 있어도 실패, 같은 문구');
    assert.deepEqual(views.header, ['받음 · 인계 실패 · CLI가 종료됨', 'failed'], '상단: 같은 문구, 전달 성공 표시 없음');
    assert.deepEqual(views.card, ['원본으로 돌아가기', '같은 에이전트로 다시 인계'], '세션 현황: 실패 칸 + 같은 복구 동작');
    assert.deepEqual(views.notice, ['원본 열기', '다시 인계', '상세 보기'], '알림: 같은 복구 경로');
    assert.deepEqual(views.menu, ['원본으로 돌아가기', '같은 에이전트로 다시 인계', '다른 에이전트로 다시 인계…']);
    assert.equal(views.failedCount, 1, '실패 집계 = 실제 실패 터미널 수');
    assert.deepEqual(await evaluate(`[hermitAgentTurns.getQueue(window.__t06.source.id).length, hermitAgentTurns.getQueue(window.__t06.targets[0].id).length]`), [2, 0]);

    // 2) 원본 복귀: 원본 작업 탭으로.
    await evaluate(`hermitHandoff.returnToSource(window.__t06.targets[0]); 0`);
    await waitFor(() => evaluate(`(() => { const tab = sessionTabs.get(window.__t06.source.id); return !!tab && tab.workArea?.current === tab; })()`), 'returned to source', 15000);

    // 3) 같은 에이전트로 다시 인계: 원본 대기열 2건이 새 대상으로 한 번씩만 간다. 실패한 이전 대상은 실패로 남는다.
    fake.config({ mode: 'ok', workMs: 200 }).reset();
    const retried = await evaluate(`(async () => {
      const tab = await hermitHandoff.retry(window.__t06.targets[0]);
      if (!tab) return null;
      window.__t06.targets.push(tab.task); window.__t06.tabs.push(tab);
      return tab.task.id;
    })()`);
    assert.ok(retried, '다시 인계 탭');
    await waitFor(() => evaluate(`hermitDeliveries.get(${JSON.stringify(retried)})?.state === 'done'`), 'retry delivered', 60000);
    await waitFor(() => fake.submits().length >= 3, 'queue follow-ups after retry', 60000);
    await sleep(2500);
    const submits = fake.submits();
    assert.equal(submits.length, 3);
    assert.deepEqual(submits.slice(1), ['남을 1', '남을 2'], '원본 대기열은 각각 한 번');
    const after = await evaluate(`(() => {
      const [old, fresh] = window.__t06.targets;
      const row = id => terminalItems().find(item => item.task?.id === id);
      return { old: row(old.id)?.state, fresh: row(fresh.id)?.handoff?.state, source: hermitAgentTurns.getQueue(window.__t06.source.id).length };
    })()`);
    assert.deepEqual(after, { old: 'failed', fresh: 'done', source: 0 });

    // 4) 좁은 패널: 세션 현황의 빈 칸은 숨기고 한 줄로 요약.
    await command('Emulation.setDeviceMetricsOverride', { width: 600, height: 760, deviceScaleFactor: 1, mobile: false });
    try {
      await sleep(400);
      const narrow = await evaluate(`(() => {
        const board = openAgentsBoard(); renderAgentsBoard();
        const lanes = [...board.host.querySelectorAll('.agent-board-lane')];
        const summary = board.host.querySelector('.agent-board-empty-summary');
        return { hiddenEmpty: lanes.filter(l => l.dataset.empty === 'true').every(l => getComputedStyle(l).display === 'none'),
          shown: lanes.filter(l => getComputedStyle(l).display !== 'none').every(l => l.dataset.empty === 'false'),
          summary: summary && getComputedStyle(summary).display !== 'none' ? summary.textContent : '' };
      })()`);
      await shot('t06-board-narrow');
      assert.ok(narrow.hiddenEmpty && narrow.shown, '빈 칸만 숨김');
      assert.match(narrow.summary, /^빈 칸 · /);
    } finally {
      await command('Emulation.clearDeviceMetricsOverride', {});
    }
  } finally {
    await evaluate(`(async () => {
      const state = window.__t06;
      if (state) {
        if (state.review) setReview(state.review);
        hermitAgentTurns.clearQueue(state.source.id);
        for (const tab of state.tabs) await closeTab(tab, { confirm: false });
        for (const target of state.targets) { hermitAgentTurns.clearQueue(target.id); if (tasks.includes(target)) tasks.splice(tasks.indexOf(target), 1); }
        delete window.__t06;
        persist();
      }
      const board = [...document.querySelectorAll('.agents-board')][0];
      return true;
    })()`).catch(() => {});
    await evaluate(`localStorage.setItem('agent-exe-claude', ${JSON.stringify(prior.exe)}); hermitInitialPrompt.set(${JSON.stringify(prior.mode)}); 0`);
  }
};
