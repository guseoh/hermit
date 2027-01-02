// 대화 사건 규칙(명세 6절 B-1). 자료는 진짜 Codex와 ACP 어댑터를 가짜 모델로 돌려 녹화한 것이다(개인 경로와 번호는 지웠다).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const load = Promise.all([import('../renderer/core/conversation-events.mjs'), import('../renderer/core/acp-events.mjs')]).then(([a, b]) => ({ ...a, ...b }));
const record = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'conversation', `codex-${name}.json`), 'utf8'));
// 어댑터는 ACP v1과 v2를 다 받는다. 같은 상황을 두 판으로 녹화해, 화면이 보는 결과가 같은지 본다.
const both = (title, run) => { for (const v of ['', 'v2-']) test(title + (v ? ' (v2)' : ' (v1)'), () => run(v)); };
// until: 이 줄까지만 접는다(그 순간의 화면을 본다).
async function play(name, until = () => false) {
  const core = await load, { acp, messages } = record(name), read = core.createAcpReader(1, acp);
  let state = core.emptyConversation(1);
  for (const line of messages) {
    for (const event of read(line.message, { out: line.out, at: line.at })) state = core.fold(state, event);
    if (until(line, state)) break;
  }
  return { ...core, read, state, now: core.conversationState(state) };
}
const tools = state => state.items.filter(item => item.type === 'tool');
const texts = state => state.items.filter(item => item.type === 'agent').map(item => item.text);

both('평범한 작업: 명령·파일·답이 차례로 남고, 요청이 끝나야 완료다', async v => {
  const { state, now, turnFiles } = await play(v + 'work');
  assert.equal(now.state, 'done');
  assert.equal(state.title, '시험 대화');
  assert.deepEqual(tools(state).map(t => [t.kind, t.title, t.status, t.exitCode ?? null]), [
    ['execute', 'Get-ChildItem -Name', 'done', 0], ['edit', 'Editing files', 'done', null], ['edit', 'Editing files', 'done', null],
    ['execute', 'node -p 1+1', 'done', 0], ['execute', 'exit 3', 'failed', 3]]);
  assert.equal(tools(state)[3].output, '2\n');
  assert.deepEqual(texts(state), ['먼저 봅니다.', '다 했습니다.']);
  assert.deepEqual(state.usage, { used: 1240, size: 258400 });
  assert.deepEqual(state.unknown, {});
  // 새로 만든 파일을 또 고쳐도 이 요청에서는 새 파일이다. 명령이 바꾼 파일은 알 수 없다고 남긴다.
  const { files, mayMiss } = turnFiles(state);
  assert.deepEqual([files.map(f => [f.path, f.change, f.diffs.length]), mayMiss], [[['C:\\work\\demo\\note.txt', 'add', 2]], true]);
  if (v) assert.match(files[0].diffs[1].patch, /-hello\n\+HELLO/);
  else assert.deepEqual([files[0].diffs[0].before, files[0].diffs[1].after], [null, 'HELLO\nworld\n']);
});

both('승인을 기다리는 동안: 원문과 선택지를 알고, 변경 승인은 앞서 온 도구에서 내용을 찾는다', async v => {
  const command = await play(v + 'work', line => line.message.method === 'session/request_permission');
  assert.equal(command.now.state, 'approval');
  assert.deepEqual(command.now.ask.options.map(o => [o.allow, o.scope]), [[true, 'once'], [true, 'rule'], [false, 'once']]);
  assert.equal(command.now.ask.options[2].ends, true, 'Codex는 거절하면 요청 전체가 끝난다');
  const detail = command.askDetail(command.state, command.now.ask);
  assert.equal(detail.text, `"pwsh.exe" -Command 'Get-ChildItem -Name'`);
  assert.deepEqual([detail.complete, detail.danger], [true, '']);
  const edit = await play(v + 'work', (line, state) => state.asks.length === 2);
  const files = edit.askDetail(edit.state, edit.now.ask);
  assert.deepEqual([files.complete, files.files, files.diffs.length], [true, ['C:\\work\\demo\\note.txt'], 1]);
  assert.equal(edit.now.ask.options[1].scope, 'session');
  assert.deepEqual(edit.turnFiles(edit.state).files, [], '허락하기 전의 변경은 바뀐 파일이 아니다');
});

