// 가짜 ACP v2 서버. 요청 글에 따라 다르게 움직인다. 받은 메시지는 FAKE_ACP_LOG에 한 줄씩 남긴다.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const mode = process.env.FAKE_ACP_MODE ?? '';
const log = line => { if (process.env.FAKE_ACP_LOG) fs.appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify(line) + '\n'); };
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } });
const state = (sessionId, value, extra = {}) => { working[value === 'running' ? 'add' : 'delete'](sessionId); return update(sessionId, { sessionUpdate: 'state_update', state: value, background: [], ...extra }); };
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', messageId: 'm' + ++serial, content: { type: 'text', text } });
const options = values => ['mode', 'model'].map(id => ({ configId: id, name: id, type: 'select', currentValue: values[id], options: ['read-only', 'agent', 'a', 'b'].map(value => ({ value, name: value })) }));
const stubborn = new Set(), asked = new Map(), forked = new Map(), folders = new Map(), // asked: 대화 → 마지막 요청의 글, forked: 복사본 → 복사할 때 답하지 못한 요청
  sessions = new Map(), waiting = new Map(), working = new Set(), after = new Map(); // after: 허락하면 이어서 할 일
let serial = 0, asks = 0, buffer = '';

log({ start: process.pid, runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null, codex: process.env.CODEX_PATH ?? null, cwd: process.cwd(), cap: process.env.HERMIT_CAP ?? null, config: process.env.CODEX_CONFIG ?? null });
if (mode === 'die-at-start') { process.stderr.write('설정 파일을 읽지 못했습니다\n'); process.exit(3); }
if (mode === 'stubborn') { // 닫아도 끝나지 않고, 자식까지 둔 서버
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', windowsHide: true });
  log({ child: child.pid });
  setInterval(() => {}, 1000);
}

