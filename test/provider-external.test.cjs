// T25 외부 공급자(설계 6단계 §4.3~§4.5, H5·H7): 등록 저장·검사, 모의 CLI(hermit-ndjson-v1)·모의 API(openai-compatible SSE)로
// 순번 역전·끊김(결과 미확인)·거절 재시도·429 한도·인증 실패·도구 승인/거절/시간 초과·취소·사용량·바깥 전송 기록·처음 전송 확인.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createProviderStore, validate } = require('../main/provider-store.cjs');
const { createProviderHost } = require('../main/provider-host.cjs');
const { createProviderRegistry } = require('../main/provider-adapter.cjs');
const { createRuntime } = require('../main/execution-runtime.cjs');
const { createChatRunner } = require('../main/chat-runner.cjs');
const { startMockApi } = require('./fixtures/fake-provider/openai-server.cjs');

const mockCli = path.join(__dirname, 'fixtures', 'fake-provider', 'ndjson-cli.cjs');
const fakeSecrets = (available = true) => ({ available: () => available, encrypt: t => Buffer.from('ENC:' + Buffer.from(t).toString('base64')), decrypt: b => Buffer.from(String(b).slice(4), 'base64').toString() });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-prov-'));

function harness(root, extra = {}) {
  const providers = createProviderRegistry(createRuntime());
  const host = createProviderHost({ root, secrets: fakeSecrets(), providers, ...extra });
  const events = [];
  const waiters = [];
  const runner = createChatRunner({ providers, sendEvent: e => { events.push(e); for (const w of [...waiters]) if (w.test(e)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(e); } },
    onUsage: row => host.usage(row) });
  const until = test => { const hit = events.find(test); return hit ? Promise.resolve(hit) : new Promise(resolve => waiters.push({ test, resolve })); };
  const end = chatId => until(e => e.chatId === chatId && ['done', 'error', 'aborted'].includes(e.type));
  const text = chatId => events.filter(e => e.chatId === chatId && e.type === 'delta').map(e => e.text).join('');
  return { providers, host, runner, events, until, end, text };
}

test('등록 검사: 예약 이름·원격 http·셸 스크립트·자리 표시자·계정 들어간 주소를 거절한다', () => {
  assert.match(validate({ kind: 'api', name: 'claude', endpoint: 'https://x', model: 'm' }).error, /claude/);
  assert.match(validate({ kind: 'api', name: 'a', endpoint: 'http://example.com/v1', model: 'm' }).error, /https/);
  assert.match(validate({ kind: 'api', name: 'a', endpoint: 'https://u:p@example.com', model: 'm' }).error, /계정/);
  assert.ok(validate({ kind: 'api', name: 'a', endpoint: 'http://127.0.0.1:1234/v1', model: 'm' }).spec);
  const cmd = path.join(tmp(), 'x.cmd'); fs.writeFileSync(cmd, '');
  assert.match(validate({ kind: 'cli', name: 'a', command: cmd }).error, /셸/);
  assert.match(validate({ kind: 'cli', name: 'a', command: process.execPath, args: ['{env}'] }).error, /자리 표시자/);
  const api = validate({ kind: 'api', name: 'a', endpoint: 'https://x/v1/', model: 'm', capabilities: { resume: true, approval: true } }).spec;
  assert.equal(api.capabilities.resume, false, 'API는 세션 재개 없음');
  assert.equal(api.capabilities.cancel && api.capabilities.usage && api.capabilities.approval, true);
  assert.equal(api.endpoint, 'https://x/v1');
});

test('키는 암호화로만 저장하고(평문 없음), 암호화를 못 쓰면 키 저장을 거절한다', () => {
  const root = tmp();
  const store = createProviderStore(root, { secrets: fakeSecrets() });
  const got = store.save({ kind: 'api', name: 'k', endpoint: 'https://x', model: 'm' }, { secret: 'sk-PLAIN-123' });
  assert.equal(got.spec.hasSecret, true);
  for (const f of fs.readdirSync(path.join(root, 'providers'))) assert.ok(!fs.readFileSync(path.join(root, 'providers', f), 'utf8').includes('sk-PLAIN-123'), f);
  assert.equal(store.secret('k'), 'sk-PLAIN-123');
  store.save({ kind: 'api', name: 'k', endpoint: 'https://x', model: 'm' }, { secret: '' });
  assert.equal(store.list()[0].hasSecret, false);
  const plain = createProviderStore(tmp(), { secrets: fakeSecrets(false) });
  assert.match(plain.save({ kind: 'api', name: 'k', endpoint: 'https://x', model: 'm' }, { secret: 'x' }).error, /safeStorage/);
  // 손으로 고친 파일이 규칙을 벗어나면 쓰지 않는다.
  fs.writeFileSync(path.join(root, 'providers', 'bad.json'), JSON.stringify({ kind: 'api', name: 'bad', endpoint: 'http://evil.example', model: 'm' }));
  assert.deepEqual(store.list().map(p => p.name), ['k']);
  assert.equal(store.remove('k'), true);
  assert.equal(fs.existsSync(path.join(root, 'providers', 'k.secret')), false);
});

