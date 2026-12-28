// 실행 탭의 칸(명세 6절 B-5): 에이전트의 말과 확인된 사실을 섞지 않는다.
const test = require('node:test'), assert = require('node:assert/strict');
const load = Promise.all(['conversation-events', 'talk-run', 'check-report'].map(name => import(`../renderer/core/${name}.mjs`))).then(list => Object.assign({}, ...list));
const start = [{ type: 'prompt', promptId: 1, text: 'ㄱ', at: 1000 }, { type: 'accepted', promptId: 1 }];
const build = async (...events) => { const core = await load; return { ...core, state: core.foldAll(core.emptyConversation(1), [...start, ...events]) }; };
const tool = (toolId, kind, more = {}) => ({ type: 'tool', toolId, kind, status: 'done', at: 1000, ...more });
const plan = (...list) => ({ type: 'plan', planId: 'p', entries: list.map(([text, status]) => ({ text, status })) });
const end = { type: 'idle', reason: 'end' }, none = { check: { state: 'none', label: '검사 없음' } };
const edit = (path, before, after, change = 'edit') => ({ path, change, before, after, patch: '' });

test('승인 전 검사는 실행으로 세지 않고 다른 검사의 근거를 남긴다', async () => {
  const pending = tool('e', 'execute', { status: 'running', command: 'npm test' });
  const ask = { type: 'approval', askId: '1:0', toolId: 'e', title: 'npm test', options: [] };
  const fact = async (...events) => {
    const { state, runFacts } = await build(...events);
    return runFacts(state, 1, none).find(item => item.key === 'tests');
  };
  assert.equal((await fact(pending, ask)).state, 'waiting');
  assert.equal((await fact(tool('z', 'execute', { command: 'npm test', exitCode: 0 }), pending, ask)).state, 'idle');
  assert.equal((await fact(tool('a', 'execute', { command: 'npm test', status: 'running' }), pending, ask)).state, 'working');
});

test('할 일: 이 요청에서 적은 것만 보이고, 끝난 뒤에 남은 일을 도는 중이라고도 완료라고도 하지 않는다', async () => {
  const list = plan(['찾기', 'completed'], ['고치기', 'in_progress'], ['시험', 'pending']);
  const live = await build(list);
  assert.deepEqual(live.runTodo(live.state, 1), { done: 1, total: 3, items: [
    { key: 't0', text: '찾기', state: 'done', note: '' }, { key: 't1', text: '고치기', state: 'working', note: '' }, { key: 't2', text: '시험', state: 'idle', note: '' }] });
  const over = await build(list, end);
  assert.deepEqual(over.runTodo(over.state, 1)?.items[1], { key: 't1', text: '고치기', state: 'idle', note: '끝냈다는 표시 없음' });
  const next = await build(list, end, { type: 'prompt', promptId: 2, text: 'ㄴ' });
  assert.equal(next.runTodo(next.state, 2), null, '앞 요청의 할 일은 이 요청의 진행이 아니다');
  assert.equal(next.runTodo(next.state, 1)?.total, 3);
  const words = await build({ type: 'plan', planId: 'p', text: '# 계획' });
  assert.equal(words.runTodo(words.state, 1), null, '글로 된 계획은 할 일 목록이 아니다');
});

test('바꾼 파일: 끝난 편집만 세고, 여러 번 고친 줄은 더하고, 모르는 줄 수는 적지 않는다', async () => {
  const { state, runFiles } = await build(
    tool('a', 'edit', { diffs: [edit('C:\\w\\a.ts', '1\n2\n', '1\n3\n'), edit('C:\\w\\new.ts', null, '1\n2\n', 'add')] }),
    tool('b', 'edit', { diffs: [edit('C:/w/A.ts', '1\n3\n', '1\n3\n4\n')] }),
    tool('c', 'edit', { diffs: [edit('C:\\w\\blind.ts', null, '')] }),
    tool('d', 'edit', { diffs: [edit('C:\\w\\later.ts', '1\n', '2\n')], status: 'running' }));
  assert.deepEqual(runFiles(state, 1), { mayMiss: false, items: [
    { key: 'c:/w/a.ts', path: 'C:/w/A.ts', name: 'A.ts', verb: '고침', times: 2, added: 2, removed: 1 },
    { key: 'c:/w/new.ts', path: 'C:\\w\\new.ts', name: 'new.ts', verb: '만듦', times: 1, added: 2, removed: 0 },
    { key: 'c:/w/blind.ts', path: 'C:\\w\\blind.ts', name: 'blind.ts', verb: '고침', times: 1, added: null, removed: null }] });
  const ran = await build(tool('x', 'execute', { command: 'npm run format', exitCode: 0 }));
  assert.deepEqual(ran.runFiles(ran.state, 1), { mayMiss: true, items: [] }, '명령이 바꾼 것은 여기서 알 수 없다');
});

