// 관제(E-1): 답할 것의 순서, 줄 나누기, 오늘의 숫자.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/control-model.mjs');
const now = new Date(2026, 11, 25, 15, 0, 0).getTime();
const min = value => now - value * 60000;
const turn = (id, from, to, status = 'done') => ({ turnId: id, startedAt: from, endedAt: to, status });

test('답할 것: 오래 기다린 것부터, 실패는 맨 뒤에 최근 것부터', async () => {
  const { orderNeeds } = await import('../renderer/core/run-attention.mjs');
  const entries = [
    { key: 'flow', kind: 'blocked', at: min(5) }, { key: 'fail-old', kind: 'failed', at: min(90) }, { key: 'ask', kind: 'waiting', at: min(20) },
    { key: 'fail-new', kind: 'failed', at: min(1) }, { key: 'unknown', kind: 'waiting', at: 0 }, { key: 'ok', kind: 'waiting', at: min(2) }
  ];
  const before = entries.map(entry => entry.key);
  assert.deepEqual(orderNeeds(entries).map(entry => entry.key), ['ask', 'flow', 'ok', 'unknown', 'fail-new', 'fail-old'], '기다린 때를 모르면 아는 것 뒤에 둔다');
  assert.deepEqual(entries.map(entry => entry.key), before, '받은 목록은 바꾸지 않는다');
});

test('보기는 흐름과 실행 기록 둘이고, 저장된 상태별은 흐름으로 읽는다', async () => {
  const { controlViews, normalizeControlView } = await load();
  assert.deepEqual(controlViews.map(view => view.id), ['flow', 'runs']);
  for (const saved of ['status', null, 'x']) assert.equal(normalizeControlView(saved), 'flow');
  assert.equal(normalizeControlView('runs'), 'runs');
});

test('줄 나누기: 작업은 한 자리에만 있고, 쉬는 작업은 따로 접는다', async () => {
  const { splitFlow } = await load();
  const item = (id, state, extra = {}) => ({ id, agent: 'claude', state, ...extra });
  const runs = { recent: { turns: [turn('t', min(20), min(10))] }, old: { turns: [turn('t', min(200), min(190))] } };
  const items = [item('work', 'working'), item('recent', 'idle'), item('old', 'idle'), item('unseen', 'idle', { unseen: true }), item('failed', 'failed'), item('step', 'working'), item('wait', 'waiting')];
  const { rows, quiet } = splitFlow(items, { runOf: entry => runs[entry.id] ?? null, inRun: new Set(['step']), asked: new Set(['failed', 'wait']), now });
  assert.deepEqual(rows.map(entry => entry.id), ['work', 'recent', 'unseen', 'wait']);
  assert.deepEqual(quiet.map(entry => entry.id), ['old']);
  // 뒤에서 도는 일이 남았으면(모르는 것도) 쉬는 작업이 아니다.
  const behind = [item('two', 'idle', { backgroundTasks: 2 }), item('lost', 'idle', { backgroundTasks: null }), item('none', 'idle', { backgroundTasks: 0 })];
  assert.deepEqual(splitFlow(behind, { runOf: () => null, now }).quiet.map(entry => entry.id), ['none']);
  // 답할 것에 없는 실패는 어디에서도 사라지지 않는다.
  assert.deepEqual(splitFlow([item('failed', 'failed')], { runOf: () => null, now }).rows.map(entry => entry.id), ['failed']);
});

test('오늘: 자정 뒤에 끝난 요청과 기다리게 한 시간만 센다', async () => {
  const { todayStats } = await load();
  const midnight = new Date(2026, 11, 25).getTime();
  const last = turn('a:t3', min(30), min(20));
  const stats = todayStats({ now, runs: [
    { id: 'a', status: 'waiting', turnCount: 4, turns: [turn('a:t1', midnight - 9e5, midnight - 6e5), turn('a:t2', min(60), min(50), 'failed'), last], turn: last,
      waits: [{ from: midnight - 6e5, to: midnight + 6e5 }, { from: midnight - 9e5, to: midnight - 8e5 }, { from: min(6), to: null }] },
    { id: 'b', status: 'ended', turnCount: 1, turns: [turn('b:t1', midnight - 6e5, midnight + 6e5)], waits: [] }
  ], checks: [{ at: min(5), kind: 'passed' }, { at: min(4), kind: 'failed' }, { at: min(3), kind: 'unknown' }, { at: midnight - 1, kind: 'passed' }] });
  assert.deepEqual(stats.done, { count: 2, more: false }, '같은 턴을 두 번 세지 않고, 실패한 턴은 끝난 요청이 아니다');
  assert.deepEqual(stats.waits, { count: 2, more: false, ms: 16 * 60000 });
  assert.deepEqual(stats.checks, { passed: 1, failed: 1 });
});

test('오늘: 남은 기록이 잘렸으면 그 이상이라고 알리고, 읽지 못한 것은 0이 아니라 모름이다', async () => {
  const { todayStats } = await load();
  const turns = Array.from({ length: 10 }, (_, i) => turn('t' + (i + 6), min(100 - i), min(99.5 - i)));
  const waits = Array.from({ length: 60 }, (_, i) => ({ from: min(200 - i), to: min(199.5 - i) }));
  const cut = todayStats({ now, runs: [{ id: 'a', status: 'done', turnCount: 15, turns, turn: turns.at(-1), waits }], checks: [] });
  assert.deepEqual(cut.done, { count: 10, more: true });
  assert.equal(cut.waits.more, true);
  assert.deepEqual(todayStats({ now, runs: null, checks: null }), { done: null, waits: null, checks: null });
});