test('무엇을 허락하는지 모르면 다 안다고 하지 않는다', async () => {
  const { emptyConversation, foldAll, askDetail } = await load;
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ' }, { type: 'approval', askId: '1:0', toolId: 't', title: 'Edit files', files: ['a.txt'], options: [] }]);
  const detail = askDetail(state, state.asks[0]);
  assert.deepEqual([detail.complete, detail.review], [false, true]);
  assert.match(detail.problem, /변경 내용/);
  const push = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ' }, { type: 'approval', askId: '1:0', title: 'git', command: 'git push --force', options: [] }]);
  assert.match(askDetail(push, push.asks[0]).danger, /원격 이력/);
});

both('거절: 도구는 실패가 아니라 거절이고, 요청은 거절 때문에 멈춘 것이다', async v => {
  const { state, now } = await play(v + 'deny');
  assert.equal(tools(state)[0].status, 'denied');
  assert.equal(now.state, 'aborted');
  assert.deepEqual(state.turn.end, { reason: 'cancelled', by: 'denied' });
  assert.equal(state.asks[0].reason, v ? '버전을 확인합니다' : '', '승인의 이유는 v2에서만 온다');
});

both('취소: 열려 있던 승인은 만료되고, 뒤늦은 답은 허락으로도 거절로도 남지 않는다', async v => {
  const { state, now } = await play(v + 'cancel');
  assert.deepEqual([state.asks[0].status, state.asks[0].choice], ['expired', null]);
  assert.equal(tools(state)[0].status, 'stopped');
  assert.deepEqual([now.state, state.turn.end.by], ['aborted', 'user']);
});

test('CLI가 죽음: 이미 거둔 승인에 허락을 보내도 허락한 것이 되지 않고, 끊김으로 남는다', async () => {
  const { state, now, answerProblem } = await play('crash');
  assert.deepEqual([state.asks[0].status, state.asks[0].choice], ['expired', null]);
  assert.equal(tools(state)[0].status, 'stopped');
  assert.equal(now.state, 'disconnected');
  assert.equal(answerProblem(state, state.asks[0].id, { optionId: 'allow_once' }), 'expired');
  const running = await play('v2-crash');
  assert.deepEqual([running.now.state, tools(running.state)[0].status], ['disconnected', 'failed']);
});

both('질문: 멈추지 않는 질문은 작업 중으로 두되 답할 것으로 알리고, 글로 되풀이하지 않는다', async v => {
  const asked = await play(v + 'ask', line => line.message.method === 'elicitation/create');
  assert.equal(asked.now.state, 'working');
  assert.deepEqual([asked.now.ask.kind, asked.now.ask.blocking], ['question', false]);
  assert.deepEqual(asked.now.ask.fields.map(f => [f.id, f.kind, f.label, f.options?.map(o => o.value) ?? null]), [
    ['question_0', 'choice', '어느 쪽으로 할까요?', ['가', '나', 'None of the above']], ['question_0_note', 'text', 'Additional answer or note', null]]);
  assert.equal(asked.now.ask.fields[1].noteFor, 'question_0');
  assert.deepEqual(texts(asked.state), []);
  const { state } = await play(v + 'ask');
  assert.deepEqual([state.asks[0].status, state.asks[0].choice.content.question_0], ['answered', '나']);
  assert.equal(tools(state)[0].status, 'stopped', '끝을 듣지 못한 도구를 완료로 두지 않는다');
});

test('끝난 뒤의 답: 그때까지 입력 대기이고, 답하면 에이전트가 스스로 연 턴이 된다', async () => {
  const waiting = await play('ask-late', (line, state) => state.turn?.end);
  assert.equal(waiting.now.state, 'input');
  const { state, now, fold } = await play('ask-late');
  assert.deepEqual([now.state, state.turn.by, state.turn.n], ['working', 'agent', 2]);
  // 스스로 연 턴에는 끝난 까닭이 오지 않는다. 쉬는 것은 알아도 '완료'라고 하지 않는다.
  const rest = fold(state, { type: 'activity', active: false, generation: 1 });
  assert.equal((await load).conversationState(rest).state, 'idle');
  // v2는 스스로 연 턴에도 끝난 까닭을 보낸다.
  const told = await play('v2-ask-late');
  assert.deepEqual([told.now.state, told.state.turn.by, told.state.turn.n], ['done', 'agent', 2]);
  assert.equal((await play('v2-ask-late', (line, state) => state.turn?.end)).now.state, 'input');
});

