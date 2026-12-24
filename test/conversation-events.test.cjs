// 대화 사건 규칙(명세 6절 B-1). 자료는 진짜 Codex와 ACP 어댑터를 가짜 모델로 돌려 녹화한 것이다(개인 경로와 번호는 지웠다).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const load = Promise.all([import('../renderer/core/conversation-events.mjs'), import('../renderer/core/acp-events.mjs')]).then(([a, b]) => ({ ...a, ...b }));
const lines = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'conversation', `codex-${name}.json`), 'utf8')).messages;
// until: 이 줄까지만 접는다(그 순간의 화면을 본다).
async function play(name, until = () => false) {
  const core = await load, read = core.createAcpReader(1);
  let state = core.emptyConversation(1);
  for (const line of lines(name)) {
    for (const event of read(line.message, { out: line.out, at: line.at })) state = core.fold(state, event);
    if (until(line, state)) break;
  }
  return { ...core, read, state, now: core.conversationState(state) };
}
const tools = state => state.items.filter(item => item.type === 'tool');
const texts = state => state.items.filter(item => item.type === 'agent').map(item => item.text);

test('평범한 작업: 명령·파일·답이 차례로 남고, 요청이 끝나야 완료다', async () => {
  const { state, now, turnFiles } = await play('work');
  assert.equal(now.state, 'done');
  assert.equal(state.title, '시험 대화');
  assert.deepEqual(tools(state).map(t => [t.kind, t.title, t.status, t.exitCode ?? null]), [
    ['execute', 'Get-ChildItem -Name', 'done', 0], ['edit', 'Editing files', 'done', null], ['edit', 'Editing files', 'done', null],
    ['execute', 'node -p 1+1', 'done', 0], ['execute', 'exit 3', 'failed', 3]]);
  assert.equal(tools(state)[3].output, '2\n');
  assert.deepEqual(texts(state), ['먼저 봅니다.', '다 했습니다.']);
  assert.deepEqual(state.usage, { used: 1240, size: 258400 });
  assert.deepEqual(state.unknown, {});
  // 같은 파일을 두 번 고쳤으면 처음과 마지막을 잇는다. 명령이 바꾼 파일은 알 수 없다고 남긴다.
  assert.deepEqual(turnFiles(state), { files: [{ path: 'C:\\work\\demo\\note.txt', before: null, after: 'HELLO\nworld\n' }], mayMiss: true });
});

