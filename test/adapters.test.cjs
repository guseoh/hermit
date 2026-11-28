// AgentAdapter 레지스트리와 Google Antigravity(agy) 어댑터 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const registry = require('../main/adapters/registry.cjs');
const { AntigravitySession, parseModels } = require('../main/adapters/antigravity.cjs');

// turn/completed는 기록 파일을 쓴 뒤에 나온다. 고정 대기(수십 ms)는 디스크가 느리면 놓쳐서, 이벤트가 올 때까지 기다린다.
async function untilEvent(events, method, ms = 5000) {
  for (const started = Date.now(); Date.now() - started < ms;) {
    if (events.some(e => e.method === method)) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('레지스트리는 codex·claude·agy 3개 프로바이더를 노출하고 알 수 없는 이름은 거부한다', () => {
  assert.deepEqual(registry.listProviders().map(p => p.id), ['codex', 'claude', 'agy']);
  assert.equal(registry.isProvider('agy'), true);
  assert.equal(registry.isProvider('unknown'), false);
  assert.throws(() => registry.getProviderMeta('unknown'), /지원하지 않는 에이전트/);
});

test('agy models 출력에서 모델 ID·표시 이름과 추론 수준을 파싱한다', () => {
  const sample = [
    'Fetching available models...',
    'gemini-4-neon-high\tGemini 4 Neon (High)',
    'gemini-pro-orchestrator\tOrchestrator (Carbon)',
    'gemini-4-neon-high\tDuplicate',
    'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
    ''
  ].join('\n');
  const parsed = parseModels(sample);
  assert.equal(parsed.models.length, 3);
  assert.equal(parsed.models[0].id, 'gemini-4-neon-high');
  assert.equal(parsed.models[0].name, 'Gemini 4 Neon (High)');
  assert.deepEqual(parsed.models[0].efforts, []);
  assert.ok(parsed.models[1].efforts.includes('xhigh'));
  assert.equal(parsed.defaultModel.id, 'gemini-4-neon-high');
});

test('AntigravitySession은 stream-json 이벤트를 공용 이벤트로 정규화하고 기록을 저장한다', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-agy-'));
  const historyFile = path.join(dir, 'task-1.json');
  const events = [];
  const session = new AntigravitySession('agy.exe', dir, historyFile, { sessionId: null, items: [] }, e => events.push(e));
  // 실패해도 유휴 종료 타이머가 프로세스를 붙잡지 않게 항상 닫는다.
  t.after(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  session.turn = { id: 't1', text: 'hello', items: [{ id: 'u1', type: 'userMessage', content: [{ text: 'hello' }] }], streamText: '' };
  session.turnId = 't1';

  session.receive(null, { type: 'system', subtype: 'init', conversation_id: 'conv-123' });
  assert.equal(session.threadId, 'conv-123');
  session.receive(null, { type: 'stream_event', event: { delta: { type: 'thinking_delta', thinking: '생각 중' } } });
  session.receive(null, { type: 'stream_event', event: { delta: { type: 'text_delta', text: '답변 ' } } });
  session.receive(null, { type: 'assistant', message: { content: [
    { type: 'thinking', thinking: '생각 중' },
    { type: 'text', text: '답변 완료' },
    { type: 'tool_use', id: 'tool-1', name: 'Read', input: { path: 'a.js' } }
  ], usage: { input_tokens: 100, output_tokens: 50 } } });
  session.receive(null, { type: 'user', message: { content: [
    { type: 'tool_result', tool_use_id: 'tool-1', content: 'file body' }
  ] } });
  session.receive(null, { type: 'result', is_error: false, usage: { input_tokens: 100, output_tokens: 50 } });
  await untilEvent(events, 'turn/completed');

  assert.ok(events.some(e => e.method === 'item/reasoning/textDelta' && e.params.delta === '생각 중'));
  assert.ok(events.some(e => e.method === 'item/agentMessage/delta' && e.params.delta === '답변 '));
  assert.ok(events.some(e => e.method === 'item/completed' && e.params.item.type === 'toolUse' && e.params.item.output === 'file body'));
  assert.ok(events.some(e => e.method === 'usage/agy'));
  assert.ok(events.some(e => e.method === 'turn/completed' && e.params.turn.status === 'completed' && e.params.turn.threadId === 'conv-123'));

  const saved = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
  assert.equal(saved.sessionId, 'conv-123');
  assert.ok(saved.items.some(item => item.type === 'agentMessage' && item.text === '답변 완료'));
});

test('AntigravitySession은 agy 1.5+ 네이티브 event(init·step_update·result)를 정규화한다', async t => {
  const events = [];
  const session = new AntigravitySession('agy.exe', process.cwd(), null, { sessionId: null, items: [] }, e => events.push(e));
  t.after(() => session.close());
  session.turn = { id: 't2', text: 'hi', items: [], streamText: '' };
  session.turnId = 't2';
  session.receive(null, { event: 'init', conversation_id: 'agy-conv-99' });
  assert.equal(session.threadId, 'agy-conv-99');
  session.receive(null, { event: 'step_update', step_update: { conversation_id: 'agy-conv-99', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'HERMIT_OK' } });
  session.receive(null, { event: 'result', result: { conversation_id: 'agy-conv-99', status: 'SUCCESS', response: 'HERMIT_OK\n', usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 0 } } });
  await untilEvent(events, 'turn/completed');
  assert.ok(events.some(e => e.method === 'item/agentMessage/delta' && e.params.delta === 'HERMIT_OK'));
  assert.ok(events.some(e => e.method === 'usage/agy' && e.params.tokens.input_tokens === 100));
  assert.ok(events.some(e => e.method === 'turn/completed' && e.params.turn.status === 'completed' && e.params.turn.threadId === 'agy-conv-99'));
});

test('AntigravitySession은 도구 승인 요청을 emit하고 resolve로 응답한다', () => {
  const events = [];
  const written = [];
  const session = new AntigravitySession('agy.exe', process.cwd(), null, { sessionId: null, items: [] }, e => events.push(e));
  session.turn = { id: 't1', text: 'run', items: [], streamText: '' };
  session.turnId = 't1';
  session.write = msg => written.push(msg);

  session.receive(null, { type: 'control_request', request_id: 'req-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } } });
  assert.equal(events.at(-1).method, 'approval');
  assert.equal(events.at(-1).params.method, 'agy/approval');
  session.resolve('req-1', 'accept');
  assert.equal(written.at(-1).response.response.behavior, 'allow');
  assert.equal(session.approvals.size, 0);
  session.close();
});
