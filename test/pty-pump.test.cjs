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

test('다른 셸에 입력한 동안 출력 대기량을 제한하고, 다시 선택하면 남은 에코를 바로 보낸다', () => {
  const { pump, sent, session } = harness();
  pump.attach('b', { pause() {}, resume() {} });
  pump.noteInput('b');
  const block = 'x'.repeat(128 * 1024);
  pump.data('a', block);
  assert.equal(session.paused, 1);
  pump.data('b', '키');
  assert.equal(sent.at(-1)[1], '키');
  pump.ack('a', 16384);
  assert.equal(session.resumed, 0);
  pump.noteInput('a');
  assert.equal(session.resumed, 1);
  pump.data('a', '값');
  assert.equal(sent.at(-1)[1], '값');
  pump.ack('a', block.length + 1 - 16384);
  assert.equal(pump.state('a').pending, 0);
});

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

test('연속 대량 출력만 16ms로 묶고 입력 에코는 즉시 보낸다', () => {
  let clock = 0;
  const { pump, sent, fire } = harness({ now: () => clock });
  const block = 'x'.repeat(8192);
  pump.setActive('a');
  pump.data('a', block);
  fire(8);
  pump.data('a', block);
  fire(8);
  assert.equal(sent.length, 1);
  fire(16);
  assert.equal(sent.length, 2);
  pump.noteInput('a');
  pump.data('a', 'a');
  assert.deepEqual(sent.at(-1), ['a', 'a']);
  clock = 200;
  pump.data('a', block);
  fire(8);
  assert.equal(sent.length, 4);
  pump.setActive('b');
  pump.data('a', block);
  fire(8);
  assert.equal(sent.length, 5);
});

test('다른 셸의 출력이 묶음 한도를 채워도 입력 응답을 먼저 보내고 밀린 출력은 순서대로 보낸다', () => {
  const { pump, sent, session, fire } = harness({ maxBatch: 8, now: () => 1 });
  pump.attach('b', session);
  pump.noteInput('a');
  pump.data('b', '01234567');
  pump.data('a', '한');
  assert.deepEqual(sent, [['a', '한']]);
  fire(4);
  assert.deepEqual(sent[1], ['b', '01234567']);
  pump.noteInput('a');
  pump.data('b', 'abcdefgh');
  fire(40);
  assert.deepEqual(sent[2], ['b', 'abcdefgh'], '에코가 없어도 기다림은 끝난다');
  pump.noteInput('a');
  pump.data('b', '가'.repeat(16));
  assert.equal(sent.at(-1)[1].length, 16, '계속 쏟아지면 대기 상한에서 전송한다');
});

test('그리지 못한 양이 high를 넘으면 멈추고, low 아래로 내려오면 다시 흐른다', () => {
  const { pump, session } = harness({ maxBatch: 1, high: 10, low: 4 });
  pump.data('a', '123456');
  assert.equal(session.paused, 0);
  pump.data('a', '123456');
  assert.equal(session.paused, 1, '12 > 10');
  pump.ack('a', 3);
  pump.noteInput('a');
  assert.equal(session.resumed, 0, '전경 한도에 걸린 출력은 입력으로 풀리지 않는다');
  pump.data('a', '123');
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

test('막힘 방지로 잊은 뒤 늦게 온 ack는 잊은 양부터 갚고, 새 미처리량을 깎지 않는다', () => {
  const { pump, session, fire } = harness({ maxBatch: 1, high: 10, low: 4, stallMs: 2000 });
  pump.data('a', 'x'.repeat(12));          // 미처리 12 > high → 멈춤
  fire(2000);                              // ack 없음 → 12를 잊고 다시 흐름
  pump.data('a', 'y'.repeat(8));           // 새 미처리 8
  pump.ack('a', 12);                       // 옛 12의 늦은 ack
  assert.equal(pump.state('a').pending, 8, '새로 보낸 양은 그대로 남는다');
  assert.equal(pump.state('a').forgiven, 0);
  pump.data('a', 'z'.repeat(9));           // 실제 미처리 17 > high
  assert.equal(pump.state('a').paused, true, '흐름 제어가 다시 멈춘다');
  assert.equal(session.paused, 2);
  // 늦은 ack가 잊은 양보다 크면 남는 몫만 새 미처리량에서 뺀다.
  pump.reset();
  pump.data('a', 'q'.repeat(12));
  fire(2000);
  pump.data('a', 'r'.repeat(5));
  pump.ack('a', 15);
  assert.equal(pump.state('a').pending, 2);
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

test('유휴 상태에서 온 작은 출력(leadingBytes)은 기다리지 않고 즉시 보내고, 연속 출력은 묶는다', () => {
  let clock = 1000;
  const { pump, sent, fire } = harness({ delay: 8, maxBatch: 100, leadingBytes: 256, quietMs: 16, now: () => clock });
  pump.data('a', 's');
  assert.deepEqual(sent, [['a', 's']], '첫 키 에코는 타이머 없이 즉시 전송');
  clock += 4;
  pump.data('a', '2');
  pump.data('a', '3');
  assert.equal(sent.length, 1, '16ms 안의 연속 출력은 배치 대기');
  fire(8);
  assert.deepEqual(sent.at(-1), ['a', '23']);
  clock += 20;
  pump.data('a', 'x');
  assert.deepEqual(sent.at(-1), ['a', 'x'], '다시 16ms 이상 조용하면 즉시 전송');
});