test('승인을 기다리는 동안: 원문과 선택지를 알고, 변경 승인은 앞서 온 도구에서 내용을 찾는다', async () => {
  const command = await play('work', line => line.message.method === 'session/request_permission');
  assert.equal(command.now.state, 'approval');
  assert.deepEqual(command.now.ask.options.map(o => [o.allow, o.scope]), [[true, 'once'], [true, 'rule'], [false, 'once']]);
  assert.equal(command.now.ask.options[2].ends, true, 'Codex는 거절하면 요청 전체가 끝난다');
  const detail = command.askDetail(command.state, command.now.ask);
  assert.equal(detail.text, `"pwsh.exe" -Command 'Get-ChildItem -Name'`);
  assert.deepEqual([detail.complete, detail.danger], [true, '']);
  const edit = await play('work', (line, state) => state.asks.length === 2);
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

test('거절: 도구는 실패가 아니라 거절이고, 요청은 거절 때문에 멈춘 것이다', async () => {
  const { state, now } = await play('deny');
  assert.equal(tools(state)[0].status, 'denied');
  assert.equal(now.state, 'aborted');
  assert.deepEqual(state.turn.end, { reason: 'cancelled', by: 'denied' });
});

test('취소: 열려 있던 승인은 만료되고, 뒤늦은 답은 허락으로도 거절로도 남지 않는다', async () => {
  const { state, now } = await play('cancel');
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
});

test('질문: 멈추지 않는 질문은 작업 중으로 두되 답할 것으로 알리고, 글로 되풀이하지 않는다', async () => {
  const asked = await play('ask', line => line.message.method === 'elicitation/create');
  assert.equal(asked.now.state, 'working');
  assert.deepEqual([asked.now.ask.kind, asked.now.ask.blocking], ['question', false]);
  assert.deepEqual(asked.now.ask.fields.map(f => [f.id, f.kind, f.label, f.options?.map(o => o.value) ?? null]), [
    ['question_0', 'choice', '어느 쪽으로 할까요?', ['가', '나', 'None of the above']], ['question_0_note', 'text', 'Additional answer or note', null]]);
  assert.equal(asked.now.ask.fields[1].noteFor, 'question_0');
  assert.deepEqual(texts(asked.state), []);
  const { state } = await play('ask');
  assert.deepEqual([state.asks[0].status, state.asks[0].choice.content.question_0], ['answered', '나']);
  assert.equal(tools(state)[0].status, 'stopped', '끝을 듣지 못한 도구를 완료로 두지 않는다');
});

test('끝난 뒤의 답: 그때까지 입력 대기이고, 답하면 에이전트가 스스로 연 턴이 된다', async () => {
  const waiting = await play('ask-late', line => line.message.result?.stopReason);
  assert.equal(waiting.now.state, 'input');
  const { state, now, fold } = await play('ask-late');
  assert.deepEqual([now.state, state.turn.by, state.turn.n], ['working', 'agent', 2]);
  // 스스로 연 턴에는 끝난 까닭이 오지 않는다. 쉬는 것은 알아도 '완료'라고 하지 않는다.
  const rest = fold(state, { type: 'activity', active: false, generation: 1 });
  assert.equal((await load).conversationState(rest).state, 'idle');
});

test('계획: 글과 승인이 따로 오고, 승인하면 같은 요청이 이어진다', async () => {
  const review = await play('plan', line => line.message.method === 'session/request_permission');
  assert.equal(review.now.state, 'approval', '에이전트가 쉰다고 알려도 우리 요청은 아직 열려 있다');
  assert.match(review.now.ask.plan, /로그인 고치기/);
  assert.match(review.state.plan.text, /토큰 갱신/);
  const { state, now } = await play('plan');
  assert.equal(now.state, 'done');
  assert.equal(tools(state).length, 0, '계획 승인의 결과를 도구로 그리지 않는다');
  const { fold } = await load;
  const items = fold(state, { type: 'plan', planId: 'p', entries: [{ text: '가', status: 'completed' }], generation: 1 });
  assert.deepEqual(items.plan, { id: 'p', text: '', entries: [{ text: '가', status: 'completed' }] });
  assert.equal(fold(items, { type: 'plan', planId: 'p', removed: true, generation: 1 }).plan, null);
});

test('끼어들기: 받아들였을 때만 보냈다고 한다', async () => {
  const { state } = await play('steer');
  assert.deepEqual(state.items.filter(i => i.type === 'user').map(i => [i.text, i.steer ?? null]), [['시험', null], ['이것도 해줘', 'sent']]);
  const sending = await play('steer', line => line.message.method === '_session/steering');
  assert.equal(sending.state.items.at(-1).steer, 'sending');
  for (const message of [{ id: 4, result: { outcome: 'promptRequired' } }, { id: 4, error: { code: -32603, message: 'x' } }]) {
    let next = (await play('steer', line => line.message.method === '_session/steering'));
    let after = next.state;
    for (const event of next.read(message, {})) after = next.fold(after, event);
    assert.equal(after.items.at(-1).steer, 'failed');
  }
});

test('한도와 로그인: 까닭을 가리고, 같은 글을 답처럼 한 번 더 그리지 않는다', async () => {
  const limit = await play('limit');
  assert.deepEqual([limit.now.state, limit.state.turn.end.reason], ['failed', 'limit']);
  assert.match(limit.now.detail, /usage limit/);
  assert.deepEqual(texts(limit.state), []);
  assert.equal((await play('auth')).now.state, 'auth');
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
  for (const name of ['work', 'ask', 'ask-late', 'deny', 'steer', 'cancel', 'plan', 'limit', 'auth', 'crash']) {
    const read = createAcpReader(1); let state = freeze(emptyConversation(1));
    for (const line of lines(name)) for (const event of read(line.message, { out: line.out, at: line.at })) state = freeze(fold(state, event));
    assert.deepEqual(state, (await play(name)).state, name);
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state, name + ': 그대로 옮길 수 있는 값이어야 한다');
  }
});
