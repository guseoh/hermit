const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createTranscripts } = require('../main/transcripts.cjs');
const rules = import(pathToFileURL(path.join(__dirname, '../renderer/core/transcript-rules.mjs')));

const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const lines = list => list.map(item => JSON.stringify(item)).join('\n') + '\n';
const at = '2026-12-22T01:00:00.000Z';
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-transcripts-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const claudeDir = path.join(root, 'claude'), codexHome = path.join(root, 'codex');
  const claude = (id, list, folder = 'C--repo') => { const dir = path.join(claudeDir, 'projects', folder); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, id + '.jsonl'); fs.writeFileSync(file, lines(list)); return file; };
  const codex = (id, list) => { const dir = path.join(codexHome, 'sessions/2026/12/22'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, 'rollout-2026-12-22T01-00-00-' + id + '.jsonl'); fs.writeFileSync(file, lines(list)); return file; };
  return { claude, codex, codexHome, service: createTranscripts({ claudeDir, codexHome }) };
}
const user = (uuidText, content, extra = {}) => ({ type: 'user', uuid: uuidText, cwd: 'C:\\repo', timestamp: at, message: { role: 'user', content }, ...extra });
const agent = (uuidText, content, extra = {}) => ({ type: 'assistant', uuid: uuidText, timestamp: at, message: { role: 'assistant', model: 'claude-x', content }, ...extra });

test('Claude: 사람·에이전트의 글과 도구만 남기고, 끼워 넣은 글·하위 에이전트·되풀이한 줄은 뺀다', async t => {
  const { claude, service } = setup(t);
  claude(uuid(1), [
    user('a', '<local-command-caveat>x</local-command-caveat>', { isMeta: true }),
    user('b', '<command-name>/model</command-name><command-args>opus</command-args>'),
    user('c', '로그인 버그를 고쳐줘 🙂'), user('c', '로그인 버그를 고쳐줘 🙂'),
    agent('d', [{ type: 'thinking', thinking: '비밀 생각' }, { type: 'text', text: '**확인**합니다.' }]),
    agent('e', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test', description: '시험' } }]),
    user('f', [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: '실패 1' }] }]),
    agent('g', [{ type: 'text', text: '하위' }], { isSidechain: true }),
    user('h', '요약…', { isCompactSummary: true }),
    { type: 'ai-title', aiTitle: '로그인 고치기' }
  ]);
  const [entry] = await service.list();
  assert.deepEqual([entry.provider, entry.id, entry.cwd, entry.title, entry.prompt], ['claude', uuid(1), 'C:\\repo', '로그인 고치기', '/model opus']);
  assert.equal('file' in entry, false, '파일 경로는 화면에 넘기지 않는다');
  const { items, model } = await service.read(entry);
  assert.equal(model, 'claude-x');
  assert.deepEqual(items.map(item => item.role), ['user', 'user', 'agent', 'tool', 'note']);
  assert.equal(items[1].text, '로그인 버그를 고쳐줘 🙂');
  assert.deepEqual([items[3].name, items[3].input, items[3].output, items[3].failed], ['Bash', 'npm test', '실패 1', true]);
  assert.ok(!JSON.stringify(items).includes('비밀 생각'));
});

