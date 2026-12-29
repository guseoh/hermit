const test = require('node:test');
const assert = require('node:assert/strict');

test('줄마다 실행하는 셸에 여러 줄을 넣을 때만 묻고, 앞 6줄을 보인다', async () => {
  const { pasteQuestion } = await import('../renderer/core/paste-guard.mjs');
  assert.equal(pasteQuestion({ text: 'npm test' }), null);
  assert.deepEqual(pasteQuestion({ text: 'npm test\r\n' }), { lines: 1, preview: 'npm test' }, '줄바꿈 하나도 바로 실행된다');
  assert.deepEqual(pasteQuestion({ text: 'a\r  b\rc' }), { lines: 3, preview: 'a\n  b\nc' });
  const long = pasteQuestion({ text: Array.from({ length: 9 }, (_, i) => 'line' + i).join('\n') });
  assert.equal(long.lines, 9);
  assert.equal(long.preview.split('\n').length, 7);
  assert.match(long.preview, /외 3줄$/);
  for (const more of [{ bracketed: true }, { agent: true }, { ask: false }]) assert.equal(pasteQuestion({ text: 'a\nb', ...more }), null);
});
