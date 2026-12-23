// 지침 보기(v3 3.2): 파일이 있다는 것과 대화에 전달된 것을 나눠 본다. 기록이 없으면 성공으로 바꾸지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { traceInstructions } = require('../main/instruction-trace.cjs');
const { createTranscripts } = require('../main/transcripts.cjs');
const ID = '11111111-2222-4333-8444-555555555555';

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-instructions-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'repo'), homeDir = path.join(root, 'home');
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
  fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
  const transcripts = createTranscripts({ claudeDir: path.join(root, 'claude'), codexHome: path.join(root, 'codex') });
  const record = (provider, lines) => {
    const folder = provider === 'claude' ? path.join(root, 'claude', 'projects', 'repo') : path.join(root, 'codex', 'sessions', '2026', '12', '24');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, provider === 'claude' ? ID + '.jsonl' : `rollout-2026-12-24T00-00-00-${ID}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n{"끊긴 줄');
  };
  const trace = (provider, id = ID) => traceInstructions({ provider, id, cwd }, { locate: transcripts.locate, homeDir });
  return { cwd, homeDir, record, trace, write: (file, text, at) => { fs.writeFileSync(file, text); if (at) fs.utimesSync(file, at / 1000, at / 1000); } };
}
const states = result => Object.fromEntries(result.files.map(file => [file.label, file.state]));
const claude = (files, at) => ({ type: 'attachment', timestamp: new Date(at).toISOString(), attachment: { type: 'instructions', files } });
const codex = (text, at) => ({ type: 'response_item', timestamp: new Date(at).toISOString(), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });

test('Claude: 같은 글이면 전달됨, 그 뒤 고쳤으면 바뀜, 기록에 없으면 기록 없음', async t => {
  const at = Date.parse('2026-12-24T01:00:00Z'), f = setup(t);
  const project = path.join(f.cwd, 'CLAUDE.md'), agents = path.join(f.cwd, 'AGENTS.md'), user = path.join(f.homeDir, '.claude', 'CLAUDE.md');
  f.write(project, '# 규칙\r\n시험을 먼저 쓴다\r\n', at - 1000);
  f.write(agents, '# 다른 규칙\n', at - 1000);
  f.write(user, '# 새 내용\n', at + 5000);
  f.record('claude', [claude([{ path: project, type: 'Project', content: '# 규칙\n시험을 먼저 쓴다' }, { path: user, type: 'User', content: '# 옛 내용' }], at)]);
  const result = await f.trace('claude');
  assert.deepEqual(states(result), { 'CLAUDE.md': 'sent', 'AGENTS.md': 'none', '~/.claude/CLAUDE.md': 'changed' });
  assert.equal(result.files.find(file => file.label === 'CLAUDE.md').at, at);
  assert.equal(JSON.stringify(result).includes('시험을 먼저'), false, '파일 내용은 넘기지 않는다');
});

test('Claude: 다시 전달되면 마지막 것으로 판정하고, 목록에 없던 파일도 보인다', async t => {
  const at = Date.parse('2026-12-24T01:00:00Z'), f = setup(t);
  const project = path.join(f.cwd, 'CLAUDE.md'), nested = path.join(f.cwd, 'sub.md');
  f.write(project, '새 규칙입니다', at + 1000);
  f.write(nested, '하위 규칙', at - 1000);
  f.record('claude', [claude([{ path: project, type: 'Project', content: '옛 규칙입니다' }], at), claude([{ path: project, type: 'Project', content: '새 규칙입니다' }, { path: nested, type: 'Project', content: '하위 규칙' }], at + 9000)]);
  assert.deepEqual(states(await f.trace('claude')), { 'CLAUDE.md': 'sent', 'sub.md': 'sent' });
});

test('Codex: 합친 글에서 찾고, 파일보다 글이 다르면 까닭을 나눈다', async t => {
  const at = Date.parse('2026-12-24T01:00:00Z'), f = setup(t);
  const agents = path.join(f.cwd, 'AGENTS.md');
  f.write(agents, '# 프로젝트 규칙입니다\n커밋은 하나씩\n', at - 1000);
  f.record('codex', [codex('# AGENTS.md instructions for C:\\repo\n\n<INSTRUCTIONS>\n전역\n\n--- project-doc ---\n\n# 프로젝트 규칙입니다\r\n커밋은 하나씩\n</INSTRUCTIONS>', at)]);
  assert.deepEqual(states(await f.trace('codex')), { 'AGENTS.md': 'sent' });
  f.write(agents, '# 프로젝트 규칙입니다\n커밋은 둘씩\n', at + 1000);
  assert.deepEqual(states(await f.trace('codex')), { 'AGENTS.md': 'changed' });
  f.write(agents, '# 프로젝트 규칙입니다\n커밋은 둘씩\n', at - 1000);
  assert.deepEqual(states(await f.trace('codex')), { 'AGENTS.md': 'differs' });
});

test('기록을 남기지 않는 CLI와 없는 대화는 확인 불가다', async t => {
  const f = setup(t);
  f.write(path.join(f.cwd, 'AGENTS.md'), '# 규칙\n');
  const agy = await f.trace('agy');
  assert.deepEqual([agy.recorded, agy.conversation, states(agy)], [false, false, { 'AGENTS.md': 'unknown' }]);
  const missing = await f.trace('claude');
  assert.deepEqual([missing.recorded, missing.conversation, states(missing)], [true, false, { 'AGENTS.md': 'unknown' }]);
  assert.deepEqual(states(await f.trace('claude', '../../etc')), { 'AGENTS.md': 'unknown' }, '대화 번호가 아닌 값으로는 파일을 찾지 않는다');
});