const TURNS = {
  답(id) { say(id, '네'); state(id, 'idle', { stopReason: 'end_turn' }); },
  줄(id) { say(id, '앞\u2028뒤'); state(id, 'idle', { stopReason: 'end_turn' }); },
  묻기(id) { state(id, 'requires_action'); const ask = asks++; waiting.set(ask, id); send({ id: ask, method: 'session/request_permission', params: { sessionId: id, title: 'Run command?', description: '확인', subject: { type: 'tool_call', toolCall: { toolCallId: 't' + ask, kind: 'execute', title: 'git status', rawInput: { command: 'git status', cwd: 'C:\\work' } } }, options: [{ optionId: 'allow_once', name: 'Yes', kind: 'allow_once' }, { optionId: 'cancel', name: 'No', kind: 'reject_once' }] } }); },
  위험(id) { state(id, 'requires_action'); const ask = asks++; waiting.set(ask, id); send({ id: ask, method: 'session/request_permission', params: { sessionId: id, title: 'Run command?', description: '확인', subject: { type: 'tool_call', toolCall: { toolCallId: 't' + ask, kind: 'execute', title: 'git push --force', rawInput: { command: 'git push --force', cwd: 'C:\\work' } } }, options: [{ optionId: 'allow_once', name: 'Yes', kind: 'allow_once' }, { optionId: 'cancel', name: 'No', kind: 'reject_once' }] } }); },
  위험셋(id) { state(id, 'requires_action'); const ask = asks++; waiting.set(ask, id); send({ id: ask, method: 'session/request_permission', params: { sessionId: id, title: 'Run command?', description: '확인', subject: { type: 'tool_call', toolCall: { toolCallId: 't' + ask, kind: 'execute', title: 'rm -rf build && git push --force origin main && npm publish', rawInput: { command: 'rm -rf build && git push --force origin main && npm publish', cwd: 'C:\\work' } } }, options: [{ optionId: 'allow_once', name: 'Yes', kind: 'allow_once' }, { optionId: 'cancel', name: 'No', kind: 'reject_once' }] } }); },
  멈춰묻기(id) { // 답할 때까지 멈추는 질문
    state(id, 'requires_action'); const ask = asks++; waiting.set(ask, id);
    send({ id: ask, method: 'elicitation/create', params: { sessionId: id, mode: 'form', message: '어느 쪽으로 할까요?', requestedSchema: { type: 'object', required: ['pick'], properties: { pick: { type: 'string', title: '고르기', oneOf: [{ const: '가', title: '가' }, { const: '나', title: '나' }] } } } } });
  },
  일하기(id) { // 읽고, 물어보고 돌리고(실패), 고치고, 답한다. 진짜 Codex를 녹화한 것(fixtures/conversation)과 같은 모양이다
    const cwd = 'C:\\work\\demo', call = (toolCallId, more) => update(id, { sessionUpdate: 'tool_call_update', toolCallId, ...more });
    const command = '"pwsh.exe" -Command \'npm test\'', rawInput = { command, cwd }, run = 'run' + ++serial, edit = 'edit' + serial;
    say(id, '먼저 살펴봅니다.');
    for (const [name, kind, title] of [['a', 'read', 'Read login.ts'], ['b', 'read', 'Read session.ts'], ['c', 'search', "Search 'token'"]]) call(name + serial, { kind, title, status: 'completed', ...(kind === 'read' ? { locations: [{ path: cwd + '\\src\\' + title.slice(5) }] } : {}) });
    update(id, { sessionUpdate: 'terminal_update', terminalId: run, command, cwd });
    call(run, { kind: 'execute', title: 'npm test', status: 'in_progress', rawInput, content: [{ type: 'terminal', terminalId: run }] });
    state(id, 'requires_action');
    const ask = asks++; waiting.set(ask, id);
    send({ id: ask, method: 'session/request_permission', params: { sessionId: id, title: 'Run command?', description: '고치기 전에 시험을 돌려 봅니다', subject: { type: 'tool_call', toolCall: { toolCallId: run, title: 'npm test', rawInput, kind: 'execute' } },
      options: [{ optionId: 'allow_once', name: 'Yes, proceed', kind: 'allow_once' }, { optionId: 'accept_execpolicy_amendment', name: "Yes, and don't ask again for commands that start with `npm test`", kind: 'allow_always' }, { optionId: 'cancel', name: 'No, and tell Codex what to do differently', kind: 'reject_once' }] } });
    after.set(ask, () => {
      state(id, 'running');
      update(id, { sessionUpdate: 'terminal_output_chunk', terminalId: run, data: Buffer.from('1 failing\n  만료된 토큰을 받아들임\n').toString('base64') });
      update(id, { sessionUpdate: 'terminal_update', terminalId: run, exitStatus: { exitCode: 1, signal: null } });
      call(run, { status: 'failed' });
      const path = cwd + '\\src\\login.ts', rows = Array.from({ length: 20 }, (_, i) => '+  const line' + i + ' = ' + i + ';').join('\n');
      call(edit, { kind: 'edit', title: 'Editing files', status: 'completed', locations: [{ path }], content: [{ type: 'diff', changes: [{ operation: 'modify', path }], patch: { format: 'git_patch', text: 'diff --git a/login.ts b/login.ts\n--- a/login.ts\n+++ b/login.ts\n@@ -1,2 +1,22 @@\n-if (token) {\n+if (token && !expired(token)) {\n' + rows + '\n }\n' } }] });
      say(id, '만료된 토큰을 막았습니다.\n\n- `login.ts`를 고쳤습니다.\n- 시험은 아직 다시 돌리지 않았습니다.');
      state(id, 'idle', { stopReason: 'end_turn' });
    });
  },
  고치기(id) { // 할 일을 적고, 시험을 돌리고, 작업 폴더의 note.txt를 정말로 고친다. 끼워 넣은 글을 받으면 할 일을 남긴 채 끝난다
    const file = require('node:path').join(folders.get(id), 'note.txt'), run = 'run' + ++serial, call = (toolCallId, more) => update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', ...more });
    const todo = ['completed', 'in_progress', 'pending'].map((status, i) => ({ content: ['원인 찾기', '글자 고치기', '시험 더하기'][i], priority: 'medium', status }));
    update(id, { sessionUpdate: 'plan_update', plan: { type: 'items', planId: 'codex-structured-plan', entries: todo } });
    call(run, { kind: 'execute', title: 'npm test', status: 'in_progress', rawInput: { command: 'npm test' }, content: [{ type: 'terminal', terminalId: run }] });
    update(id, { sessionUpdate: 'terminal_update', terminalId: run, command: 'npm test', exitStatus: { exitCode: 0, signal: null } });
    call(run, {});
    fs.writeFileSync(file, '고친 글\n');
    call('edit' + serial, { kind: 'edit', title: 'Editing files', locations: [{ path: file }], content: [{ type: 'diff', path: file, oldText: '처음 글\n', newText: '고친 글\n' }] });
    update(id, { sessionUpdate: 'usage_update', used: 98192, size: 258400 });
  },
  나중에묻기(id) { setTimeout(() => TURNS.묻기(id), 400); },
  거두기(id) { TURNS.묻기(id); const ask = asks - 1; setTimeout(() => { waiting.delete(ask); send({ method: '$/cancel_request', params: { requestId: ask } }); TURNS.답(id); }, 20); },
  질문(id) { // 멈추지 않는 질문. 요청은 끝나고, 답하면 스스로 새 턴을 연다
    const ask = asks++, codex = extra => ({ codex: { isSecret: false, ...extra } }); waiting.set(ask, id);
    send({ id: ask, method: 'elicitation/create', params: { sessionId: id, mode: 'form', message: '어느 쪽?', _meta: { codex: { delivery: 'async' } }, requestedSchema: { type: 'object', required: ['pick'], properties: {
      pick: { type: 'string', title: '어느 쪽?', oneOf: [{ const: '가', title: '가' }, { const: '나', title: '나' }], _meta: codex() }, key: { type: 'string', title: '열쇠', _meta: codex({ isSecret: true }) }, note: { type: 'string', title: '덧붙임', _meta: codex() } } } } });
    TURNS.답(id);
  },
  큰답(id) { say(id, 'x'.repeat(3 * 1024 * 1024)); state(id, 'idle', { stopReason: 'end_turn' }); },
  한도(id) { const message = 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 11:59 PM.'; say(id, message); state(id, 'idle', { stopReason: 'error', error: { code: -32003, message } }); },
  길다(id) { state(id, 'idle', { stopReason: 'error', error: { code: -32603, message: 'Codex turn failed.', data: { message: 'Codex turn failed.', codexErrorInfo: 'contextWindowExceeded' } } }); },
  로그인(id) { state(id, 'idle', { stopReason: 'error', error: { code: -32000, message: 'Authentication required' } }); },
  실패(id) { state(id, 'idle', { stopReason: 'error', error: { code: -32603, message: '서버가 답하지 않습니다' } }); },
  죽기(id) { say(id, '하다가'); setTimeout(() => process.exit(9), 20); },
  안멈춤(id) { stubborn.add(id); TURNS.고치기(id); }, // 취소에 답하지 않는다. 닫아 달라면 말없이 닫힌다
  멈춤() {}, // 끼워 넣은 글을 받으면 그것에 답하고 끝난다
  뒤에서(id) { say(id, '돌려 뒀습니다'); state(id, 'idle', { stopReason: 'end_turn', background: [{ type: 'terminal', terminalId: 'x' }] }); },
  모르는요청(id) { send({ id: 'x1', method: 'fs/read_text_file', params: { sessionId: id, path: 'a' } }); TURNS.답(id); }
};
const REPLY = {
  initialize: () => ({ protocolVersion: mode === 'old' ? 1 : 2, info: { name: 'fake', version: '1' }, capabilities: { session: { prompt: { image: {} }, ...(mode === 'no-fork' ? {} : { fork: {} }) } }, _meta: { steering: { supported: mode !== 'no-steer' } } }),
  'session/new'({ cwd } = {}) { const id = randomUUID(); folders.set(id, cwd); sessions.set(id, { mode: 'read-only', model: 'a' }); update(id, { sessionUpdate: 'session_info_update', title: '먼저 온 제목' }); return { sessionId: id, configOptions: options(sessions.get(id)) }; },
  'session/fork'({ sessionId, cwd }) { // 원래 대화는 건드리지 않는다. 하던 요청은 글만 담긴다
    if (sessionId === 'gone') throw Object.assign(Error('Session not found: gone'), { code: -32002 });
    const id = randomUUID();
    folders.set(id, cwd); sessions.set(id, { mode: 'read-only', model: 'a' });
    if (working.has(sessionId) || [...waiting.values()].includes(sessionId)) forked.set(id, asked.get(sessionId));
    return { sessionId: id, configOptions: options(sessions.get(id)) };
  },
  'session/resume'({ sessionId, cwd, replayFrom }) {
    // 실패하면 서버가 내려가고 다음에는 새로 뜨므로 몇 번째인지는 기록에서 센다.
    if (mode === 'read-fails-once' && fs.readFileSync(process.env.FAKE_ACP_LOG, 'utf8').split('"session/resume"').length === 2) throw Object.assign(Error('읽지 못함'), { code: -32603 });
    folders.set(sessionId, cwd);
    if (sessionId === 'gone') throw Object.assign(Error('Session not found: gone'), { code: -32002 });
    if (sessionId === 'held') throw Object.assign(Error('Invalid request: This Codex session is in use by another Codex client'), { code: -32600, data: { reason: 'thread_active_writer' } });
    sessions.set(sessionId, { mode: 'read-only', model: 'a' });
    if (replayFrom) { update(sessionId, { sessionUpdate: 'user_message_chunk', messageId: 'u1', content: { type: 'text', text: '지난 요청' } }); say(sessionId, '지난 답'); if (forked.has(sessionId)) update(sessionId, { sessionUpdate: 'user_message_chunk', messageId: 'u2', content: { type: 'text', text: forked.get(sessionId) } }); }
    state(sessionId, 'idle');
    return { configOptions: options(sessions.get(sessionId)) };
  },
  'session/set_config_option'({ sessionId, configId, value }) { const values = sessions.get(sessionId); if (mode !== 'deaf') values[configId] = value; return { configOptions: options(values) }; },
  '_session/steering'({ sessionId, prompt, _meta }) {
    const text = prompt[0].text;
    if (text === '못넣기') return { outcome: 'failed' };
    if (!working.has(sessionId)) return _meta?.steering?.idleBehavior === 'promptRequired' ? { outcome: 'promptRequired', reason: 'noRunningTurn' } : { outcome: 'startedNewTurn' };
    setTimeout(() => { say(sessionId, '받음: ' + text); state(sessionId, 'idle', { stopReason: 'end_turn' }); }, 20);
    return { outcome: 'injected' };
  },
  'session/close'({ sessionId }) { if (mode === 'close-fails' || mode === 'hung') throw Object.assign(Error('닫지 못함'), { code: -32603 }); sessions.delete(sessionId); return {}; }
};
function receive(message) {
  log(message);
  const { id, method, params } = message;
  if (method === 'session/cancel') return mode === 'hung' || stubborn.has(params.sessionId) ? undefined : state(params.sessionId, 'idle', { stopReason: 'cancelled' });
  if (method === undefined) {
    const session = waiting.get(id), { action, outcome } = message.result ?? {}; waiting.delete(id);
    if (!session) return;
    if (action === 'accept') { state(session, 'running'); return TURNS.답(session); }
    const next = after.get(id); after.delete(id);
    if (next && outcome?.outcome === 'selected' && outcome.optionId !== 'cancel') return next();
    if (outcome?.outcome === 'selected') return outcome.optionId === 'cancel' ? state(session, 'idle', { stopReason: 'cancelled' }) : TURNS.답(session); // Codex: 거절하면 요청 전체가 끝난다
    return;
  }
  if (method === 'session/prompt') {
    const text = params.prompt[0].text;
    if (text === '거부') return send({ id, error: { code: -32000, message: 'Authentication required' } });
    asked.set(params.sessionId, text);
    state(params.sessionId, 'running'); send({ id, result: { messageId: 'u' + id } });
    return (TURNS[text] ?? TURNS.답)(params.sessionId);
  }
  try { send({ id, result: REPLY[method](params) }); } catch (error) { send({ id, error: { code: error.code ?? -32603, message: error.message, data: error.data } }); }
}
process.stdin.setEncoding('utf8').on('data', chunk => {
  buffer += chunk;
  for (let at; (at = buffer.indexOf('\n')) >= 0;) { const line = buffer.slice(0, at); buffer = buffer.slice(at + 1); if (line.trim()) receive(JSON.parse(line)); }
});
process.stdin.on('end', () => { if (mode !== 'stubborn') process.exit(0); });