test('외부 CLI: 프롬프트·기록 전달, 순번 역전 정리, 끊김은 결과 미확인, 거절·한도·잘못된 줄', async () => {
  const root = tmp();
  const h = harness(root);
  for (const [name, mode, extra] of [['echo', 'ok', ['{prompt-file}']], ['reorder', 'reorder', []], ['cut', 'disconnect', []], ['busy', 'refuse', []], ['limit', 'limit', []], ['bad', 'badline', []]])
    assert.ok(h.host.save({ kind: 'cli', name, command: process.execPath, args: [mockCli, mode, ...extra], capabilities: { usage: true, cancel: true } }).spec);
  assert.equal(h.providers.list().length, 6);
  await h.runner.send({ chatId: 'c1', provider: 'echo', prompt: '안녕', history: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'system', content: 'x' }] });
  assert.equal((await h.end('c1')).type, 'done');
  assert.equal(h.text('c1'), 'echo:안녕:history=2');
  const done = h.events.find(e => e.chatId === 'c1' && e.type === 'done');
  assert.equal(done.inputTokens, 12); assert.equal(done.outputTokens, 7); assert.equal(done.costUsd, null);
  await h.runner.send({ chatId: 'c2', provider: 'reorder', prompt: 'x' });
  await h.end('c2');
  assert.equal(h.text('c2'), 'ABC');
  await h.runner.send({ chatId: 'c3', provider: 'cut', prompt: 'x' });
  const cut = await h.end('c3');
  assert.equal(cut.type, 'error'); assert.equal(cut.code, 'STREAM_DISCONNECTED'); assert.match(cut.message, /결과 미확인/);
  await h.runner.send({ chatId: 'c4', provider: 'busy', prompt: 'x' });
  const busy = await h.end('c4');
  assert.equal(busy.code, 'NOT_ACCEPTED', '2번 다시 보낸 뒤에도 거절이면 끝');
  await h.runner.send({ chatId: 'c5', provider: 'limit', prompt: 'x' });
  assert.equal((await h.end('c5')).code, 'LIMIT');
  await h.runner.send({ chatId: 'c6', provider: 'bad', prompt: 'x' });
  assert.match((await h.end('c6')).message, /형식/);
  const outbound = h.host.ledger.readOutbound({ last: 100 });
  assert.equal(outbound.filter(r => r.provider === 'busy').length, 3, '첫 시도 + 다시 2번');
  assert.ok(outbound.every(r => !JSON.stringify(r).includes('안녕')), '바깥 전송 기록에 내용 없음');
  assert.equal(h.host.ledger.summary().find(s => s.provider === 'echo').inputTokens, 12);
});

test('도구 승인: 허용·거절·시간 초과(기본 거절)·취소 시 대기 정리', async () => {
  process.env.HERMIT_APPROVAL_MS = '400';
  try {
    const h = harness(tmp());
    h.host.save({ kind: 'cli', name: 'tool', command: process.execPath, args: [mockCli, 'tool'], capabilities: { usage: true, cancel: true, approval: true, tools: true } });
    h.host.save({ kind: 'cli', name: 'noapprove', command: process.execPath, args: [mockCli, 'tool'], capabilities: { usage: true, cancel: true } });
    for (const [chatId, answer, expect] of [['t1', true, 'tool:allowed'], ['t2', false, 'tool:denied'], ['t3', null, 'tool:denied']]) {
      await h.runner.send({ chatId, provider: 'tool', prompt: 'x' });
      const ask = await h.until(e => e.chatId === chatId && e.type === 'approval');
      assert.equal(ask.tool.name, 'write_file'); assert.equal(ask.timeoutMs, 400);
      if (answer !== null) assert.equal(h.runner.approve(chatId, ask.requestId, answer), true);
      else await h.until(e => e.chatId === chatId && e.type === 'approval-expired');
      await h.end(chatId);
      assert.match(h.text(chatId), new RegExp(expect));
      assert.equal(h.runner.approve(chatId, ask.requestId, true), false, '끝난 요청은 다시 답할 수 없음');
    }
    await h.runner.send({ chatId: 't4', provider: 'noapprove', prompt: 'x' });
    await h.end('t4');
    assert.match(h.text('t4'), /tool:denied/);
    assert.ok(!h.events.some(e => e.chatId === 't4' && e.type === 'approval'), '승인 미선언이면 묻지 않고 거절');
    // 승인 대기 중 취소: 대기가 거절로 정리되고 aborted.
    await h.runner.send({ chatId: 't5', provider: 'tool', prompt: 'x' });
    await h.until(e => e.chatId === 't5' && e.type === 'approval');
    assert.equal(await h.runner.abort('t5'), true);
    assert.equal((await h.end('t5')).type, 'aborted');
    assert.equal(h.runner.activeCount(), 0);
  } finally { delete process.env.HERMIT_APPROVAL_MS; }
});

