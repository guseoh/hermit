// 터미널과 채팅 사이에서 옮기기(명세 6절 B-6): 쉬는 중이면 옮기고, 일하는 중이면 복사하고, 못 하면 까닭을 말한다.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const agents = require('../agents.js');
const { agentArgs } = require('../main/terminal-launch.cjs');
const id = '01a2acbb-b8bc-7501-9962-4cca8291c260', other = '01a2acbc-37e0-75d1-a083-034a5e9eed3f';

test('쉬는 중이면 옮기고, 일하는 중이면 복사하고, 복사할 수 없으면 열지 않는다', async () => {
  const { moveWay, chatBlock } = await import('../renderer/core/move-rules.mjs'), rest = { waiting: false, streaming: false, background: false, queued: 0 };
  assert.deepEqual(moveWay({ id, block: null, canCopy: true }), { how: 'move', why: '' });
  assert.deepEqual(moveWay({ id, block: '일하는 중', canCopy: true }), { how: 'copy', why: '일하는 중' });
  assert.deepEqual(moveWay({ id, block: '일하는 중', canCopy: false }), { how: 'stop', why: '일하는 중' });
  assert.equal(moveWay({ id: null, block: '일하는 중', canCopy: true }).how, 'stop', '번호를 모르면 무엇을 복사할지 모른다');
  assert.equal(moveWay({ id: null, block: null, canCopy: true }).how, 'new');
  assert.equal(chatBlock(rest), null);
  for (const [name, value] of [['waiting', true], ['streaming', true], ['background', true], ['queued', 2]]) assert.ok(chatBlock({ ...rest, [name]: value }), name);
});

test('터미널에서 복사해 여는 인자는 Codex만 안다. 모르는 CLI와 틀린 번호로는 띄우지 않는다', () => {
  assert.deepEqual([agents.canFork('codex'), agents.canFork('claude'), agents.canFork('agy'), agents.canFork('shell')], [true, false, false, false]);
  assert.deepEqual(agentArgs('codex', { sessionId: id, fork: true, model: 'gpt-5.4' }), ['-m', 'gpt-5.4', 'fork', id]);
  assert.deepEqual(agentArgs('codex', { sessionId: id }), ['resume', id]);
  for (const [agent, sessionId] of [['claude', id], ['codex', 'latest'], ['codex', null]]) assert.throws(() => agentArgs(agent, { sessionId, fork: true }), /복사/, '빈 대화로 시작하지 않는다');
});

test('복사해 연 터미널의 기록을 찾을 때 원래 대화의 기록을 제 것으로 읽지 않는다', async () => {
  const { createSessionInfoReader } = require('../main/session-info.cjs'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-fork-')), cwd = 'C:\\work\\fork';
  try {
    const dir = path.join(root, 'sessions', '2026', '12', '25');
    fs.mkdirSync(dir, { recursive: true });
    const write = (uuid, ago) => { const file = path.join(dir, `rollout-2026-12-25T00-00-00-${uuid}.jsonl`); fs.writeFileSync(file, JSON.stringify({ type: 'session_meta', payload: { id: uuid, cwd } }) + '\n'); const at = new Date(Date.now() - ago); fs.utimesSync(file, at, at); };
    write(id, 0); // 원래 대화가 계속 일하며 쓰는 중이라 더 새것이다
    const read = not => createSessionInfoReader({ codexHome: root }).read({ provider: 'codex', cwd, not });
    assert.equal((await read(null))?.sessionId, id);
    assert.equal(await read(id), null, '아직 제 기록이 없으면 모르는 것이다');
    write(other, 5000);
    assert.equal((await read(id))?.sessionId, other);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
