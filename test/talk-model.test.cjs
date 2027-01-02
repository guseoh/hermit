// 대화를 화면 조각으로 바꾸는 규칙(명세 6절 B-4). 자료는 진짜 Codex를 가짜 모델로 돌려 녹화한 것이다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const load = Promise.all(['conversation-events', 'acp-events', 'talk-model', 'talk-sync'].map(name => import(`../renderer/core/${name}.mjs`))).then(list => Object.assign({}, ...list));
async function play(name, until = () => false) {
  const core = await load, { acp, messages } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'conversation', `codex-${name}.json`), 'utf8')), read = core.createAcpReader(1, acp);
  let state = core.emptyConversation(1);
  for (const line of messages) {
    for (const event of read(line.message, { out: line.out, at: line.at })) state = core.fold(state, event);
    if (until(line, state)) break;
  }
  return { ...core, state, pieces: core.turnPieces(state, state.turn?.n) };
}
const build = async events => { const core = await load; return { ...core, state: core.foldAll(core.emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ', at: 1000 }, { type: 'accepted', promptId: 1 }, ...events]) }; };
const tool = (toolId, kind, more = {}) => ({ type: 'tool', toolId, kind, status: 'done', at: 1000, ...more });

test('읽은 것과 돌린 것은 한 줄로 접고, 고친 파일은 펼친다. 차례는 일어난 그대로다', async () => {
  const { pieces } = await play('v2-work');
  assert.deepEqual(pieces.map(p => [p.type, p.label ?? p.name ?? p.text]), [['text', '먼저 봅니다.'], ['steps', '실행 Get-ChildItem -Name'], ['file', 'note.txt'], ['file', 'note.txt'], ['steps', '명령 2번 실행'], ['text', '다 했습니다.']]);
  const [, , made, edited, runs] = pieces;
  assert.deepEqual([made.verb, made.added, made.removed, edited.verb, edited.added, edited.removed], ['만듦', 2, 0, '고침', 1, 1]);
  assert.deepEqual(edited.rows.map(row => [row.type, row.text]), [['remove', 'hello'], ['add', 'HELLO'], ['context', 'world']]);
  assert.deepEqual([runs.failed, runs.steps.map(step => [step.status, step.exitCode ?? null, step.note])], [1, [['done', 0, '허락함'], ['failed', 3, '허락함']]], '실패를 숨기지 않는다');
  assert.equal(new Set(pieces.map(p => p.key)).size, pieces.length);
});

test('지난 대화에서 답이 없는 요청은 빈 답으로 두지 않고 없다고 말한다', async () => {
  const core = await load, state = core.foldAll(core.emptyConversation(1), [{ type: 'past', messageId: 'a', text: '첫 요청' }, { type: 'delta', messageId: 'b', text: '첫 답' }, { type: 'past', messageId: 'c', text: '하던 요청' }]);
  assert.deepEqual([1, 2].map(n => core.turnPieces(state, n).map(p => [p.type, p.text, p.tone ?? null])), [[['text', '첫 답', null]], [['end', '이 요청의 답은 기록에 없습니다.', 'quiet']]]);
  assert.deepEqual([core.turnRecord(state, 2).status, core.turnRecord(state, 2).assistantText], ['idle', '']);
});

test('접은 줄: 무엇을 몇 번 했는지와 걸린 시간. 답을 기다린 시간은 빼고, 도는 중이면 지금 하는 일을 말한다', async () => {
  const reads = [tool('a', 'read', { files: ['C:\\w\\a.ts'], endedAt: 0 }), tool('b', 'read', { files: ['C:\\w\\b.ts'] }), tool('c', 'read', { files: ['C:/w/A.ts'], at: 2000 }), tool('d', 'search', { title: "Search 'x'", at: 3000 })];
  const done = await build(reads);
  assert.deepEqual(done.turnPieces(done.state, 1).map(p => [p.label, p.live, p.ms]), [['파일 2개 읽음, 검색 1번', false, 2000]]);
  assert.equal(done.turnPieces(done.state, 1)[0].steps[3].target, "'x'", "'검색 Search'처럼 두 번 말하지 않는다");
  const live = await build([...reads, tool('e', 'execute', { title: 'npm test', status: 'running' })]);
  assert.deepEqual(live.turnPieces(live.state, 1).map(p => [p.label, p.live]), [['실행 중 · npm test', true]]);
  const ask = { type: 'approval', askId: '1:0', toolId: 'e', title: 'npm test', command: 'npm test', at: 4000, options: [{ id: 'y', allow: true, scope: 'session', label: 'Yes' }] };
  const asked = await build([tool('e', 'execute', { title: 'npm test', status: 'running', at: 3000 }), ask]);
  assert.equal(asked.turnPieces(asked.state, 1)[0].label, '승인 기다림 · npm test');
  // 도는 시간은 시작 시각부터 흐르고, 답을 기다리는 동안은 멈추고, 답한 뒤에는 기다린 만큼 뺀다(3초에 시작, 4~9초 기다림 → 8초부터).
  const resumed = await build([tool('e', 'execute', { title: 'npm test', status: 'running', at: 3000 }), ask, { type: 'answer', askId: '1:0', choice: { optionId: 'y' }, at: 9000 }]);
  assert.deepEqual([live, asked, resumed, done].map(run => run.turnPieces(run.state, 1)[0].since), [1000, 0, 8000, 0]);
  const after = await build([tool('e', 'execute', { title: 'npm test', status: 'running', at: 3000 }), ask, { type: 'answer', askId: '1:0', choice: { optionId: 'y' }, at: 9000 }, tool('e', 'execute', { at: 10000 })]);
  assert.deepEqual(after.turnPieces(after.state, 1).map(p => [p.ms, p.steps[0].note]), [[2000, '이 대화에서 계속 허락함']]);
  const thinking = await build([{ type: 'delta', thought: true, messageId: 'm', text: '음', at: 1000 }]);
  assert.deepEqual(thinking.turnPieces(thinking.state, 1).map(p => [p.label, p.live]), [['생각하는 중', true]]);
});

test('바뀌지 않은 파일을 바뀌었다고 하지 않는다', async () => {
  const diffs = [{ path: 'C:\\w\\a.ts', change: 'edit', before: 'ㄱ\n', after: 'ㄴ\n', patch: '' }], ask = { type: 'approval', askId: '1:0', toolId: 'e', options: [{ id: 'n', allow: false, scope: 'once', label: 'No' }] };
  const verb = async (...events) => { const { state, turnPieces } = await build(events); return turnPieces(state, 1).find(p => p.type === 'file').verb; };
  const start = tool('e', 'edit', { diffs, status: 'running' });
  assert.equal(await verb(start), '고치는 중');
  assert.equal(await verb(start, ask), '승인 기다림');
  assert.equal(await verb(start, ask, { type: 'answer', askId: '1:0', choice: { optionId: 'n' } }, tool('e', 'edit', { status: 'failed' })), '거절함');
  assert.equal(await verb(start, tool('e', 'edit', { status: 'failed' })), '고치지 못함');
  assert.equal(await verb(start, { type: 'link', status: 'lost' }), '확인 안 됨');
  const unknown = await build([tool('e', 'edit', { diffs: [{ path: 'a', change: 'edit', before: null, after: '', patch: '' }] })]);
  assert.deepEqual(unknown.turnPieces(unknown.state, 1).map(p => [p.rows.length, p.unknown]), [[0, true]], '내용을 모르면 모른다고 한다');
});

test('끝난 까닭: 다 한 것과 멈춘 것과 모르는 것을 가린다', async () => {
  const end = async (...events) => { const { state, turnPieces } = await build(events); return turnPieces(state, 1).filter(p => p.type === 'end').map(p => [p.tone, p.text])[0] ?? null; };
  assert.equal(await end({ type: 'idle', reason: 'end' }), null);
  assert.deepEqual(await end({ type: 'cancel' }, { type: 'idle', reason: 'cancelled' }), ['quiet', '멈췄습니다.']);
  assert.deepEqual(await end({ type: 'idle', reason: 'limit', message: 'usage limit' }), ['error', 'usage limit']);
  assert.match((await end({ type: 'link', status: 'lost' }))[1], /끊겼습니다.*모릅니다/);
  assert.match((await end({ type: 'idle', reason: '처음 보는 말' }))[1], /확인/);
  const denied = await play('v2-deny');
  assert.match(denied.pieces.at(-1).text, /거절/);
  const later = denied.fold(denied.state, { type: 'prompt', promptId: 99, text: '다음', at: 1 });
  assert.equal(denied.turnPieces(later, 1).at(-1).text, denied.pieces.at(-1).text, '다음 요청이 와도 앞 요청의 까닭은 그대로다');
});

test('끝난 까닭마다 다음에 할 일이 다르고, 모르는 것을 먼저 다시 보내라고 하지 않는다', async () => {
  const { endActions } = await import('../renderer/core/talk-model.mjs'), all = { text: true, models: true, compact: true, login: true, error: true };
  const ids = (reason, facts = all) => endActions({ reason }, facts).map(act => act.id);
  assert.deepEqual(['cancelled', 'limit', 'auth', 'full', 'lost', 'failed', 'max', 'refusal', '처음 보는 말'].map(reason => ids(reason)), [
    ['restore'], ['model', 'handoff', 'restore'], ['login', 'restore'], ['compact', 'model', 'restore'], ['changes', 'restore'], ['restore', 'error'], ['restore', 'error'], ['restore', 'error'], ['changes', 'restore']]);
  for (const reason of ['end', 'rest', 'past']) assert.deepEqual(ids(reason), []);
  assert.deepEqual(endActions(undefined, all), []);
  // 할 수 없는 것은 보이지 않는다: 글 없이 스스로 연 턴, 모델이 잠긴 채팅, 압축을 모르는 CLI
  assert.deepEqual(ids('full', { text: true }), ['restore']);
  assert.deepEqual(ids('limit', {}), ['handoff']);
});
test('대화가 너무 긴 것은 CLI가 이름으로 알린 때만 안다', async () => {
  const { createAcpReader } = await import('../renderer/core/acp-events.mjs');
  const idle = error => createAcpReader(1, 2)({ method: 'session/update', params: { update: { sessionUpdate: 'state_update', state: 'idle', stopReason: 'error', error } } }).find(event => event.type === 'idle').reason;
  assert.equal(idle({ code: -32603, message: 'x', data: { codexErrorInfo: 'contextWindowExceeded' } }), 'full');
  assert.equal(idle({ code: -32603, message: 'context window exceeded' }), 'failed', '글의 낱말로 짐작하지 않는다');
  const { endText } = await import('../renderer/core/conversation-events.mjs');
  assert.match(endText({ reason: 'full', message: 'Codex turn failed.' }), /길이를 넘었습니다/);
});

test('끼워 넣은 글과 답한 질문이 제자리에 남는다', async () => {
  const { pieces } = await play('v2-steer');
  const steer = pieces.find(p => p.type === 'steer');
  assert.deepEqual([steer.text, steer.status], ['이것도 해줘', 'sent']);
  const { state, turnPieces } = await play('v2-ask', (line, now) => now.asks.length > 0);
  assert.equal(turnPieces(state, state.asks[0].turn).filter(p => p.type === 'asked').length, 0, '열린 질문은 카드로 보인다');
  const answered = await build([{ type: 'question', askId: '1:0', message: '골라', fields: [{ id: 'q', kind: 'multi', label: '무엇?', options: [{ value: 'a', label: '가' }, { value: 'b', label: '나' }] }, { id: 'n', kind: 'text', label: '덧붙임', noteFor: 'q' }, { id: 's', kind: 'text', label: '열쇠', secret: true }] },
    { type: 'answer', askId: '1:0', choice: { action: 'accept', content: { q: ['a', 'b'], n: '참고', s: '비밀' } } }]);
  const [line] = answered.turnPieces(answered.state, 1);
  assert.deepEqual([line.type, line.lines], ['asked', [['무엇?', '가, 나 (참고)'], ['열쇠', '(가림)']]]);
});

test('승인 카드: 원문과 고를 것을 우리말로 보이고, 거절하면 어떻게 되는지 알린다', async () => {
  const { state, askCard, conversationState } = await play('v2-work', line => line.message.method === 'session/request_permission');
  const card = askCard(state, conversationState(state).ask);
  assert.deepEqual([card.title, card.command, card.shell, card.careful], ['이 명령을 실행할까요?', 'Get-ChildItem -Name', 'PowerShell', false]);
  assert.deepEqual(card.buttons.map(b => [b.role, b.label]), [['allow', '허락'], ['wide', "'Get-ChildItem -Name …' 명령은 앞으로 묻지 않기"], ['deny', '거절']]);
  assert.equal(card.ends, true);
  const edit = await play('v2-work', (line, now) => now.asks.length === 2), file = edit.askCard(edit.state, edit.conversationState(edit.state).ask);
  assert.deepEqual([file.title, file.files.map(f => [f.name, f.added]), file.buttons.map(b => b.label)], ['파일을 이렇게 바꿀까요?', [['note.txt', 2]], ['허락', '이 대화에서 계속 허락', '거절']]);
  const plan = await play('v2-plan', (line, now) => now.asks.some(ask => ask.plan)), proposal = plan.askCard(plan.state, plan.conversationState(plan.state).ask);
  assert.deepEqual([proposal.title, Boolean(proposal.plan), proposal.buttons.map(b => b.label)], ['이 계획대로 할까요?', true, ['이 계획대로 하기', '계획 고치기']]);
});

test('위험하거나 다 알지 못하는 요청: 넓게 허락하는 단추를 빼고, 한 번 더 보게 한다', async () => {
  const options = [{ id: 'y', allow: true, scope: 'once', label: 'Yes' }, { id: 's', allow: true, scope: 'session', label: 'Yes always' }, { id: 'n', allow: false, scope: 'once', label: 'No' }];
  const card = async more => { const { state, askCard } = await build([{ type: 'approval', askId: '1:0', title: 'x', options, ...more }]); return askCard(state, state.asks[0]); };
  const push = await card({ command: 'git push --force' });
  assert.deepEqual([push.careful, push.danger !== '', push.buttons.map(b => b.role)], [true, true, ['allow', 'deny']]);
  const shell = await card({ command: `pwsh.exe -Command 'rm -rf dist; npm publish'` });
  assert.deepEqual([shell.careful, shell.dangers, shell.marks.map(mark => shell.command.slice(mark.from, mark.to)), shell.buttons.map(b => b.role)],
    [true, ['파일을 지웁니다', '밖에 공개하거나 병합합니다'], ['rm -rf', 'npm publish'], ['allow', 'deny']], '감싼 명령도 본다. 자리는 보이는 글에서 짚는다');
  const blind = await card({ files: ['C:\\w\\a.ts'] });
  assert.equal(blind.complete, false, '원문을 받지 못하면 허용하지 않는다');
  assert.equal(push.complete, true, '위험하지만 원문이 있는 경우는 상세 검토한다');
  assert.deepEqual([blind.careful, blind.problem !== '', blind.buttons.map(b => b.role)], [true, true, ['allow', 'deny']]);
  const wrapped = await card({ command: `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'echo ''ㄱ'''` });
  assert.deepEqual([wrapped.command, wrapped.shell], ["echo 'ㄱ'", 'PowerShell']);
  const odd = await card({ command: `pwsh -File a.ps1; pwsh -Command 'x'` });
  assert.deepEqual([odd.command, odd.shell], [`pwsh -File a.ps1; pwsh -Command 'x'`, ''], '껍질을 확실히 알 때만 벗긴다');
});

test('목록의 승인: 짧고 위험하지 않은 명령만 바로 허락할 수 있다', async () => {
  const options = [{ id: 'y', allow: true, scope: 'once', label: 'Yes' }, { id: 's', allow: true, scope: 'session', label: 'Yes always' }, { id: 'n', allow: false, scope: 'once', label: 'No' }];
  const { askBrief } = await import('../renderer/core/talk-model.mjs');
  const brief = async more => { const { state } = await build([{ type: 'approval', askId: '1:0', title: 'x', options, ...more }]); const { id, text, allow, deny } = askBrief(state, state.asks[0]); return [id, text, allow, deny]; };
  assert.deepEqual(await brief({ command: 'npm test' }), ['1:0', 'npm test', true, true]);
  assert.deepEqual((await brief({ command: 'git push --force' })).slice(2), [false, true]);
  assert.deepEqual((await brief({ command: 'npm test ' + 'a'.repeat(100) })).slice(2), [false, true], '긴 명령');
  assert.deepEqual((await brief({ command: 'npm test\nnpm run lint' })).slice(2), [false, true], '여러 줄');
  assert.deepEqual((await brief({ files: ['C:\\w\\a.ts'] })).slice(2), [false, true], '파일은 내용을 보고 허락한다');
  assert.deepEqual((await brief({ plan: '# 계획' })).slice(2), [false, false]);
});

test('질문의 답: 적은 것을 규격의 값으로 바꾸고, 빈 칸은 보내지 않는다', async () => {
  const { questionContent } = await load;
  const fields = [{ id: 'c', kind: 'choice', label: '' }, { id: 'm', kind: 'multi', label: '' }, { id: 'n', kind: 'number', label: '' }, { id: 'f', kind: 'flag', label: '' }, { id: 't', kind: 'text', label: '' }];
  assert.deepEqual(questionContent(fields, { c: 'a', m: [], n: ' 3 ', f: false, t: '' }), { c: 'a', n: 3, f: false });
  assert.ok(Number.isNaN(questionContent(fields, { n: '셋' }).n), '틀린 숫자는 보내기 전에 막힌다');
});

test('저장: 지금 대화 파일의 모양으로 바꾸고, 돌지 않은 일은 돌았다고 적지 않는다', async () => {
  const { state, turnRecord } = await play('v2-work'), saved = turnRecord(state, 1);
  assert.deepEqual([saved.status, saved.assistantText], ['done', '먼저 봅니다.\n\n다 했습니다.']);
  assert.deepEqual(saved.tools.map(t => [t.name, t.done, t.isError]), [['command_execution', true, false], ['file_change', true, false], ['file_change', true, false], ['command_execution', true, false], ['command_execution', true, true]]);
  assert.deepEqual(JSON.parse(saved.tools[2].input), { file_path: 'C:\\work\\demo\\note.txt', old_string: 'hello', new_string: 'HELLO' });
  const denied = await play('v2-deny'), no = denied.turnRecord(denied.state, 1);
  assert.deepEqual([no.status, no.tools.some(t => /돌지 않음/.test(t.output))], ['aborted', true]);
  const lost = await build([{ type: 'link', status: 'lost' }]);
  assert.deepEqual([lost.turnRecord(lost.state, 1).status, /끊겼/.test(lost.turnRecord(lost.state, 1).errorMessage)], ['error', true]);
  const steer = await play('v2-steer');
  assert.match(steer.turnRecord(steer.state, 1).assistantText, /> 끼워 넣은 글: 이것도 해줘/);
});

test('권한: 앱의 이름과 CLI의 모드를 잇고, 아무 데나 쓰는 모드는 내놓지 않는다', async () => {
  const { talkMode, talkPermission, talkPermissions } = await load;
  assert.deepEqual(['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions', undefined].map(value => talkMode('codex', value)), ['read-only', 'read-only', 'workspace-write', 'agent', 'read-only', 'read-only'], '모르는 값은 가장 좁게');
  assert.deepEqual([talkPermission('codex', 'plan').shortLabel, talkPermission('codex', 'acceptEdits').shortLabel], ['물어보고 고치기', '편집 허용']);
  assert.deepEqual(talkPermissions('codex').map(option => option.value), ['default', 'acceptEdits', 'auto']);
  assert.deepEqual(['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions', undefined].map(value => talkMode('agy', value)), ['plan', 'default', 'accept-edits', 'auto', 'plan', 'plan'], 'agy의 계획은 저절로 넓어지지 않는다');
  assert.doesNotMatch(talkPermission('agy', 'default').label, /먼저 묻습니다/, 'agy 설정에 따라 묻지 않고 고칠 수 있다');
  // 화면이 내놓는 권한은 IPC가 모두 받고, 그 밖의 모드는 받지 않는다.
  const handlers = new Map(), sent = [];
  require('../main/ipc/talk.cjs')({ handle: (name, run) => handlers.set(name, run), app: null, talk: { send: async (_id, _text, options) => { sent.push(options.mode); } } });
  const modes = ['codex', 'agy'].flatMap(provider => talkPermissions(provider).map(option => option.mode));
  for (const mode of modes) assert.equal((await handlers.get('talk-send')('a', '글', { mode })).error, undefined, mode);
  assert.deepEqual(sent, modes);
  for (const mode of ['agent-full-access', 'yolo', undefined]) assert.equal((await handlers.get('talk-send')('a', '글', { mode })).error.code, 'OPTION');
});

test('이어 받기: 이미 받은 것은 버리고, 빠진 것이 있으면 다시 받아 그 뒤를 잇는다', async () => {
  const { createTalkSync, foldAll, emptyConversation } = await load;
  const events = [[{ type: 'link', status: 'on', generation: 1 }], [{ type: 'prompt', promptId: 1, text: 'ㄱ', at: 5 }], [{ type: 'accepted', promptId: 1 }], [{ type: 'idle', reason: 'end' }]];
  const upTo = n => ({ seq: n, state: foldAll(emptyConversation(0), events.slice(0, n).flat()) }), send = n => ({ seq: n, events: events[n - 1] });
  const sync = createTalkSync();
  assert.deepEqual([sync.take(send(1)), sync.take(send(1)), sync.take(send(2))], ['changed', 'same', 'changed']);
  assert.equal(sync.take(send(4)), 'gap');
  assert.equal(sync.state.turn.end, null, '빠진 채로 접지 않는다');
  assert.equal(sync.take({ seq: 3, snapshot: upTo(3) }), 'changed');
  assert.deepEqual([sync.state.turn.end.reason, sync.seq], ['end', 4], '기다리던 것까지 접는다');
  assert.equal(sync.take({ seq: 2, snapshot: upTo(2) }), 'same', '늦게 온 옛 모습은 버린다');
  sync.reset(upTo(1));
  assert.deepEqual([sync.seq, sync.state.turn], [1, null]);
});

test('가운데 요청만 그려도 조각 번호와 늦게 온 도구 출력이 유지된다', async () => {
  const { foldAll, emptyConversation, turnPieces, turnRecord } = await load;
  const state = foldAll(emptyConversation(), [
    { type: 'past', messageId: 'a', text: '앞' }, { type: 'delta', text: '앞 답' },
    { type: 'past', messageId: 'b', text: '가운데' }, { type: 'tool', toolId: 'b' }, { type: 'delta', text: '답' },
    { type: 'past', messageId: 'c', text: '뒤' }, { type: 'delta', text: '뒤 답' },
    { type: 'tool', toolId: 'b', output: '늦은 출력', status: 'done' }
  ]);
  assert.equal(turnPieces(state, 2).at(-1).key, 'i4');
  assert.equal(turnRecord(state, 2).assistantText, '답');
  assert.deepEqual(turnRecord(state, 2).tools.map(tool => tool.output), ['늦은 출력']);
  assert.deepEqual(turnRecord(state, 3).tools, []);
  assert.deepEqual(turnPieces(state, 4), []);
});

test('대화의 요청을 채팅의 줄과 잇는다: 저장된 것은 다시 만들지 않고, 창이 꺼진 사이 생긴 것은 더한다', async () => {
  const { pairTurns, foldAll, emptyConversation } = await load;
  const state = foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ', at: 100 }, { type: 'accepted', promptId: 1 }, { type: 'idle', reason: 'end', at: 150 }, { type: 'prompt', promptId: 2, text: 'ㄴ', at: 230 }, { type: 'accepted', promptId: 2 }, { type: 'idle', reason: 'end', at: 240 }, { type: 'activity', active: true, at: 300 }]);
  const first = { id: '1', status: 'done', startedAt: 100 }, second = { id: '2', status: 'streaming', startedAt: 200 };
  assert.deepEqual(pairTurns([first, second], state).map(({ n, turn }) => [n, turn?.id ?? null]), [[1, '1'], [2, '2'], [3, null]]);
  assert.deepEqual(pairTurns([{ id: '1', status: 'done', startedAt: 400 }], state), [], '저장된 것보다 앞선 요청은 이미 화면에 있다');
  assert.deepEqual(pairTurns([{ id: 's', role: 'system', startedAt: 999 }], state).map(({ n }) => n), [1, 2, 3]);
  const past = foldAll(emptyConversation(1), [{ type: 'past', messageId: 'a', text: '옛 요청' }]);
  assert.deepEqual([pairTurns([], past).length, pairTurns([first], past).length], [1, 0]);
  const sameTime = { ...state, before: state.before.map(conv => ({ ...conv, startedAt: 100 })) };
  const duplicate = { ...first };
  const matched = pairTurns([first, duplicate], sameTime);
  assert.equal(matched[0].turn, first);
  assert.equal(matched[1].turn, duplicate);
  assert.equal(pairTurns([second, first], state)[0].turn, first, '시각이 맞는 줄을 먼저 쓴다');
});
