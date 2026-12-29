const test = require('node:test');
const assert = require('node:assert/strict');
const agents = require('../agents.js');
const rules = () => import('../renderer/core/model-facts.mjs');
const same = (a, b) => agents.sameModel('claude', a, b), name = id => agents.displayModel('claude', id);

test('CLI의 전환 말은 다음 답이 올 때까지만 남고 본 모델을 바꾸지 않는다', async () => {
  const { seenModel, saidModel, keepSaid } = await rules();
  const said = { model: 'claude-opus-5-5', modelAt: 100, effort: 'high', lastModelSwitch: { model: 'Sonnet 5.5', at: 200 } };
  assert.deepEqual([seenModel(said).model, saidModel(said)], ['claude-opus-5-5', 'Sonnet 5.5']);
  // 같은 답을 다시 읽은 기록: 옛 모델로 되돌아가지 않는다. 두 번 읽어도 같다.
  const again = keepSaid(said, { model: 'claude-opus-5-5', modelAt: 100 });
  assert.equal(saidModel(again), 'Sonnet 5.5');
  assert.deepEqual(keepSaid(again, again), again);
  const answered = keepSaid(again, { model: 'claude-sonnet-5-5', modelAt: 300 });
  assert.deepEqual([seenModel(answered).model, saidModel(answered)], ['claude-sonnet-5-5', null]);
  assert.equal(seenModel({}), null);
  assert.equal(keepSaid(said, null), null);
});

test('다음 요청의 모델은 마지막 답과 다를 때만 말한다', async () => {
  const { nextModelNote } = await rules();
  const seen = { model: 'claude-opus-5-5' };
  assert.equal(nextModelNote({ next: 'sonnet', seen }, same, name).text, '다음 요청부터 모델이 바뀝니다 · 마지막 응답 Opus 5.5');
  assert.equal(nextModelNote({ next: 'sonnet', seen, tui: true }, same, name).text, '이전 Opus 5.5 → 다음 Sonnet · 별칭');
  for (const quiet of [{ next: 'opus', seen }, { next: null, seen }, { next: 'sonnet', seen: null }, { next: 'my-own', seen }]) assert.equal(nextModelNote(quiet, same, name), null);
});
