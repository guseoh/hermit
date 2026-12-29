const test = require('node:test');
const assert = require('node:assert/strict');
const { createCloseGrace } = require('../main/close-grace.cjs');

function world(alive = () => true) {
  const closed = [], timers = [];
  const grace = createCloseGrace({ close: id => closed.push(id), alive, set: (run, ms) => { const timer = { run, ms, on: true }; timers.push(timer); return timer; }, clear: timer => { timer.on = false; } });
  return { grace, closed, timers, tick: () => { for (const timer of timers) if (timer.on) { timer.on = false; timer.run(); } } };
}

test('닫은 셸은 10초 뒤 한 번 끝나고, 그 전에 되돌리면 끝나지 않는다', async () => {
  const { grace, closed, timers, tick } = world();
  const a = grace.later('a'), b = grace.later('b');
  assert.equal(timers[0].ms, 10000);
  assert.equal(grace.later('a'), a, '다시 닫아도 시계를 새로 재지 않는다');
  assert.equal(grace.has('a'), true);
  assert.equal(grace.keep('b'), true);
  assert.equal(await b, false);
  tick();
  assert.equal(await a, true);
  assert.deepEqual(closed, ['a']);
  assert.equal(grace.keep('a'), false, '끝낸 뒤에는 되돌리지 못한다');
});

test('앱을 끄거나 폴더를 지울 때는 기다리지 않고 모두 끝낸다', async () => {
  const { grace, closed, timers, tick } = world();
  const done = [grace.later('a'), grace.later('b')];
  assert.equal(grace.flush(), 2);
  assert.deepEqual(await Promise.all(done), [true, true]);
  tick();
  assert.deepEqual(closed, ['a', 'b'], '시계가 뒤늦게 다시 끝내지 않는다');
  await grace.flushAndSettle();
  assert.equal(timers.length, 2, '끝낼 것이 없으면 기다리지 않는다');
  assert.equal(await world(() => false).grace.later('gone'), true, '이미 끝난 셸');
});
