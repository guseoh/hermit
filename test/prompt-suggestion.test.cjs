// 프롬프트 제안: 답이 끝난 뒤에도 CLI가 몇 초 더 돈다. 그동안 다음 요청이 막히거나 끝난 답이 '중단됨'으로 바뀌면 안 된다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.HERMIT_SUGGEST_MS = '1500';
const { createChatRunner, buildSpawnSpec, parseClaudeStreamEvent } = require('../main/chat-runner.cjs');
const { capabilities, parseCapabilitiesFromHelp } = require('../main/agent-diagnose.cjs');
const { runtime } = require('../main/execution-runtime.cjs');

const SESSION = '47bf5027-c4d7-4494-b1c3-3bcaaa40b7fa';
const caps = { promptSuggestions: { supported: true } };
const windows = { skip: process.platform !== 'win32' && 'Windows 전용' };

test('제안 줄만 읽고, 빈 것과 너무 긴 것은 버린다', () => {
  const parse = suggestion => parseClaudeStreamEvent(JSON.stringify({ type: 'prompt_suggestion', suggestion, uuid: 'x' }));
  assert.deepEqual(parse(' run the\n tests '), [{ type: 'suggestion', text: 'run the tests' }]);
  for (const bad of ['', '  ', null, 7, 'x'.repeat(301)]) assert.deepEqual(parse(bad), []);
});

test('켰고 CLI가 지원할 때만 인수를 붙인다', () => {
  const args = (provider, extra) => buildSpawnSpec(provider, 'cli', { prompt: 'x', sessionId: null, permissionMode: 'default', ...extra }).args.join(' ');
  assert.match(args('claude', { suggest: true, capabilities: caps }), /--prompt-suggestions true/);
  for (const [provider, extra] of [['claude', { capabilities: caps }], ['claude', { suggest: true, capabilities: null }], ['claude', { suggest: true, capabilities: { promptSuggestions: { supported: false } } }], ['codex', { suggest: true, capabilities: caps }]])
    assert.doesNotMatch(args(provider, extra), /suggest/);
});

test('지원 여부는 도움말에서 읽고, 이 항목이 없던 때의 기록은 한 번만 다시 읽는다', async t => {
  const help = 'Usage: claude [options]\nOptions:\n  --model <model>  Model\n  --prompt-suggestions [value]  Turn on prompt suggestions.\n';
  assert.equal(parseCapabilitiesFromHelp('claude', help).promptSuggestions.supported, true);
  assert.equal(parseCapabilitiesFromHelp('claude', help.replace(/ {2}--prompt.*\n/, '')).promptSuggestions.supported, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-suggest-')), cacheFile = path.join(dir, 'caps.json');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let reads = 0;
  const ask = () => capabilities('claude', { probe: async () => ({ file: 'claude', version: '2' }), cacheFile, execHelp: async () => { reads++; return help; } });
  await ask();
  const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  delete saved.entries.claude.capabilities.promptSuggestions;
  fs.writeFileSync(cacheFile, JSON.stringify(saved));
  assert.equal((await ask()).promptSuggestions.supported, true);
  assert.equal((await ask()).cached, true);
  assert.equal(reads, 2);
});

/** 답을 바로 끝내고 wait 뒤에 제안을 보내는 가짜 CLI. */
function setup(t, wait) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-tail-')), file = path.join(dir, 'claude.cmd');
  fs.writeFileSync(path.join(dir, 'cli.cjs'), `const out=o=>console.log(JSON.stringify({session_id:'${SESSION}',...o}));
    let text='';process.stdin.on('data',d=>text+=d).on('end',()=>{out({type:'result',subtype:'success',result:'답 '+text,total_cost_usd:0.01,duration_ms:5});
    setTimeout(()=>out({type:'prompt_suggestion',suggestion:'다음 '+text}),${wait});});`);
  fs.writeFileSync(file, `@echo off\r\n"${process.execPath}" "%~dp0cli.cjs" %*\r\n`);
  const events = [], usage = [], chatId = 'suggest-' + path.basename(dir);
  const runner = createChatRunner({ probe: async () => ({ file }), shellExe: 'pwsh', sendEvent: event => events.push(event), onUsage: row => usage.push(row) });
  t.after(async () => { await runner.abort(chatId); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const until = async (check, label) => { for (const end = Date.now() + 15000; !check();) { if (Date.now() > end) assert.fail(label + ' ' + JSON.stringify(events)); await new Promise(r => setTimeout(r, 20)); } };
  return { chatId, events, usage, runner, until, seen: () => events.filter(e => e.type !== 'session').map(e => e.resultText ?? e.text ?? e.type),
    send: (prompt, extra) => runner.send({ chatId, provider: 'claude', cwd: dir, prompt, suggest: true, capabilities: caps, ...extra }) };
}

test('제안은 끝 표시 뒤에 오고, 소유권은 프로세스가 닫힐 때 놓는다', windows, async t => {
  const s = setup(t, 50);
  await s.send('하나');
  await s.until(() => !s.runner.activeCount(), '끝나지 않음');
  assert.deepEqual(s.seen(), ['답 하나', '다음 하나']);
  assert.deepEqual(s.usage.map(row => row.costUsd), [0.01]);
  assert.equal(runtime.inspect().executions.some(e => e.id === s.chatId), false);
});

test('제안을 기다리는 동안 보낸 요청은 바로 나가고, 앞 답은 중단으로 바뀌지 않는다', windows, async t => {
  const s = setup(t, 1200);
  await s.send('하나');
  await s.until(() => s.seen().length === 1, '첫 답');
  assert.equal(s.runner.activeCount(), 1, '아직 도는 중');
  assert.equal((await s.send('둘')).ok, true);
  await s.until(() => !s.runner.activeCount(), '끝나지 않음');
  assert.deepEqual(s.seen(), ['답 하나', '답 둘', '다음 둘'], '앞 답의 늦은 제안도 오지 않는다');
  assert.equal(s.usage.length, 2, '끝낸 답의 사용량도 남는다');
});

test('제안이 오지 않으면 시간을 넘겨 끝내고 아무 말도 하지 않는다', windows, async t => {
  const s = setup(t, 60000);
  await s.send('하나');
  await s.until(() => !s.runner.activeCount(), '남은 프로세스');
  assert.deepEqual(s.seen(), ['답 하나']);
});

test('답을 만드는 중에는 예전처럼 두 번째 요청을 거절한다', windows, async t => {
  const s = setup(t, 50);
  const first = s.send('하나');
  await assert.rejects(s.send('둘'), /이미 응답을 생성 중/);
  await first;
  await s.until(() => !s.runner.activeCount(), '끝나지 않음');
});
