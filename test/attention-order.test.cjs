const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/run-attention.mjs');

test("'다음 요청'은 목록의 순서로 터미널·대화·단계를 한 번씩 지나고 거꾸로도 간다", async () => {
  const { orderNeeds, attentionOrder, stepAttention } = await load();
  const item = (id, state) => ({ id, state });
  const needs = orderNeeds([{ key: 'f', kind: 'failed', at: 9, item: item('t2', 'failed') }, { key: 'c', kind: 'waiting', at: 5, item: item('chat:1', 'waiting') }, { key: 'flow', kind: 'waiting', at: 3, item: null }]);
  const order = attentionOrder(needs, [item('t2', 'failed'), item('t3', 'done'), item('t4', 'idle'), item('t5', 'done')], [{ item: { id: 't5' } }]);
  assert.deepEqual(order.map(entry => entry.key), ['flow', 'c', 'f', 'done:t3'], '오래 기다린 것 → 실패 → 안 본 완료, 미룬 것은 뺀다');
  const tour = direction => {
    let at = 'elsewhere', walk = null;
    return [1, 2, 3, 4, 5].map(() => { const next = stepAttention(order, at, walk, direction); walk = next.walk; at = walk.at; return next.entry.key; });
  };
  assert.deepEqual(tour(1), ['flow', 'c', 'f', 'done:t3', 'flow']);
  assert.deepEqual(tour(-1), ['done:t3', 'f', 'c', 'flow', 'done:t3']);
  assert.equal(stepAttention(order, 'chat:1').entry.key, 'f', '보고 있는 대화의 다음부터');
  assert.equal(stepAttention([], 'x'), null);
});

test('본 실패가 목록에서 빠져도 그 다음 것으로 이어 간다', async () => {
  const { stepAttention } = await load();
  const entry = (key, id) => ({ key, item: { id } }), all = [entry('w', 'a'), entry('f1', 'b'), entry('f2', 'c')];
  let step = stepAttention(all, 'a');
  assert.equal(step.entry.key, 'f1');
  step = stepAttention([all[0], all[2]], 'b', step.walk);
  assert.equal(step.entry.key, 'f2');
  step = stepAttention([all[0]], 'c', step.walk);
  assert.equal(step.entry.key, 'w');
  assert.equal(stepAttention([all[0]], 'a', step.walk).entry.key, 'w', '하나뿐이면 그 자리');
});