test('Codex: 두 번 적힌 글은 하나만, 하위 에이전트 기록은 목록에서 뺀다, 붙인 이름을 쓴다', async t => {
  const { codex, codexHome, service } = setup(t);
  const both = (type, role, text) => [{ type: 'response_item', timestamp: at, payload: { type: 'message', role, content: [{ type: 'input_text', text }] } }, { type: 'event_msg', timestamp: at, payload: { type, message: text } }];
  codex(uuid(2), [
    { type: 'session_meta', payload: { id: uuid(2), cwd: 'D:\\work', source: 'cli', thread_source: 'user' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] } },
    ...both('user_message', 'user', '정리해줘'), ...both('agent_message', 'assistant', '했습니다'),
    { type: 'response_item', payload: { type: 'function_call', call_id: 'c1', name: 'exec_command', arguments: '{"cmd":"ls"}' } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'a.txt' } }
  ]);
  codex(uuid(3), [{ type: 'session_meta', payload: { id: uuid(3), cwd: 'D:\\work', source: { subagent: { other: 'review' } } } }, ...both('user_message', 'user', '하위')]);
  // 사건 줄이 없는 옛 기록은 모델 입력 줄에서 읽는다.
  codex(uuid(4), [{ type: 'session_meta', payload: { id: uuid(4), cwd: 'D:\\old' } }, both('x', 'user', '옛 질문')[0], both('x', 'assistant', '옛 답')[0]]);
  fs.writeFileSync(path.join(codexHome, 'session_index.jsonl'), lines([{ id: uuid(2), thread_name: '옛 이름' }, { id: uuid(2), thread_name: '폴더 정리' }]));
  const list = await service.list();
  assert.deepEqual(list.map(item => item.id).sort(), [uuid(2), uuid(4)]);
  assert.equal(list.find(item => item.id === uuid(2)).title, '폴더 정리');
  const now = await service.read({ provider: 'codex', id: uuid(2) });
  assert.deepEqual(now.items.map(item => [item.role, item.text ?? item.input + '→' + item.output]), [['user', '정리해줘'], ['agent', '했습니다'], ['tool', 'ls→a.txt']]);
  const old = await service.read({ provider: 'codex', id: uuid(4) });
  assert.deepEqual(old.items.map(item => item.text), ['옛 질문', '옛 답']);
});

test('큰 기록: 목록은 앞뒤만 읽고 뒤쪽의 새 제목을 쓴다, 바뀐 파일은 다시 읽는다', async t => {
  const { claude, service } = setup(t);
  const filler = Array.from({ length: 900 }, (_, i) => agent('m' + i, [{ type: 'text', text: '가'.repeat(400) + i }]));
  const file = claude(uuid(5), [user('a', '첫 질문'), ...filler, { type: 'ai-title', aiTitle: '뒤쪽 제목' }]);
  assert.ok(fs.statSync(file).size > 600000);
  assert.equal((await service.list())[0].title, '뒤쪽 제목');
  assert.equal((await service.read({ provider: 'claude', id: uuid(5) })).items.length, 901);
  fs.appendFileSync(file, lines([{ type: 'custom-title', customTitle: '내가 붙인 제목' }]));
  assert.equal((await service.list())[0].title, '내가 붙인 제목');
});

test('잘못된 요청과 없는 기록은 읽지 않는다', async t => {
  const { service } = setup(t);
  assert.deepEqual(await service.list(), []);
  await assert.rejects(service.read({ provider: 'claude', id: '../../secret' }), /잘못된 대화/);
  await assert.rejects(service.read({ provider: 'constructor', id: uuid(1) }), /잘못된 대화/);
  await assert.rejects(service.read({ provider: 'claude', id: uuid(9) }), /찾지 못했습니다/);
});

test('목록 거르기·도구 묶기·대화 안 찾기', async () => {
  const { filterConversations, foldItems, findMatches, folderLabel } = await rules;
  const list = [{ provider: 'claude', cwd: 'C:\\repo', title: '로그인 고치기', prompt: '버그' }, { provider: 'codex', cwd: 'c:/Repo/wt/a', title: 'README', prompt: '' }, { provider: 'claude', cwd: 'C:\\repo2', title: '로그인', prompt: '' }];
  assert.equal(filterConversations(list, { folder: 'C:\\repo\\' }).length, 2, '하위 폴더 포함, 이름이 비슷한 폴더 제외');
  assert.equal(filterConversations(list, { query: '버그 로그인' }).length, 1);
  assert.equal(filterConversations(list, { provider: 'codex' }).length, 1);
  assert.equal(folderLabel('C:\\repo\\wt\\'), 'wt');
  const tool = (name, output = '') => ({ role: 'tool', name, input: '', output });
  const items = foldItems([{ role: 'user', text: 'Hello' }, tool('Read'), tool('Bash', 'needle'), tool('Bash'), { role: 'agent', text: '끝' }, tool('Read')]);
  assert.deepEqual(items.map(item => item.role), ['user', 'tools', 'agent', 'tools']);
  assert.equal(items[1].names, 'Bash ×2, Read');
  assert.deepEqual(findMatches(items, 'NEEDLE'), [1]);
  assert.deepEqual(findMatches(items, 'hello'), [0]);
  assert.deepEqual(findMatches(items, '  '), []);
});
