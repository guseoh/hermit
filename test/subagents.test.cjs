// 대화가 띄운 하위 에이전트 목록(main/subagents.cjs)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listSubagents } = require('../main/subagents.cjs');

test('CLI가 끝났다고 적은 것만 끝난 것이고, 나머지는 모르는 것으로 둔다', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sub-')), file = path.join(folder, 'talk.jsonl'), sub = path.join(folder, 'talk', 'subagents');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const locate = async () => file, list = () => listSubagents({ provider: 'claude', id: 'talk' }, { locate });
  fs.writeFileSync(file, '');
  assert.deepEqual(await list(), { recorded: true, conversation: true, agents: [], more: 0 }, '폴더가 없으면 띄운 것이 없다');
  fs.mkdirSync(path.join(sub, 'model-calls'), { recursive: true });
  const put = (key, at, meta) => {
    fs.writeFileSync(path.join(sub, `agent-${key}.jsonl`), JSON.stringify({ type: 'user', message: { content: '시킨 일' }, timestamp: '2027-01-02T04:41:14.432Z' }) + '\n');
    fs.utimesSync(path.join(sub, `agent-${key}.jsonl`), at, at);
    if (meta) fs.writeFileSync(path.join(sub, `agent-${key}.meta.json`), typeof meta === 'string' ? meta : JSON.stringify(meta));
  };
  put('a1', 1000, { agentType: 'Explore', description: '설정 파일\n찾기', model: 'claude-haiku-5-5', finished: true, requestShape: 'foreground' });
  put('a2', 3000, { agentType: 'general-purpose', name: '시험 고치기', description: 'x', requestShape: 'background' });
  put('a3', 2000, '{"agentType":"Exp'); // 쓰는 중
  const { agents } = await list();
  assert.deepEqual(agents.map(({ id, name, type, state, background, lastAt }) => [id, name, type, state, background, lastAt]), [
    ['a2', '시험 고치기', 'general-purpose', 'unknown', true, 3000000], ['a3', '', '', 'unknown', false, 2000000], ['a1', '설정 파일 찾기', 'Explore', 'done', false, 1000000]]);
  assert.equal(agents[2].startedAt, Date.parse('2027-01-02T04:41:14.432Z'));
  for (let i = 0; i < 50; i++) put('m' + i, 4000);
  const many = await list();
  assert.deepEqual([many.agents.length, many.more], [50, 3]);
});

test('읽을 줄 모르는 CLI와 기록이 없는 대화를 띄운 것이 없다고 하지 않는다', async () => {
  const locate = async () => null;
  assert.equal((await listSubagents({ provider: 'codex', id: 'x' }, { locate })).recorded, false);
  assert.equal((await listSubagents({ provider: 'claude', id: 'x' }, { locate })).conversation, false);
  assert.equal((await listSubagents({ provider: 'claude', id: null }, { locate })).conversation, false);
});
