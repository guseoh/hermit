// 가짜 ACP v1 서버(Antigravity의 `agy acp`). 인사·값 바꾸기·이어 열기·복사의 모양은 agy 1.6.4에서 잰 것이다(모델 요청 없이).
// FAKE_ACP_MODE=load-only·no-reopen은 할 줄 아는 것이 적은 다른 에이전트의 모양이다(이어 붙이기·닫기·고를 값이 없다).
// 요청에 답하는 모양은 규격 v1을 따른 것으로, 실제 agy의 턴과 견주지 않았다. 받은 메시지는 FAKE_ACP_LOG에 한 줄씩 남긴다.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const mode = process.argv.find(arg => arg.startsWith('--mode='))?.slice(7) ?? process.env.FAKE_ACP_MODE ?? '';
const PAST = Number(process.argv.find(arg => arg.startsWith('--past='))?.slice(7) ?? 1); // 다른 때 만든 대화에 쌓인 요청의 수
const log = line => { if (process.env.FAKE_ACP_LOG) fs.appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify(line) + '\n'); };
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } });
const fail = (code, message) => { throw Object.assign(Error(message), { code }); };

// 모델마다 고를 수 있는 추론 수준이 다르고, 없는 모델도 있다.
const MODELS = { 'gemini-4-neon': ['low', 'medium', 'high', 'xhigh'], 'gemini-4-carbon': ['low', 'medium', 'high'], 'gemini-pro-orchestrator': null };
const plain = mode === 'load-only' || mode === 'no-reopen';
const MODES = ['default', 'accept-edits', 'auto', 'plan'];
const fresh = () => ({ model: 'gemini-4-neon', thought_level: 'high', mode: 'default' });
const select = (id, currentValue, values) => ({ id, name: id, category: id, type: 'select', currentValue, options: values.map(value => ({ value, name: value })) });
const options = values => [select('model', values.model, Object.keys(MODELS)), ...(MODELS[values.model] ? [select('thought_level', values.thought_level, MODELS[values.model])] : []), select('mode', values.mode, MODES)];
const sessions = new Map(), past = new Map(), prompts = new Map(), waiting = new Map(); // 닫아도 고른 값을 기억한다. prompts: 대화 → 하던 요청의 번호
let asks = 0, buffer = '';

log({ start: process.pid, args: process.argv.slice(2), cwd: process.cwd(), runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null, cap: process.env.HERMIT_CAP ?? null, pane: process.env.HERMIT_PANE_ID ?? null });
// 1.5.28부터 답에 번호가 붙고, 그 번호까지만 복사할 수 있다(agy의 변경 기록)
const old = mode === 'old-fork', stepOf = (id, n) => 'step-' + id.slice(0, 8) + '-' + n;
const say = (id, text, n = past.get(id)?.length ?? 0) => update(id, { sessionUpdate: 'agent_message_chunk', ...(old || plain ? {} : { messageId: stepOf(id, n) }), content: { type: 'text', text } });
function end(id, stopReason = 'end_turn') { const request = prompts.get(id); if (request === undefined) return; prompts.delete(id); send({ id: request, result: { stopReason } }); }
const made = () => '0' + randomUUID().slice(1); // 진짜 에이전트처럼, 프로세스가 바뀌어도 제가 만든 대화를 안다(known)
const known = id => { if (id.startsWith('0') && !sessions.has(id)) { sessions.set(id, fresh()); past.set(id, Array(PAST).fill('지난 요청')); } }; // 다른 때 만든 대화
const opened = id => { known(id); const value = sessions.get(id) ?? fail(-32002, 'Session not found: ' + id); return plain ? { sessionId: id } : { sessionId: id, modes: { currentModeId: value.mode, availableModes: [] }, configOptions: options(value) }; };