both('계획: 글과 승인이 따로 오고, 승인하면 같은 요청이 이어진다', async v => {
  const review = await play(v + 'plan', line => line.message.method === 'session/request_permission');
  assert.equal(review.now.state, 'approval', '에이전트가 쉰다고 알려도 우리 요청은 아직 열려 있다');
  assert.match(review.now.ask.plan, /로그인 고치기/);
  assert.match(review.state.plan.text, /토큰 갱신/);
  const { state, now } = await play(v + 'plan');
  assert.equal(now.state, 'done');
  assert.equal(tools(state).length, 0, '계획 승인의 결과를 도구로 그리지 않는다');
  const { fold } = await load;
  const items = fold(state, { type: 'plan', planId: 'p', entries: [{ text: '가', status: 'completed' }], generation: 1 });
  assert.deepEqual(items.plan, { id: 'p', turn: state.turn.n, text: '', entries: [{ text: '가', status: 'completed' }] }, '어느 요청에서 적은 할 일인지 남긴다');
  assert.equal(fold(items, { type: 'plan', planId: 'p', removed: true, generation: 1 }).plan, null);
});

test('끼어들기: 받아들였을 때만 보냈다고 한다', async () => {
  const { state } = await play('steer');
  assert.deepEqual(state.items.filter(i => i.type === 'user').map(i => [i.text, i.steer ?? null]), [['시험', null], ['이것도 해줘', 'sent']]);
  const sending = await play('steer', line => line.message.method === '_session/steering');
  assert.equal(sending.state.items.at(-1).steer, 'sending');
  assert.deepEqual((await play('v2-steer')).state.items.filter(i => i.type === 'user').map(i => [i.text, i.steer ?? null]), [['시험', null], ['이것도 해줘', 'sent']]);
  for (const message of [{ id: 4, result: { outcome: 'promptRequired' } }, { id: 4, error: { code: -32603, message: 'x' } }]) {
    let next = (await play('steer', line => line.message.method === '_session/steering'));
    let after = next.state;
    for (const event of next.read(message, {})) after = next.fold(after, event);
    assert.equal(after.items.at(-1).steer, 'failed');
  }
});

both('한도와 로그인: 까닭을 가리고, 같은 글을 답처럼 한 번 더 그리지 않는다', async v => {
  const limit = await play(v + 'limit');
  assert.deepEqual([limit.now.state, limit.state.turn.end.reason], ['failed', 'limit']);
  assert.match(limit.now.detail, /usage limit/);
  assert.deepEqual(texts(limit.state), []);
  assert.equal((await play(v + 'auth')).now.state, 'auth');
});

test('끼워 넣는 중에 끊기면 들어갔는지 모르는 것이다. 앞 턴이 어떻게 끝났는지는 새 턴이 열려도 남는다', async () => {
  const { emptyConversation, foldAll } = await load;
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ', at: 10 }, { type: 'accepted', promptId: 1 }, { type: 'idle', reason: 'end', at: 20 },
    { type: 'activity', active: true, at: 30 }, { type: 'activity', active: false, at: 40 }, { type: 'prompt', promptId: 2, text: 'ㄴ', at: 50 }, { type: 'steer', steerId: 3, text: 'ㄷ', at: 60 }]);
  assert.deepEqual(state.before.map(turn => [turn.n, turn.by, turn.startedAt, turn.endedAt, turn.end.reason]), [[1, 'user', 10, 20, 'end'], [2, 'agent', 30, 40, 'rest']]);
  assert.deepEqual([state.turn.n, state.items.at(-1).steer], [3, 'sending']);
  const lost = foldAll(state, [{ type: 'link', status: 'lost', at: 70 }]);
  assert.deepEqual([lost.items.at(-1).steer, lost.turn.end.reason], ['unknown', 'lost']);
});

