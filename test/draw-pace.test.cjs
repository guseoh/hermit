// 글자를 치는 동안 답을 언제 그리는가(renderer/core/draw-pace.mjs). 실제 지연은 test/perf-chat.cjs로 잰다.
const test = require('node:test');
const assert = require('node:assert/strict');

async function setup() {
  const { createDrawPace, DRAW_HOLD, TYPING_SPAN } = await import('../renderer/core/draw-pace.mjs');
  let clock = 1000, serial = 0;
  const frames = new Map(), timers = new Map(), drawn = [];
  const pace = createDrawPace(() => drawn.push(clock), {
    now: () => clock,
    frame: fn => { frames.set(++serial, fn); return serial; }, cancelFrame: id => frames.delete(id),
    later: (fn, ms) => { timers.set(++serial, { fn, at: clock + ms }); return serial; }, cancelLater: id => timers.delete(id)
  });
  const paint = () => { const due = [...frames.values()]; frames.clear(); due.forEach(fn => fn()); };
  const wait = ms => { clock += ms; for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.fn(); } };
  return { pace, frames, timers, drawn, paint, wait, DRAW_HOLD, TYPING_SPAN };
}

test('치지 않을 때는 온 답을 다음 프레임에 한 번 그린다', async () => {
  const { pace, frames, timers, drawn, paint } = await setup();
  pace.want(); pace.want();
  assert.deepEqual([frames.size, timers.size], [1, 0]);
  paint();
  assert.equal(drawn.length, 1);
  paint();
  assert.equal(drawn.length, 1, '새로 온 것이 없으면 그리지 않는다');
});

test('치는 동안에는 답이 프레임을 따로 부르지 않고 글자를 그린 다음 프레임에 그린다', async () => {
  const { pace, frames, drawn, paint, wait } = await setup();
  pace.typed();
  assert.equal(frames.size, 0, '그릴 답이 없으면 글자만으로 프레임을 부르지 않는다');
  wait(30); pace.want();
  assert.equal(frames.size, 0);
  wait(20); pace.typed();
  paint();
  assert.equal(drawn.length, 0, '글자의 프레임에는 답을 얹지 않는다');
  paint();
  assert.equal(drawn.length, 1);
});

test('글자가 멈추면 정한 시간 안에 그린다. 답이 계속 와도 미루지 않는다', async () => {
  const { pace, drawn, paint, wait, DRAW_HOLD } = await setup();
  pace.typed(); pace.want();
  for (let left = DRAW_HOLD; left > 0; left -= 20) { assert.equal(drawn.length, 0); wait(20); pace.want(); paint(); }
  assert.equal(drawn.length, 1);
});

test('쉬지 않고 쳐도 답은 글자마다 한 번씩 그린다', async () => {
  const { pace, drawn, paint, wait } = await setup();
  for (let i = 0; i < 10; i++) { pace.want(); pace.typed(); paint(); paint(); wait(40); }
  assert.equal(drawn.length, 10);
});

test('한동안 치지 않았으면 다시 바로 그린다', async () => {
  const { pace, frames, wait, TYPING_SPAN } = await setup();
  pace.typed(); wait(TYPING_SPAN); pace.want();
  assert.equal(frames.size, 1);
});

test('멈추면 예약한 프레임과 타이머가 남지 않고, 그 뒤 글자도 프레임을 부르지 않는다', async () => {
  const { pace, frames, timers, drawn, paint, wait, DRAW_HOLD } = await setup();
  pace.typed(); pace.want(); pace.stop();
  assert.equal(timers.size, 0);
  pace.typed(); wait(DRAW_HOLD); paint();
  assert.deepEqual([frames.size, drawn.length], [0, 0]);
  pace.want(); pace.typed(); pace.stop();
  assert.equal(frames.size, 0);
});
