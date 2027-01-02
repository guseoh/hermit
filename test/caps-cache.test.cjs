const test = require('node:test');
const assert = require('node:assert/strict');

test('CLI 기능 진단: 늦게 온 답은 그사이 정해진 값을 덮지 않고, 기다리던 쪽은 지금 값을 받는다', async t => {
  const before = globalThis.window, answers = [];
  t.after(() => { globalThis.window = before; });
  globalThis.window = { workbench: { agentCapabilities: () => new Promise(resolve => answers.push(resolve)) } };
  const { capsCache, ensureCapabilities } = await import('../renderer/views/composer-helpers.mjs');
  const seen = [], unknown = { effort: { supported: null } }, known = { effort: { supported: true, values: ['low'] } };
  const settle = () => new Promise(resolve => setTimeout(resolve));

  assert.equal(ensureCapabilities('codex', caps => seen.push(caps)), null);
  capsCache.set('codex', known);
  answers[0](unknown);
  await settle();
  assert.equal(capsCache.get('codex'), known);
  assert.deepEqual(seen, [known]);

  // 아무도 정하지 않았으면 물어본 답을 그대로 쓴다. 두 번 묻지 않는다.
  ensureCapabilities('agy', caps => seen.push(caps));
  ensureCapabilities('agy', caps => seen.push(caps));
  assert.equal(answers.length, 2);
  answers[1](unknown);
  await settle();
  assert.equal(capsCache.get('agy'), unknown);
  assert.deepEqual(seen, [known, unknown, unknown]);
});