test('외부 API(openai-compatible 모의 서버): 키·기록 전달, 503 재시도, 429 한도, 401, 끊김, 취소, 사용량·전송 기록', async () => {
  const server = await startMockApi();
  try {
    const root = tmp();
    const h = harness(root);
    assert.ok(h.host.save({ kind: 'api', name: 'mock', endpoint: server.url, model: 'gpt-4.1-mini' }, { secret: 'sk-test-1' }).spec);
    assert.deepEqual(h.host.needsConfirm('mock') && Object.keys(h.host.needsConfirm('mock')).sort(), ['endpoint', 'kind', 'label', 'provider', 'sends', 'target']);
    h.host.confirm('mock', { skip: false });
    assert.equal(h.host.needsConfirm('mock'), null);
    await h.runner.send({ chatId: 'a1', provider: 'mock', prompt: 'hi', history: [{ role: 'user', content: 'before' }, { role: 'assistant', content: 'ok' }] });
    const done = await h.end('a1');
    assert.equal(done.type, 'done');
    assert.equal(h.text('a1'), 'hello world');
    assert.deepEqual([done.inputTokens, done.outputTokens, done.cachedTokens], [11, 2, 3]);
    const first = server.requests[0];
    assert.equal(first.authorization, 'Bearer sk-test-1');
    assert.deepEqual(first.body.messages.map(m => m.content), ['before', 'ok', 'hi']);
    assert.equal(first.body.stream, true);
    await h.runner.send({ chatId: 'a2', provider: 'mock', prompt: 'retry503' });
    assert.equal((await h.end('a2')).type, 'done');
    assert.equal(server.requests.filter(r => r.body?.messages?.at(-1).content === 'retry503').length, 2);
    await h.runner.send({ chatId: 'a3', provider: 'mock', prompt: 'limit429' });
    assert.equal((await h.end('a3')).code, 'LIMIT');
    assert.equal(server.requests.filter(r => r.body?.messages?.at(-1).content === 'limit429').length, 1, 'retry-after가 60초를 넘으면 다시 보내지 않음');
    await h.runner.send({ chatId: 'a4', provider: 'mock', prompt: 'auth' });
    assert.equal((await h.end('a4')).code, 'AUTH');
    await h.runner.send({ chatId: 'a5', provider: 'mock', prompt: 'cut' });
    const cut = await h.end('a5');
    assert.equal(cut.code, 'STREAM_DISCONNECTED');
    assert.equal(server.requests.filter(r => r.body?.messages?.at(-1).content === 'cut').length, 1, '출력을 받은 뒤 끊기면 다시 보내지 않음');
    await h.runner.send({ chatId: 'a6', provider: 'mock', prompt: 'slow' });
    await h.until(e => e.chatId === 'a6' && e.type === 'delta');
    assert.equal(await h.runner.abort('a6'), true);
    assert.equal((await h.end('a6')).type, 'aborted');
    // 세션 재개는 API에서 거절.
    await assert.rejects(async () => h.runner.send({ chatId: 'a7', provider: 'mock', prompt: 'x', sessionId: 's' }), /세션 재개/);
    const sum = h.host.ledger.summary().find(s => s.provider === 'mock');
    assert.equal(sum.turns, 2);
    assert.equal(sum.estimated, true, '공급자가 비용을 안 주면 가격표 모델로 어림');
    const out = h.host.ledger.readOutbound({ last: 100, provider: 'mock' });
    assert.ok(out.length >= 7 && out.every(r => r.target === new URL(server.url).host && r.bytes > 0));
    assert.ok(!fs.readFileSync(path.join(root, 'runs', 'outbound.jsonl'), 'utf8').includes('sk-test-1'));
  } finally { await server.close(); }
});

test('H5 호환성 점검: 선언과 실제를 맞춰 보고, 사용량 선언 불일치를 짚는다', async () => {
  const server = await startMockApi();
  try {
    const h = harness(tmp());
    h.host.save({ kind: 'api', name: 'mock', endpoint: server.url, model: 'x-model' });
    const ok = await h.host.check('mock');
    assert.equal(ok.ok, true, JSON.stringify(ok.items));
    h.host.save({ kind: 'cli', name: 'nousage', command: process.execPath, args: [mockCli, 'disconnect'], capabilities: { usage: true } });
    const bad = await h.host.check('nousage');
    assert.equal(bad.ok, false);
    assert.ok(bad.items.some(i => /결과 미확인/.test(i.text)));
    assert.ok(bad.items.some(i => /사용량/.test(i.text)));
    assert.ok(h.host.list().find(p => p.name === 'mock').suggestions.some(s => /http는/.test(s)));
    assert.equal(h.host.list().find(p => p.name === 'mock').last.ok, true);
  } finally { await server.close(); }
});
