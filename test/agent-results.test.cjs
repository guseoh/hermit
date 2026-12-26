// E-3: 에이전트 성과 기록. 모르는 값은 0이 아니라 null이고, 누가 한 일인지 갈리지 않는 검사는 세지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/agent-results.mjs');
const now = new Date(2026, 11, 26, 14, 0).getTime(), day = 864e5, min = n => now - n * 60000;
let n = 0;
const turn = (from, to, status = 'done', source = 'hook') => ({ turnId: 't' + ++n, startedAt: from, endedAt: to, status, source });
const run = (agent, turns, more = {}) => ({ id: 'r' + ++n, agent, startedAt: turns[0]?.startedAt ?? min(100), endedAt: null, lastEventAt: turns.at(-1)?.endedAt ?? min(100), turnCount: turns.length, turns, turn: turns.at(-1) ?? null, waits: [], ...more });

test('에이전트마다 최근 7일의 요청, 실패, 기다림을 센다', async () => {
  const { agentResults } = await load();
  const { rows } = agentResults({ now, checks: [], runs: [
    run('codex', [turn(min(9), min(8), 'done', 'osc')]),
    run('claude', [turn(min(50), min(40)), turn(min(30), min(20), 'failed')], { waits: [{ from: min(45), to: min(42) }] }),
    run('claude', [turn(now - 9 * day, now - 8 * day)], { endedAt: now - 8 * day })
  ] });
  assert.deepEqual(rows.map(row => [row.agent, row.runs, row.done, row.failed, row.waits]), [
    ['claude', 1, { count: 1, more: false }, { count: 1, more: false }, { count: 1, more: false, ms: 180000 }],
    ['codex', 1, { count: 1, more: false }, { count: 0, more: false }, { count: 0, more: false, ms: 0 }]
  ], '7일보다 오래된 실행은 빼고, 순서는 성과가 아니라 늘 같다');
});

test('기록에 없는 것은 0이 아니라 모름이다', async () => {
  const { agentResults } = await load();
  const quiet = agentResults({ now, checks: [], runs: [run('agy', [])] }).rows[0];
  assert.deepEqual([quiet.runs, quiet.tracked, quiet.done, quiet.failed, quiet.waits], [1, 0, null, null, null], '요청을 알리지 않은 실행뿐이면 끝난 요청을 모른다');
  const ends = agentResults({ now, checks: null, runs: [run('codex', [turn(min(5), min(5), 'done', 'implicit')])] }).rows[0];
  assert.deepEqual([ends.done.count, ends.failed, ends.waits, ends.checks], [1, null, null, null], '끝만 알리는 실행에서는 실패와 기다림을 모른다');
  const mixed = agentResults({ now, checks: [], runs: [run('codex', [turn(min(5), min(5), 'done', 'implicit')]), run('codex', [turn(min(9), min(8), 'done', 'osc')])] }).rows[0];
  assert.deepEqual([mixed.failed, mixed.waits.more], [{ count: 0, more: true }, true], '일부만 알면 그 이상이다');
  assert.equal(agentResults({ now, runs: null, checks: [] }), null, '실행 기록을 읽지 못했으면 표가 없다');
});

test('검사는 그때 그 작업에서 일한 에이전트의 것으로 세고, 둘이면 세지 않는다', async () => {
  const { agentResults } = await load();
  const a = run('claude', [turn(min(90), min(80))], { taskId: 'one', endedAt: min(60) }), b = run('codex', [turn(min(50), min(40))], { taskId: 'one' });
  const c = run('claude', [turn(min(90), min(80))], { taskId: 'two' }), d = run('codex', [turn(min(70), min(60))], { taskId: 'two' });
  const { rows, unowned } = agentResults({ now, runs: [a, b, c, d], checks: [
    { at: min(70), kind: 'passed', taskId: 'one' }, { at: min(30), kind: 'failed', taskId: 'one' }, { at: min(20), kind: 'unknown', taskId: 'one' },
    { at: min(30), kind: 'passed', taskId: 'two' }, { at: min(30), kind: 'passed', taskId: 'gone' }, { at: now - 9 * day, kind: 'passed', taskId: 'one' }
  ] });
  assert.deepEqual(rows.map(row => [row.agent, row.checks]), [['claude', { passed: 1, failed: 0 }], ['codex', { passed: 0, failed: 1 }]]);
  assert.equal(unowned, 2);
});

test('여러 단계로 시킨 일은 역할별로 나누고, 앞 단계를 여럿이 했으면 검사의 주인을 정하지 않는다', async () => {
  const { agentResults, flowWork } = await load();
  const step = (id, provider, taskId, extra = {}) => ({ id, title: id, kind: 'agent', provider, taskId, status: 'completed', startedAt: min(90), endedAt: min(80), ...extra });
  const verify = { id: 'verify', title: '검증', kind: 'verify', status: 'completed', endedAt: min(10) };
  const solo = flowWork([{ id: 'p', steps: [step('implement', 'claude', 'one'), verify] }]);
  assert.deepEqual([solo.kinds.get('one'), solo.owner('p', 'verify')], ['구현', { agent: 'claude', kind: '구현' }]);
  const pair = flowWork([{ id: 'q', steps: [step('implement', 'claude', 'one'), step('review', 'codex', 'two'), verify] }]);
  assert.deepEqual([pair.kinds.get('two'), pair.owner('q', 'verify')], ['리뷰', null]);
  const dag = flowWork([{ id: 'd', nodes: [{ id: 'n1', title: '화면', role: 'design', provider: 'agy', taskId: 'three', status: 'done', dependsOn: [] }] }]);
  assert.deepEqual([dag.kinds.get('three'), dag.owner('d', 'n1')], ['설계', { agent: 'agy', kind: '설계' }]);

  const { rows, unowned } = agentResults({ now, kinds: solo.kinds, checks: [{ at: min(10), kind: 'passed', owner: solo.owner('p', 'verify') }, { at: min(10), kind: 'failed', owner: null }],
    runs: [run('claude', [turn(min(90), min(80))], { taskId: 'one' }), run('claude', [turn(min(20), min(10))])] });
  assert.deepEqual(rows.map(row => [row.agent, row.kind, row.done.count, row.checks.passed]), [['claude', '', 1, 0], ['claude', '구현', 1, 1]]);
  assert.equal(unowned, 1);
});
