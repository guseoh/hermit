// F-20: 화면을 나누면 터미널 80칸을 지키도록 옆 패널을 접는다(오른쪽 먼저, 사용자가 펼친 쪽은 남긴다).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..');
const load = () => import(pathToFileURL(path.join(root, 'renderer/core/panel-fit.mjs')).href);

test('fitPanels: 넓으면 그대로, 좁아질수록 오른쪽 → 왼쪽 순서로 접는다', async () => {
  const { fitPanels, minTerminalWidth } = await load();
  const base = { minTerminal: minTerminalWidth(8.4), left: 268, right: 360, rail: 36, wantLeft: true, wantRight: true };
  assert.deepEqual(fitPanels({ ...base, width: 1536 }), { left: true, right: true });
  assert.deepEqual(fitPanels({ ...base, width: 1024 }), { left: true, right: false });
  assert.deepEqual(fitPanels({ ...base, width: 768 }), { left: false, right: false });
  assert.deepEqual(fitPanels({ ...base, width: 360 }), { left: false, right: false });
  // 접어 둔 패널은 넓어져도 펼치지 않는다.
  assert.deepEqual(fitPanels({ ...base, width: 1920, wantLeft: false, wantRight: false }), { left: false, right: false });
});

test('fitPanels: 좁은 창에서 직접 펼친 패널은 남기고 다른 쪽을 접는다', async () => {
  const { fitPanels, minTerminalWidth } = await load();
  const base = { minTerminal: minTerminalWidth(8.4), left: 268, right: 360, rail: 36, wantLeft: true, wantRight: true };
  assert.deepEqual(fitPanels({ ...base, width: 1200, forced: 'right' }), { left: false, right: true });
  assert.deepEqual(fitPanels({ ...base, width: 768, forced: 'left' }), { left: true, right: false });
});

test('minTerminalWidth: 글자 폭을 모르면 기본값을 쓴다', async () => {
  const { minTerminalWidth } = await load();
  assert.equal(minTerminalWidth(7), 588);
  assert.equal(minTerminalWidth(0), minTerminalWidth());
  assert.equal(minTerminalWidth(NaN), minTerminalWidth());
});

test('창 최소 크기: Windows 화면 분할(반·3분의 1·4분의 1)에 맞게 360×320 이하', () => {
  const main = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
  const [, width, height] = /minWidth: (\d+), minHeight: (\d+)/.exec(main);
  assert.ok(Number(width) <= 360 && Number(height) <= 320, width + '×' + height);
});