test('한 요청에 답은 한 번만, 있는 선택지로만', async () => {
  const { state, fold, answerProblem } = await play('work', line => line.message.method === 'session/request_permission');
  const id = state.asks[0].id;
  assert.equal(id, '1:0', '번호는 연결마다 0부터 다시 시작하므로 연결 번호를 붙인다');
  assert.equal(answerProblem(state, 'x', { optionId: 'allow_once' }), 'missing');
  assert.equal(answerProblem(state, id, { optionId: 'nope' }), 'choice');
  assert.equal(answerProblem(state, id, { optionId: 'allow_once' }), '');
  const once = fold(state, { type: 'answer', askId: id, choice: { optionId: 'allow_once' }, generation: 1 });
  assert.equal(answerProblem(once, id, { optionId: 'cancel' }), 'answered');
  const twice = fold(once, { type: 'answer', askId: id, choice: { optionId: 'cancel' }, generation: 1 });
  assert.equal(twice, once);
});

test('질문의 답: 빈 필수 칸과 없는 선택지는 막고, 비밀 값은 남기지 않는다', async () => {
  const { emptyConversation, foldAll, fold, answerProblem } = await load;
  const fields = [{ id: 'a', kind: 'choice', label: 'ㄱ', required: true, options: [{ value: '1', label: '1' }] }, { id: 'b', kind: 'multi', label: 'ㄴ', options: [{ value: 'x', label: 'x' }] }, { id: 'c', kind: 'text', label: 'ㄷ', secret: true }];
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ' }, { type: 'question', askId: '1:0', message: 'ㄱ', fields, blocking: true }]);
  const accept = content => ({ action: 'accept', content });
  assert.equal(answerProblem(state, '1:0', accept({})), 'required');
  assert.equal(answerProblem(state, '1:0', accept({ a: '2' })), 'choice');
  assert.equal(answerProblem(state, '1:0', accept({ a: '1', b: ['y'] })), 'choice');
  assert.equal(answerProblem(state, '1:0', accept({ a: '1', b: ['x'], c: 'pw' })), '');
  assert.equal(answerProblem(state, '1:0', { action: 'decline' }), '');
  assert.equal(answerProblem(state, '1:0', { action: 'maybe' }), 'choice');
  const done = fold(state, { type: 'answer', askId: '1:0', choice: accept({ a: '1', c: 'pw' }) });
  assert.doesNotMatch(JSON.stringify(done), /pw/);
});

test('끊김: 열린 요청은 만료, 도구는 멈춤이고, 지난 연결의 사건은 버린다', async () => {
  const { state, fold, conversationState } = await play('work', line => line.message.method === 'session/request_permission');
  const lost = fold(state, { type: 'link', status: 'lost', generation: 1 });
  assert.equal(conversationState(lost).state, 'disconnected');
  assert.deepEqual([lost.asks[0].status, tools(lost)[0].status], ['expired', 'stopped']);
  const late = [{ type: 'done', promptId: 3, reason: 'end' }, { type: 'delta', text: '늦은 글' }, { type: 'answer', askId: '1:0', choice: { optionId: 'allow_once' } }];
  for (const event of late) assert.equal(fold(lost, { ...event, generation: 1 }), lost, event.type);
  assert.equal(fold(lost, { type: 'link', status: 'on', generation: 1 }), lost, '같은 번호로 다시 붙으면 지난 사건을 가릴 수 없다');
  const again = fold(lost, { type: 'link', status: 'on', generation: 2 });
  assert.deepEqual([again.link, again.generation], ['on', 2]);
  for (const event of late) assert.equal(fold(again, { ...event, generation: 1 }), again, event.type);
  assert.equal(fold(again, { type: 'link', status: 'lost', generation: 1 }), again);
  // 쉬는 동안 내린 연결은 끊김이 아니다.
  const rest = (await play('work')).state;
  assert.equal(conversationState(fold(rest, { type: 'link', status: 'off', generation: 1 })).state, 'done');
});

test('늦게 온 앞 요청의 끝은 새 요청을 끝내지 않고, 끝난 도구는 되살아나지 않는다', async () => {
  const { emptyConversation, foldAll, conversationState } = await load;
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: '하나' }, { type: 'tool', toolId: 't', kind: 'execute', status: 'running' }, { type: 'done', promptId: 1, reason: 'end' },
    { type: 'prompt', promptId: 2, text: '둘' }, { type: 'done', promptId: 1, reason: 'end' }]);
  assert.equal(conversationState(state).state, 'working');
  const late = foldAll(state, [{ type: 'tool', toolId: 't', status: 'failed', exitCode: 1 }, { type: 'tool', toolId: 't', status: 'running' }]);
  assert.equal(tools(late)[0].status, 'failed', '멈춤으로 둔 도구는 늦게 온 결과로 바로잡는다');
  assert.equal(conversationState(late).state, 'working');
});

