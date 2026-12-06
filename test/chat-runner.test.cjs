const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseClaudeStreamEvent, parseCodexJsonEvent, buildSpawnSpec } = require('../main/chat-runner.cjs');

test('parseClaudeStreamEvent: session, delta, tool_use, tool_result, done 파싱', () => {
  const sid = '11111111-2222-3333-4444-555555555555';
  const ev1 = parseClaudeStreamEvent(JSON.stringify({
    type: 'stream_event',
    session_id: sid,
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '안녕' } }
  }));
  assert.deepEqual(ev1[0], { type: 'session', sessionId: sid });
  assert.deepEqual(ev1[1], { type: 'delta', text: '안녕' });

  const ev2 = parseClaudeStreamEvent(JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Read', input: { file: 'a.js' } }] }
  }));
  assert.equal(ev2[0].type, 'tool-start');
  assert.equal(ev2[0].name, 'Read');

  const ev3 = parseClaudeStreamEvent(JSON.stringify({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok', is_error: false }] }
  }));
  assert.deepEqual(ev3[0], { type: 'tool-result', id: 'tu-1', output: 'ok', isError: false });

  const ev4 = parseClaudeStreamEvent(JSON.stringify({ type: 'result', session_id: sid, result: '완료', duration_ms: 1200 }));
  assert.equal(ev4.at(-1).type, 'done');
  assert.equal(ev4.at(-1).durationMs, 1200);
});

test('parseCodexJsonEvent & buildSpawnSpec: thread.started, item.delta, tool, resume 인자 생성', () => {
  const tid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  assert.deepEqual(parseCodexJsonEvent(JSON.stringify({ type: 'thread.started', thread_id: tid })), [{ type: 'session', sessionId: tid }]);
  assert.deepEqual(parseCodexJsonEvent(JSON.stringify({ type: 'item.delta', delta: { text: 'hello' } })), [{ type: 'delta', text: 'hello' }]);
  assert.equal(parseCodexJsonEvent(JSON.stringify({ type: 'turn.completed', thread_id: tid }))[0].type, 'done');

  const cSpec = buildSpawnSpec('claude', 'claude.exe', { prompt: 'hi', sessionId: tid, permissionMode: 'plan' });
  assert.ok(cSpec.args.includes('--resume') && cSpec.args.includes(tid) && cSpec.args.includes('plan'));

  const xSpec = buildSpawnSpec('codex', 'codex.exe', { prompt: 'hi', sessionId: tid, permissionMode: 'auto' });
  assert.ok(xSpec.args.includes('resume') && xSpec.args.includes(tid) && xSpec.args.includes('--full-auto'));
});
