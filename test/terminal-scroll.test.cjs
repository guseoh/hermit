// T11: 휠 정책(일반·대체 화면 분리), Shift+휠 줄 수, 이전 기록 경계(renderer/core/terminal-scroll.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'terminal-scroll.mjs')).href);

test('일반 버퍼는 스크롤백, 마우스 추적 앱에는 휠을 넘기되 Shift+휠은 스크롤백', async () => {
  const { wheelAction } = await load();
  assert.equal(wheelAction({}), 'scrollback');
  assert.equal(wheelAction({ mouseTracking: 'vt200' }), 'app');
  assert.equal(wheelAction({ mouseTracking: 'any', shift: true }), 'scrollback');
  assert.equal(wheelAction({ altScrollArrows: true }), 'scrollback', '화살표 변환은 대체 화면에만');
});

test('대체 화면은 마우스 추적이면 앱, 아니면 설정에 따라 화살표 또는 막음. Ctrl은 언제나 확대', async () => {
  const { wheelAction } = await load();
  assert.equal(wheelAction({ buffer: 'alternate' }), 'block');
  assert.equal(wheelAction({ buffer: 'alternate', altScrollArrows: true }), 'arrows');
  assert.equal(wheelAction({ buffer: 'alternate', mouseTracking: 'drag' }), 'app');
  assert.equal(wheelAction({ buffer: 'alternate', mouseTracking: 'drag', shift: true }), 'app', '대체 화면에는 스크롤백이 없다');
  for (const buffer of ['normal', 'alternate']) assert.equal(wheelAction({ ctrl: true, buffer, mouseTracking: 'any' }), 'zoom');
});

test('Shift+휠(가로 deltaX)도 세로 줄 수로, 픽셀·줄·쪽 단위', async () => {
  const { wheelLines } = await load();
  assert.equal(wheelLines({ deltaY: 0, deltaX: -100, shiftKey: true, deltaMode: 0 }, 20), -5);
  assert.equal(wheelLines({ deltaY: 51, deltaMode: 0 }, 17), 3);
  assert.equal(wheelLines({ deltaY: 3, deltaMode: 1 }, 17), 3);
  assert.equal(wheelLines({ deltaY: 4, deltaMode: 0 }, 17), 1, '작은 움직임도 한 줄');
  assert.equal(wheelLines({ deltaY: 0, deltaX: 30, deltaMode: 0 }, 17), 0, 'Shift 없는 가로 스크롤은 무시');
});

test('이전 기록 경계: 표식(구분선) 다음 줄부터, 잘려 나갔으면 처음부터', async () => {
  const { historyStartRow } = await load();
  assert.equal(historyStartRow({ line: 120, isDisposed: false }, 40), 121);
  assert.equal(historyStartRow({ line: 10, isDisposed: false }, 40), 40);
  assert.equal(historyStartRow({ line: -1, isDisposed: true }, 40), 40);
  assert.equal(historyStartRow(null, 0), 0);
});

test('Ricing v2: 대체 화면 altScrollMode=copy-overlay 휠 진입 규칙 및 레일·하단 탈출 계산', async () => {
  const { wheelAction, railMetrics, nextBottomWheelExit } = await load();
  assert.equal(wheelAction({ buffer: 'alternate', shift: true, altScrollMode: 'copy-overlay' }), 'copy-overlay');
  assert.equal(wheelAction({ buffer: 'alternate', shift: true, mouseTracking: 'any', altScrollMode: 'copy-overlay' }), 'copy-overlay');
  assert.equal(wheelAction({ buffer: 'alternate', altScrollMode: 'copy-overlay', deltaY: -120 }), 'copy-overlay');
  assert.equal(wheelAction({ buffer: 'alternate', altScrollMode: 'copy-overlay', altScrollArrows: true, deltaY: 120 }), 'arrows');
  assert.equal(wheelAction({ buffer: 'alternate', mouseTracking: 'vt200', altScrollMode: 'copy-overlay', deltaY: -120 }), 'app');
  assert.equal(wheelAction({ buffer: 'alternate', altScrollMode: 'arrows', deltaY: -120 }), 'arrows');
  assert.equal(wheelAction({ buffer: 'alternate', altScrollMode: 'app', deltaY: -120 }), 'block');
  assert.equal(wheelAction({ buffer: 'alternate', mouseTracking: 'any', altScrollMode: 'app', deltaY: -120 }), 'app');

  const mid = railMetrics({ scrollTop: 500, scrollHeight: 1500, viewportHeight: 500, trackHeight: 200 });
  assert.equal(mid.scrollable, true);
  assert.equal(mid.percent, 50);
  assert.ok(mid.thumbHeight >= 24 && mid.thumbTop > 0);
  const flat = railMetrics({ scrollTop: 0, scrollHeight: 300, viewportHeight: 500, trackHeight: 200 });
  assert.equal(flat.scrollable, false);
  assert.equal(flat.percent, 100);

  assert.deepEqual(nextBottomWheelExit(0, { atBottom: true, deltaY: 100 }), { count: 1, exit: false });
  assert.deepEqual(nextBottomWheelExit(1, { atBottom: true, deltaY: 100 }), { count: 2, exit: true });
  assert.deepEqual(nextBottomWheelExit(1, { atBottom: false, deltaY: 100 }), { count: 0, exit: false });
  assert.deepEqual(nextBottomWheelExit(1, { atBottom: true, deltaY: -100 }), { count: 0, exit: false });
});
