// PTY 출력 펌프: 묶어 보내기, 흐름 제어(멈춤·다시 흐름), 막힘 방지, 종료 때 남은 출력.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPtyPump } = require('../main/pty-pump.cjs');

function harness(options = {}) {
  const sent = [];
  const timers = new Map();
  let serial = 0;
  const session = { paused: 0, resumed: 0, pause() { this.paused++; }, resume() { this.resumed++; } };
  const pump = createPtyPump({
    send: (id, text) => sent.push([id, text]),
    setTimer: (fn, ms) => { const id = ++serial; timers.set(id, { fn, ms }); return id; },
    clearTimer: id => timers.delete(id),
    ...options
  });
  const fire = ms => { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } };
  pump.attach('a', session);
  return { pump, sent, timers, session, fire };
}

test('짧게 모아 한 번에 보낸다. 많이 모이면 바로 보낸다', () => {
  const { pump, sent, fire } = harness({ delay: 8, maxBatch: 10 });
  pump.data('a', 'ab');
  pump.data('a', 'cd');
  assert.deepEqual(sent, []);
  fire(8);
  assert.deepEqual(sent, [['a', 'abcd']]);
  pump.data('a', '0123456789');
  assert.deepEqual(sent.at(-1), ['a', '0123456789'], '한도를 넘으면 타이머를 기다리지 않는다');
  pump.data('x', 'unknown');
  assert.equal(sent.length, 2, '모르는 터미널은 무시');
});

test('그리지 못한 양이 high를 넘으면 멈추고, low 아래로 내려오면 다시 흐른다', () => {
  const { pump, session } = harness({ maxBatch: 1, high: 10, low: 4 });
  pump.data('a', '123456');
  assert.equal(session.paused, 0);
  pump.data('a', '123456');
  assert.equal(session.paused, 1, '12 > 10');
  pump.data('a', 'xx');
  assert.equal(session.paused, 1, '이미 멈췄으면 다시 멈추지 않는다');
  pump.ack('a', 6);
  assert.equal(session.resumed, 0, '아직 8 ≥ 4');
  pump.ack('a', 6);
  assert.equal(session.resumed, 1);
  assert.equal(pump.state('a').pending, 2);
});

test('멈춘 뒤 ack가 오지 않으면 stallMs 뒤에 다시 흐른다', () => {
  const { pump, session, fire } = harness({ maxBatch: 1, high: 3, stallMs: 2000 });
  pump.data('a', 'abcd');
  assert.equal(session.paused, 1);
  fire(2000);
  assert.equal(session.resumed, 1);
  assert.equal(pump.state('a').pending, 0, '잃은 ack는 잊는다');
});

test('끝날 때 남은 출력을 먼저 보내고 잊는다. reset은 모두 다시 흐르게 한다', () => {
  const { pump, sent, session } = harness({ delay: 8 });
  pump.data('a', 'tail');
  pump.detach('a');
  assert.deepEqual(sent, [['a', 'tail']]);
  assert.equal(pump.state('a'), undefined);

  const other = harness({ maxBatch: 1, high: 1 });
  other.pump.data('a', 'abc');
  assert.equal(other.session.paused, 1);
  other.pump.reset();
  assert.equal(other.session.resumed, 1);
  assert.equal(session.paused, 0);
});
