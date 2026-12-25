// 창 최소 크기. 좁은 창에서 옆 패널을 접는 규칙(fitNextPanels)은 test/side-model.test.cjs가 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

test('창 최소 크기: Windows 화면 분할(반·3분의 1·4분의 1)에 맞게 360×320 이하', () => {
  const main = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');
  const [, width, height] = /minWidth: (\d+), minHeight: (\d+)/.exec(main);
  assert.ok(Number(width) <= 360 && Number(height) <= 320, width + '×' + height);
});