test('에이전트 보고: 끝났다는 말은 확인된 완료가 아니다', async () => {
  const report = async (...events) => { const { state, runFacts } = await build(...events); const { state: mark, text } = runFacts(state, 1, none)[0]; return [mark, text]; };
  assert.deepEqual(await report(), ['working', '아직']);
  assert.deepEqual(await report({ type: 'approval', askId: '1:0', toolId: 'e', title: 'x', options: [] }), ['waiting', '아직 · 승인 대기']);
  assert.deepEqual(await report(end), ['idle', '끝났다고 함']);
  assert.deepEqual(await report({ type: 'cancel' }, { type: 'idle', reason: 'cancelled' }), ['idle', '끝나기 전에 멈춤']);
  assert.deepEqual(await report({ type: 'idle', reason: 'limit', message: 'usage limit' }), ['failed', '끝내지 못함']);
  assert.deepEqual(await report({ type: 'link', status: 'lost' }), ['failed', '끊김']);
  assert.deepEqual(await report({ type: 'idle', reason: 'unknown' }), ['idle', '확인 안 됨']);
  const { emptyConversation, runFacts } = await load;
  assert.deepEqual(runFacts(emptyConversation(), 0, none).map(one => [one.key, one.text]), [['report', '아직 · 시작 중'], ['check', '검사 없음'], ['review', '기록 없음']]);
});

test('에이전트가 돌린 시험은 Hermit의 검사와 다른 줄이고, 종료 코드 0도 통과라고 하지 않는다', async () => {
  const of = async (...events) => { const { state, runFacts } = await build(...events); const one = runFacts(state, 1, none).find(fact => fact.key === 'tests'); return one ? [one.state, one.text, one.about] : null; };
  const run = more => tool('t', 'execute', { command: '"pwsh.exe" -Command \'npm test\'', ...more });
  assert.deepEqual(await of(run({ exitCode: 0 })), ['idle', '종료 코드 0', 'npm test']);
  assert.deepEqual(await of(run({ exitCode: 1, status: 'failed' })), ['failed', '실패 · 종료 코드 1', 'npm test']);
  assert.deepEqual(await of(run({ exitCode: 0 }), tool('e', 'edit', { diffs: [edit('a', '1\n', '2\n')] })), ['idle', '종료 코드 0 · 뒤에 또 고침', 'npm test']);
  assert.deepEqual(await of(run({ status: 'running' })), ['working', '실행 중', 'npm test']);
  assert.deepEqual(await of(run({})), ['idle', '결과 모름', 'npm test']);
  assert.equal(await of(tool('l', 'execute', { command: 'git status', exitCode: 0 })), null, '시험을 돌리지 않았으면 줄을 만들지 않는다');
  const denied = [run({ status: 'running' }), { type: 'approval', askId: '1:0', toolId: 't', options: [{ id: 'n', allow: false, scope: 'once', label: 'No' }] }, { type: 'answer', askId: '1:0', choice: { optionId: 'n' } }, tool('t', 'execute', { status: 'failed' })];
  assert.equal(await of(...denied), null, '거절해서 돌지 않은 시험이다');
});

test('검사는 Hermit이 돌린 결과만 보이고, 리뷰는 기록이 없다고 적는다', async () => {
  const { state, runFacts, checkState } = await build(end), tree = 't1', verification = { result: '통과', profile: 'unit', command: 'npm test', tree, counts: { ran: 12, failed: 0, skipped: 0 } };
  const row = current => { const one = runFacts(state, 1, { check: checkState(verification, { current }), verification }).find(fact => fact.key === 'check'); return [one.state, one.about, one.text]; };
  assert.deepEqual(row(tree), ['done', 'unit', '통과']);
  assert.deepEqual(row('t2'), ['idle', 'unit', '코드 변경됨'], '검사 뒤에 코드가 바뀌면 통과가 아니다');
  assert.deepEqual(row(undefined), ['idle', 'unit', '확인 불가'], '대조하기 전에는 통과라고 하지 않는다');
  assert.deepEqual(runFacts(state, 1, none).map(one => [one.name, one.text]), [['에이전트 보고', '끝났다고 함'], ['검사', '검사 없음'], ['리뷰', '기록 없음']]);
});

test('저장하는 기록: 끝난 요청은 화면과 같은 말을 하고, 도는 중에 저장한 것은 도는 중이라고 하지 않는다', async () => {
  const list = plan(['찾기', 'completed'], ['고치기', 'in_progress']), running = tool('t', 'execute', { command: 'npm test', status: 'running' });
  const over = await build(list, end);
  assert.deepEqual(over.savedRun(over.state, 1), over.runRecord(over.state, 1));
  assert.deepEqual(over.recordFacts(over.runRecord(over.state, 1), none), over.runFacts(over.state, 1, none));
  const live = await build(list, running), now = live.runRecord(live.state, 1), kept = live.savedRun(live.state, 1);
  assert.deepEqual([now.over, now.report.text, now.tests?.text, now.todo?.items[1].state], [false, '아직', '실행 중', 'working']);
  assert.deepEqual([kept?.over, kept?.report.text, kept?.tests?.text, kept?.todo?.items[1].state], [true, '끊김', '끝나기 전에 멈춤', 'idle'], '다시 읽는 때는 연결이 없을 때다');
  assert.equal(over.savedRun(over.emptyConversation(), 0), null, 'CLI가 받지 않은 요청은 남길 것이 없다');
});

test('컨텍스트: 창의 크기를 모르면 비율을 짓지 않고, 알려 준 적이 없으면 칸이 없다', async () => {
  const of = async usage => { const { state, runContext } = await build(...(usage ? [{ type: 'usage', ...usage }] : [])); return runContext(state); };
  assert.equal(await of(null), null);
  assert.deepEqual(await of({ used: 76000, size: 200000 }), { percent: 38, level: 'ok', text: '토큰 76k / 200k' });
  assert.deepEqual(await of({ used: 185000, size: 200000 }), { percent: 93, level: 'crit', text: '토큰 185k / 200k' });
  assert.deepEqual(await of({ used: 1240 }), { percent: null, level: 'ok', text: '토큰 1.2k · 창의 크기는 모름' });
});