test('모르는 사건과 모르는 끝: 세어 두고, 완료로 바꾸지 않는다', async () => {
  const { createAcpReader, emptyConversation, foldAll, conversationState } = await load, read = createAcpReader(1);
  const update = (update, method = 'session/update') => read({ method, params: { sessionId: 's', update } }, {});
  let state = foldAll(emptyConversation(1), read({ id: 1, method: 'session/prompt', params: { prompt: [{ type: 'text', text: 'ㄱ' }] } }, { out: true }));
  state = foldAll(state, [...update({ sessionUpdate: 'brand_new' }), ...update({ sessionUpdate: 'brand_new' }), ...update(undefined, 'other/thing')]);
  assert.deepEqual(state.unknown, { brand_new: 2, 'other/thing': 1 });
  assert.equal(foldAll(state, [{ type: '__proto__' }, null, { type: 'constructor' }]).turn, state.turn);
  for (const [result, expected] of [[{ stopReason: 'something' }, 'unconfirmed'], [{}, 'unconfirmed'], [{ stopReason: 'max_tokens' }, 'blocked'], [{ stopReason: 'refusal' }, 'blocked']]) {
    const next = createAcpReader(1);
    next({ id: 1, method: 'session/prompt', params: {} }, { out: true });
    assert.equal(conversationState(foldAll(state, next({ id: 1, result }))).state, expected, JSON.stringify(result));
  }
  // 답을 모르는 요청은 화면에 올리지 않고, 모르는 것으로 센다.
  assert.equal(foldAll(state, read({ id: 7, method: 'fs/read_text_file', params: {} }, {})).asks.length, 0);
});

test('긴 출력은 뒤쪽만 남기고 잘렸다고 적는다', async () => {
  const { emptyConversation, foldAll } = await load;
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ' }, { type: 'tool', toolId: 't', kind: 'execute', status: 'running' }, ...Array.from({ length: 60 }, (_, i) => ({ type: 'tool', toolId: 't', append: `${i}:` + 'x'.repeat(1000) + '\n' }))]);
  const [tool] = tools(state);
  assert.ok(tool.output.length <= 40000 && tool.output.endsWith('x\n'));
  assert.equal(tool.cut, true);
});

test('같은 자료를 다시 접어도 결과가 같고, 앞 상태를 바꾸지 않는다', async () => {
  const freeze = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze); } return value; };
  const { createAcpReader, emptyConversation, fold } = await load;
  for (const name of ['work', 'ask', 'ask-late', 'deny', 'steer', 'cancel', 'plan', 'limit', 'auth', 'crash'].flatMap(name => [name, 'v2-' + name])) {
    const { acp, messages } = record(name), read = createAcpReader(1, acp); let state = freeze(emptyConversation(1));
    for (const line of messages) for (const event of read(line.message, { out: line.out, at: line.at })) state = freeze(fold(state, event));
    assert.deepEqual(state, (await play(name)).state, name);
    assert.deepEqual(state.unknown, {}, name + ': 녹화한 메시지를 모두 안다');
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state, name + ': 그대로 옮길 수 있는 값이어야 한다');
  }
});

test('v2: 보내자마자 온 앞 턴의 쉼은 새 요청을 끝내지 않는다', async () => {
  const { emptyConversation, foldAll, conversationState } = await load;
  const sent = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ' }, { type: 'idle', reason: 'end' }]);
  assert.equal(conversationState(sent).state, 'working');
  assert.equal(conversationState(foldAll(sent, [{ type: 'activity', active: true }, { type: 'idle', reason: 'end' }])).state, 'done');
  assert.equal(conversationState(foldAll(sent, [{ type: 'accepted', promptId: 1 }, { type: 'idle', reason: 'unknown' }])).state, 'unconfirmed');
});

