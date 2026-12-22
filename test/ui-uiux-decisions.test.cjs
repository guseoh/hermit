// 2026-12-21 UI/UX 결정 3건: 오른쪽 탭 6개·배지(D2), 사이드바 대기·실패 줄 옅은 배경(V4), 글꼴 정본(V2).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('D2: 오른쪽 탭은 6개이고 활동은 실행 탭에 속한다', async () => {
  const { dockTabs, dockTabFor } = await import('../renderer/views/dock-rail.mjs');
  assert.deepEqual(dockTabs.map(t => t.id), ['execution', 'results', 'changes', 'files', 'search', 'github']);
  assert.equal(dockTabFor('activity'), 'execution');
  assert.equal(dockTabFor('changes'), 'changes');
  assert.doesNotMatch(read('index.html'), /id="review-activity"/);
  assert.match(require('./workspace-source.cjs').source(), /const tabMode = mode === 'activity' \? 'execution' : mode;/);
  assert.match(read('renderer/views/review-execution.mjs'), /action\('‹ 실행', \(\) => setReview\('execution'\)\)/);
});

test('D2: 배지는 비었거나 0이면 숨기고 99를 넘으면 99+', async () => {
  const { badgeText } = await import('../renderer/views/dock-rail.mjs');
  assert.equal(badgeText(''), '');
  assert.equal(badgeText('0'), '');
  assert.equal(badgeText(' 3 '), '3');
  assert.equal(badgeText('120'), '99+');
  assert.equal(badgeText('2/5'), '2/5', '진행 N/M은 그대로');
  const shell = read('renderer/styles/shell.css');
  assert.match(shell, /\.review-tab-count\[data-show="false"\] \{\r?\n  display: none;/);
  assert.doesNotMatch(shell, /\.review-tab-count \{\r?\n  position: static;\r?\n  inset: auto;\r?\n  transform: none;\r?\n  display: none;/, '배지를 통째로 숨기던 규칙은 없어야 한다');
});

test('V4: 대기·실패 줄에만 옅은 상태색 배경', () => {
  const css = read('renderer/styles/sidebar.css');
  assert.match(css, /\.terminal-row-2l\[data-state=waiting\] \{ --row-state-tint: var\(--state-waiting\); \}/);
  assert.match(css, /\.terminal-row-2l\[data-state=failed\] \{ --row-state-tint: var\(--state-failed\); \}/);
  assert.match(css, /background: color-mix\(in srgb, var\(--row-state-tint\) 9%, transparent\);/);
  assert.doesNotMatch(css, /data-state=(working|done)\][^{]*\{[^}]*--row-state-tint/, '다른 상태에는 배경이 없다');
});

test('V2: 어두운 테마 글꼴도 Geist + Pretendard', () => {
  const tokens = read('renderer/styles/tokens.css');
  assert.match(tokens, /--font-ui: "Geist", "Pretendard Variable",/);
  assert.match(tokens, /--font-code: "Cascadia Mono", "Cascadia Code", "D2Coding", "Pretendard Variable",/);
  assert.match(read('styles.css'), /--font: 'Geist', 'Pretendard Variable'/);
});
