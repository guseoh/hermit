const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { recoverBounds, watchWindowPosition } = require('../main/window-position.cjs');

const primary = { workArea: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 };
const left = { workArea: { x: -1920, y: -90, width: 1920, height: 1080 }, scaleFactor: 1 };
const bounds = { x: -1700, y: -30, width: 1320, height: 820 };

test('배율이 다른 왼쪽 모니터와 경계에 걸친 창은 위치를 유지한다', () => {
  assert.equal(recoverBounds(bounds, [primary, left], primary), null);
  assert.equal(recoverBounds({ ...bounds, x: -80, y: 50 }, [primary], primary), null);
  assert.equal(recoverBounds(bounds, [], primary), null);
});

test('화면이 사라지거나 제목 표시줄이 위로 벗어나면 남은 작업 영역으로 옮긴다', () => {
  assert.deepEqual(recoverBounds(bounds, [primary], primary), primary.workArea);
  const small = { x: 40, y: -100, width: 900, height: 600 };
  assert.deepEqual(recoverBounds(small, [primary], primary), { ...small, y: 0 });
  assert.deepEqual(recoverBounds({ ...small, x: 1260, y: 100 }, [primary], primary), { ...small, x: 380, y: 100 });
});

test('숨김·최소화·최대화·전체 화면을 방해하지 않고 복귀할 때만 고치며 구독을 해제한다', () => {
  const screen = new EventEmitter(), win = new EventEmitter();
  screen.getAllDisplays = () => [primary];
  screen.getPrimaryDisplay = () => primary;
  let current = bounds, mode = 'hidden', moved = 0;
  win.isDestroyed = () => false;
  win.isVisible = () => mode !== 'hidden';
  win.isMinimized = () => mode === 'min';
  win.isMaximized = () => mode === 'max';
  win.isFullScreen = () => mode === 'full';
  win.getBounds = () => current;
  win.setBounds = next => { moved++; current = next; };
  win.setPosition = (x, y) => { moved++; current = { ...current, x, y }; };
  watchWindowPosition(win, screen);
  for (mode of ['hidden', 'min', 'max', 'full']) screen.emit('display-removed', {}, left);
  assert.equal(moved, 0);
  mode = 'window';
  win.emit('show');
  win.emit('restore');
  assert.equal(moved, 1);
  current = bounds;
  screen.emit('display-metrics-changed', {}, primary, ['scaleFactor']);
  assert.equal(moved, 2);
  current = { x: 1792, y: 100, width: 962, height: 641 };
  screen.emit('display-removed', {}, left);
  assert.deepEqual(current, { x: 318, y: 79, width: 962, height: 641 });
  win.emit('closed');
  assert.equal(screen.listenerCount('display-removed'), 0);
  assert.equal(screen.listenerCount('display-metrics-changed'), 0);
});
