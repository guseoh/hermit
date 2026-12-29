// 긴 대화를 느리게 하던 두 가지가 돌아오지 않게 한다(명세 7절 G-1). 실제 지연은 test/perf-chat.cjs로 잰다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('G-1 채팅의 조상인 분할에 :has를 걸지 않는다', () => {
  const files = ['styles.css', ...fs.readdirSync(path.join(__dirname, '../renderer/styles')).filter(name => name.endsWith('.css')).map(name => 'renderer/styles/' + name)];
  for (const file of files) assert.doesNotMatch(read(file).replace(/\/\*[\s\S]*?\*\//g, ''), /\.workspace-split:has\(/, file + ': 글이 한 도막 올 때마다 화면 전체의 스타일을 다시 계산한다');
  assert.match(read('panels.js'), /toggleAttribute\('data-max-path'/);
});

test('G-1 여러 턴은 스크롤을 한 번만 읽고 맞춘다', async () => {
  const link = { insertBefore() {}, dataset: {}, contains: () => false }, reads = [];
  let top = 0;
  const timeline = Object.defineProperties(link, { scrollHeight: { get() { reads.push('높이'); return 900; } }, scrollTop: { get: () => top, set(value) { top = value; } }, clientHeight: { get: () => 900 } });
  const node = () => ({ dataset: {}, append() {}, set className(_) {}, set textContent(_) {} });
  const kept = { window: globalThis.window, document: globalThis.document, ResizeObserver: globalThis.ResizeObserver };
  Object.assign(globalThis, { ResizeObserver: class { observe() {} }, window: { getSelection: () => null, addEventListener() {} }, document: { createElement: node, createTextNode: text => text, addEventListener() {}, querySelector: () => null } });
  try {
    const { renderTurns } = await import('../renderer/views/chat-turn-view.mjs');
    const { isNearBottom } = await import('../renderer/core/chat-markdown.mjs');
    const { createReading } = await import('../renderer/views/chat-reading.mjs');
    const turns = Array.from({ length: 50 }, (_, n) => ({ id: 't-' + n, role: 'system', assistantText: 'x', at: 1 }));
    timeline.addEventListener = () => {};
    const reading = createReading({ timeline, jumpBtn: {}, id: 'x', facts: () => ({}), nearEnd: () => isNearBottom(timeline, 40) });
    renderTurns({ timeline, tail: null, emptyState: {}, reading, turns }, turns);
    assert.ok(reads.length <= 2, `읽은 횟수 ${reads.length}: 줄마다 읽으면 그때마다 대화 전체를 다시 배치한다`);
    assert.equal(top, 900);
  } finally { Object.assign(globalThis, kept); }
});