test('v2 출력: 글자가 조각 사이에서 잘려도 깨지지 않고, 터미널 번호로 도구를 찾는다', async () => {
  const { createAcpReader, emptyConversation, foldAll } = await load, read = createAcpReader(1, 2);
  const update = update => read({ method: 'session/update', params: { sessionId: 's', update } }), bytes = Buffer.from('한글\r\n끝');
  const chunk = data => update({ sessionUpdate: 'terminal_output_chunk', terminalId: 'term', data: data.toString('base64') });
  const state = foldAll(emptyConversation(1), [...update({ sessionUpdate: 'tool_call_update', toolCallId: 't', kind: 'execute', status: 'in_progress', content: [{ type: 'terminal', terminalId: 'term' }] }),
    ...chunk(bytes.subarray(0, 2)), ...chunk(bytes.subarray(2, 7)), ...chunk(bytes.subarray(7)), ...update({ sessionUpdate: 'terminal_update', terminalId: 'term', exitStatus: { exitCode: 2 } })]);
  assert.deepEqual([tools(state)[0].output, tools(state)[0].exitCode], ['한글\n끝', 2]);
});

test('고를 수 있는 값: 두 판의 모양을 하나로 읽는다', async () => {
  const { createAcpReader, emptyConversation, foldAll } = await load;
  const update = (version, configOptions) => createAcpReader(1, version)({ method: 'session/update', params: { update: { sessionUpdate: 'config_option_update', configOptions } } });
  const expected = [{ id: 'model', label: '모델', value: 'a', choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B', hint: '빠름' }] }];
  const one = { name: '모델', type: 'select', currentValue: 'a' };
  assert.deepEqual(foldAll(emptyConversation(1), update(1, [{ id: 'model', ...one, options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B', description: '빠름' }] }])).options, expected);
  assert.deepEqual(foldAll(emptyConversation(1), update(2, [{ configId: 'model', ...one, options: [{ groupId: 'g', name: 'G', options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B', description: '빠름' }] }] }])).options, expected);
});

test('지난 대화 읽기: 글과 바뀐 파일을 되살리되, 끝난 까닭은 지어내지 않는다', async () => {
  const { state, now, turnFiles } = await play('v2-replay');
  assert.deepEqual(state.items.map(i => [i.type, i.turn, i.text ?? i.title]), [
    ['user', 1, '첫 요청'], ['agent', 1, '고칩니다.'], ['tool', 1, 'node -p 1+1'], ['tool', 1, 'Editing files'], ['agent', 1, '첫 답'], ['user', 2, '둘째 요청\n두 줄'], ['agent', 2, '둘째 답']]);
  assert.deepEqual([now.state, state.turn.n, state.turn.end, state.unknown], ['idle', 2, { reason: 'past' }, {}]);
  assert.deepEqual([tools(state)[0].output, tools(state)[0].exitCode, tools(state)[0].status], ['2\n', 0, 'done'], '지난 출력은 조각이 아니라 한 번에 온다');
  assert.deepEqual([turnFiles(state, 1).files.map(f => f.change), turnFiles(state, 1).mayMiss, turnFiles(state, 2).mayMiss], [['add'], true, false]);
});

test('지난 대화 뒤에 보낸 요청은 새 턴이고, 되풀이된 내 글을 두 번 그리지 않는다', async () => {
  const { state, read, foldAll, conversationState, turnFiles } = await play('v2-replay');
  const update = update => read({ method: 'session/update', params: { sessionId: 'id1', update } });
  const next = foldAll(state, [...read({ id: 9, method: 'session/prompt', params: { prompt: [{ type: 'text', text: '셋째' }] } }, { out: true }), ...update({ sessionUpdate: 'user_message_chunk', messageId: 'id9', content: { type: 'text', text: '셋째' } })]);
  assert.deepEqual([next.items.filter(i => i.type === 'user').map(i => i.text), next.turn.n, conversationState(next).state, turnFiles(next).mayMiss], [['첫 요청', '둘째 요청\n두 줄', '셋째'], 3, 'working', false]);
});

test('뒤에서 도는 일의 수를 알고, CLI만 죽어 상태를 모른다는 말은 완료로 읽지 않는다', async () => {
  const { createAcpReader, emptyConversation, foldAll, conversationState } = await load, read = createAcpReader(1, 2);
  const update = update => read({ method: 'session/update', params: { sessionId: 's', update } });
  const work = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ' }, ...update({ sessionUpdate: 'state_update', state: 'running', background: [{ type: 'terminal', terminalId: 't' }] })]);
  assert.equal(work.background, 1);
  const unsure = foldAll(work, update({ sessionUpdate: 'state_update', state: 'unknown', background: [] }));
  assert.deepEqual([conversationState(unsure).state, unsure.background, unsure.unknown], ['working', 0, {}]);
  // 끊기면 그 일이 아직 도는지 모른다. 0으로 바꾸지 않고, 다시 붙어 알려 오면 그 수를 쓴다. 원래 없었으면 그대로 0이다.
  const cut = foldAll(work, [{ type: 'link', status: 'lost', generation: 1 }]);
  assert.equal(cut.background, null);
  assert.equal(foldAll(cut, [{ type: 'link', status: 'on', generation: 2 }, { type: 'background', count: 0, generation: 2 }]).background, 0);
  assert.equal(foldAll(emptyConversation(1), [{ type: 'link', status: 'lost', generation: 1 }]).background, 0);
});

test('가린 비밀 값으로 접어도 답한 것이고, 전해지지 않은 답은 만료다', async () => {
  const { emptyConversation, foldAll, fold } = await load;
  const fields = [{ id: 'k', kind: 'choice', label: 'ㄱ', secret: true, options: [{ value: '1', label: '1' }] }];
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: '' }, { type: 'question', askId: '1:0', fields }]);
  const answered = fold(state, { type: 'answer', askId: '1:0', choice: { action: 'accept', content: { k: '1' } } });
  assert.deepEqual(fold(state, { type: 'answer', askId: '1:0', choice: answered.asks[0].choice }), answered, '사건만 받는 쪽은 가린 값을 받는다');
  const unsent = fold(answered, { type: 'unsent', askId: '1:0' });
  assert.deepEqual([unsent.asks[0].status, unsent.asks[0].choice], ['expired', null]);
  assert.equal(fold(state, { type: 'unsent', askId: '1:0' }), state, '답하지 않은 요청은 그대로다');
});

test('보낼 답: 읽는 규칙이 그대로 되읽고, 거절에는 적던 글을 싣지 않는다', async () => {
  const { createAcpReader, answerResult } = await import('../renderer/core/acp-events.mjs');
  const back = result => createAcpReader(1, 2)({ id: 0, result }, { out: true }).map(({ type, askId, choice }) => [type, askId, choice]);
  const question = { kind: 'question', fields: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
  assert.deepEqual(back(answerResult({ kind: 'approval' }, { optionId: 'allow_once' })), [['answer', '1:0', { optionId: 'allow_once' }]]);
  assert.deepEqual(back(answerResult(question, { action: 'accept', content: { a: false, b: '', c: 0, d: 'x' } })), [['answer', '1:0', { action: 'accept', content: { a: false, c: 0 } }]]);
  assert.deepEqual(answerResult(question, { action: 'decline', content: { a: '적던 글' } }), { action: 'decline' });
});

test('첫 응답: 첫 글이나 첫 도구가 온 때를 한 번만 적고, 모르면 비워 둔다', async () => {
  const { emptyConversation, foldAll } = await import('../renderer/core/conversation-events.mjs'), { turnRecord } = await import('../renderer/core/talk-model.mjs');
  const ask = { type: 'prompt', promptId: 1, text: '해줘', at: 1000 }, end = { type: 'done', promptId: 1, reason: 'end', at: 9000 };
  const first = (...events) => turnRecord(foldAll(emptyConversation(), [ask, ...events, end]), 1).firstMs;
  assert.equal(first({ type: 'delta', thought: true, text: '음', at: 1500 }, { type: 'tool', toolId: 't', kind: 'read', status: 'running', at: 2800 }, { type: 'delta', text: '답', at: 5000 }), 1800, '도구가 먼저 왔다');
  assert.equal(first({ type: 'delta', text: '', at: 1200 }, { type: 'delta', text: '답', at: 3000 }), 2000);
  assert.equal(first(), null, '답 없이 끝났다');
  assert.equal(first({ type: 'delta', text: '답' }), null, '시각을 모른다');
  const past = foldAll(emptyConversation(), [{ type: 'past', messageId: 'm', text: '전' }, { type: 'delta', text: '답', at: 3000 }]);
  assert.equal(turnRecord(past, 1).firstMs, null, '이어 연 대화의 지난 글');
});