const TURNS = {
  답(id) { say(id, '네'); end(id); },
  일하기(id) { // 읽고, 묻고, 허락하면 고친다. 거절하면 그 도구만 실패하고 말을 잇는다
    const path = 'C:\\work\\demo\\src\\login.ts', edit = { toolCallId: 'edit-1', kind: 'edit', title: 'Edit login.ts', locations: [{ path }], content: [{ type: 'diff', path, oldText: 'if (token) {\n', newText: 'if (token && !expired(token)) {\n' }] };
    update(id, { sessionUpdate: 'tool_call', toolCallId: 'read-1', kind: 'read', title: 'Read login.ts', status: 'completed', locations: [{ path }] });
    update(id, { sessionUpdate: 'tool_call', ...edit, status: 'pending' });
    const ask = asks++;
    waiting.set(ask, { id, next(allowed) { update(id, { sessionUpdate: 'tool_call_update', toolCallId: 'edit-1', status: allowed ? 'completed' : 'failed' }); say(id, allowed ? '만료된 토큰을 막았습니다.' : '고치지 않았습니다.'); end(id); } });
    send({ id: ask, method: 'session/request_permission', params: { sessionId: id, toolCall: edit, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] } });
  },
  흐르기(id) { let left = 200; const timer = setInterval(() => { say(id, '흘러오는 답의 한 도막입니다. '); if (!--left) { clearInterval(timer); end(id); } }, 50); }, // 10초 동안 초당 20번
  멈춤() {} // 취소할 때까지 끝나지 않는다
};
const REPLY = {
  initialize({ clientCapabilities, clientInfo }) {
    if (!clientCapabilities || !clientInfo) fail(-32602, 'Invalid params');
    if (plain) return { protocolVersion: 1, agentCapabilities: { loadSession: mode === 'load-only' }, agentInfo: { name: 'fake-plain', version: '2.0' } };
    return { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { resume: {}, close: {}, load: {}, ...(mode === 'no-fork' ? {} : { fork: {} }) } }, agentInfo: { name: 'fake-v1', version: old ? '1.5.27' : '1.6.7' } };
  },
  'session/new'() { const id = made(); sessions.set(id, fresh()); return opened(id); },
  'session/fork'({ sessionId, _meta }) {
    const id = made(), at = _meta?.jetbrains?.air?.fork?.messageId;
    opened(sessionId);
    const all = past.get(sessionId) ?? [], n = at === undefined ? all.length : all.findIndex((_, i) => stepOf(sessionId, i + 1) === at) + 1;
    if (at !== undefined && !n) fail(-32602, 'Invalid params: unknown messageId ' + at);
    sessions.set(id, { ...sessions.get(sessionId) }); past.set(id, all.slice(0, n));
    return opened(id);
  },
  'session/resume': ({ sessionId }) => opened(sessionId), // 이어 붙기만 한다. 지난 글은 보내지 않는다
  'session/load'({ sessionId }) {
    const answer = opened(sessionId);
    for (const [i, text] of (past.get(sessionId) ?? []).entries()) { update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } }); say(sessionId, text + '의 답', i + 1); }
    update(sessionId, { sessionUpdate: 'usage_update', used: 1200, size: 1048576 });
    return answer;
  },
  'session/close': () => ({}),
  'session/set_config_option'({ sessionId, configId, value }) {
    const values = sessions.get(sessionId), joined = /^(.+)-(low|medium|high|xhigh)$/.exec(value);
    if (configId === 'model') {
      const model = Object.hasOwn(MODELS, value) ? value : joined?.[1];
      if (!Object.hasOwn(MODELS, model)) fail(-32602, 'Unknown model ID: ' + value);
      values.model = model;
      const level = model === value ? values.thought_level : joined[2];
      values.thought_level = MODELS[model]?.includes(level) ? level : 'medium';
    } else if (configId === 'thought_level') {
      if (!MODELS[values.model]?.includes(value)) fail(-32602, `Thinking level "${value}" is not offered for model "${values.model}"`);
      values.thought_level = value;
    } else if (configId === 'mode' && MODES.includes(value)) values.mode = value;
    else fail(-32602, 'Unknown option: ' + configId);
    update(sessionId, { sessionUpdate: 'config_option_update', configOptions: options(values) });
    return { configOptions: options(values) };
  }
};
function receive(message) {
  log(message);
  const { id, method, params } = message;
  if (method === undefined) {
    const asked = waiting.get(id), { outcome } = message.result ?? {};
    waiting.delete(id);
    if (outcome?.outcome === 'selected') asked?.next(outcome.optionId !== 'reject');
    return;
  }
  if (method === 'session/cancel') { end(params.sessionId, 'cancelled'); return; }
  if (method === 'session/prompt') {
    const { sessionId, prompt: [{ text }] } = params;
    past.set(sessionId, [...(past.get(sessionId) ?? []), text]);
    prompts.set(sessionId, id);
    (TURNS[text] ?? TURNS.답)(sessionId);
    return;
  }
  if (plain && ['session/resume', 'session/close', 'session/fork', 'session/set_config_option', ...(mode === 'no-reopen' ? ['session/load'] : [])].includes(method)) { send({ id, error: { code: -32601, message: 'Method not found: ' + method } }); return; }
  try { send({ id, result: (REPLY[method] ?? (() => fail(-32601, 'Method not found: ' + method)))(params) }); }
  catch (error) { send({ id, error: { code: error.code ?? -32603, message: error.message } }); }
}
process.stdin.setEncoding('utf8').on('data', chunk => {
  buffer += chunk;
  for (let at; (at = buffer.indexOf('\n')) >= 0;) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line.trim()) receive(JSON.parse(line)); }
});
process.stdin.on('end', () => process.exit(0));
