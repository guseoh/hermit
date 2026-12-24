// 관제(v3 6.3): 카드의 두 줄(S13)과 빈 시간축(S14).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/control-model.mjs');
const now = 1_800_000_000_000;

test('S13: 답이 있으면 요청과 답의 첫 줄을 쓴다', async () => {
  const { cardFacts } = await load();
  assert.deepEqual(cardFacts({ state: 'done' }, { prompt: { text: '\n환불 재시도 넣기\n자세히' }, reply: { text: '## 넣었습니다\n끝' } }),
    { ask: '환불 재시도 넣기', kind: 'reply', text: '넣었습니다' });
});
test('S13: 일하는 중에는 지난 답이 아니라 지금 도는 동작을 쓴다', async () => {
  const { cardFacts } = await load();
  const run = { prompt: { text: '새 요청' }, reply: { text: '지난 답' }, tools: [{ name: 'Edit', file: 'C:/a/b.js', done: true }, { name: 'Bash', command: 'npm test', done: false }] };
  const facts = cardFacts({ state: 'working' }, run);
  assert.equal(facts.kind, 'now');
  assert.match(facts.text, /npm test/);
  assert.deepEqual(cardFacts({ state: 'working' }, { ...run, tools: [run.tools[0]] }), { ask: '새 요청', kind: 'tool', text: 'b.js' });
});
test('S13: 확인한 것이 없으면 지어내지 않는다', async () => {
  const { cardFacts } = await load();
  assert.deepEqual(cardFacts({ state: 'idle' }, null), { ask: '', kind: '', text: '' });
  assert.equal(cardFacts({ state: 'done' }, { reply: { text: '  \n ' } }).kind, '');
});
test('S13: 기다리면 무엇을 묻는지 쓴다', async () => {
  const { cardFacts } = await load();
  assert.deepEqual(cardFacts({ state: 'waiting', waitKind: 'approval' }, { tools: [{ name: 'Bash', command: 'git push', done: false }], prompt: { text: '올려 줘' } }),
    { ask: '올려 줘', kind: 'wait', text: 'git push' });
});
test('S14: 한 시간 동안 활동도 실행도 없을 때만 쉬는 목록으로 바꾼다', async () => {
  const { flowIsQuiet } = await load();
  const idle = { id: 'a', agent: 'claude', state: 'idle' };
  const none = () => null;
  assert.equal(flowIsQuiet([idle], [], none, now), true);
  assert.equal(flowIsQuiet([idle], [{ id: 'run' }], none, now), false);
  assert.equal(flowIsQuiet([idle, { ...idle, id: 'b', state: 'working' }], [], none, now), false);
  assert.equal(flowIsQuiet([idle, { ...idle, id: 'c', state: 'failed' }], [], none, now), true, '활동 기록이 없는 실패는 시간축 없이 목록에 보인다');
  const recent = { startedAt: now - 600000, turns: [{ turnId: 't', startedAt: now - 600000, endedAt: now - 300000, status: 'done' }] };
  assert.equal(flowIsQuiet([idle], [], () => recent, now), false);
});
