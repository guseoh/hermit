// P3의 순수 계산: 관제 시간 띠·탭 묶기·여러 작업에 보내기·PR 다음 단계.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const load = name => import('../renderer/core/' + name + '.mjs');
const NOW = new Date(2026, 11, 23, 15, 7, 0).getTime();
const min = value => NOW - value * 60000;

test('시간 자는 10분마다 벽시계에 맞고 "지금"과 겹치지 않는다', async () => {
  const { timeTicks } = await load('control-model');
  const ticks = timeTicks(NOW);
  assert.deepEqual(ticks.map(tick => tick.label), ['14:10', '14:20', '14:30', '14:40', '14:50']);
  assert.ok(ticks.every((tick, i) => i === 0 || tick.left > ticks[i - 1].left));
  assert.ok(ticks.at(-1).left <= 88);
});

test('작업 띠는 실행 기록의 구간만 그리고 한 시간 밖은 자른다', async () => {
  const { taskBlocks } = await load('control-model');
  assert.deepEqual(taskBlocks(null, NOW), []);
  const blocks = taskBlocks({ turns: [{ turnId: 'a', startedAt: min(90), endedAt: min(45), status: 'aborted' }], turn: { turnId: 'b', startedAt: min(15) }, waits: [{ from: min(6) }] }, NOW);
  assert.deepEqual(blocks.map(block => [block.kind, block.left, block.width]), [['work', 0, 25], ['work', 75, 15], ['wait', 90, 10]]);
});

test('파이프라인 띠: 단계 사이는 기다림, 도는 단계는 지금까지', async () => {
  const { runBlocks, runWhere, shownRuns, stepNote } = await load('control-model');
  const run = { id: 'pipe-1', status: 'running', currentIndex: 1, updatedAt: NOW, steps: [
    { id: 's1', title: '구현', kind: 'agent', provider: 'claude', status: 'completed', history: [{ startedAt: min(40), endedAt: min(20) }], startedAt: min(40), endedAt: min(20) },
    { id: 's2', title: '리뷰', kind: 'agent', provider: 'codex', status: 'running', history: [{ startedAt: min(10) }], startedAt: min(10) },
    { id: 's3', title: '검증', kind: 'verify', status: 'pending' }] };
  const kinds = runBlocks(run, NOW).map(block => block.kind);
  assert.deepEqual(kinds, ['done', 'wait', 'work']);
  assert.equal(runWhere(run), '3단계 가운데 두 번째');
  assert.equal(shownRuns([run, { ...run, id: 'x', status: 'completed' }, { ...run, id: 'y', status: 'failed', updatedAt: min(200) }], NOW).length, 1);
  assert.equal(stepNote({ status: 'pending', kind: 'verify' }, { previous: { title: '리뷰' }, gated: true }), '리뷰 단계가 끝나면 묻고 시작');
});

test('가장 오래 기다린 것과 같은 폴더에서 도는 작업', async () => {
  const { longestWait, sameFolderWorking } = await load('control-model');
  const items = [{ id: 1, state: 'waiting', waitingSince: min(3), agent: 'claude', cwd: 'C:\\a' }, { id: 2, state: 'waiting', waitingSince: min(9), agent: 'codex', cwd: 'c:/A/' }, { id: 3, state: 'running', agent: 'shell', cwd: 'C:\\a' }, { id: 4, state: 'idle', agent: 'agy', cwd: 'C:\\a' }];
  assert.equal(longestWait(items).item.id, 2);
  assert.deepEqual(sameFolderWorking(items, 'C:\\a', 1).map(item => item.id), [2]);
  assert.deepEqual(sameFolderWorking(items, ''), []);
});

test('파이프라인 하나는 탭 하나: 보고 있는 단계가 앞서고 없으면 도는 단계', async () => {
  const { groupRunTabs } = await load('run-tabs');
  const tab = (name, run = null, active = false) => ({ name, run, active });
  const tabs = [tab('셸'), tab('1', 'pipe-a'), tab('노트'), tab('2', 'pipe-a', true), tab('3', 'pipe-a')];
  const pick = current => groupRunTabs(tabs, current, item => item.run, item => item.active).map(group => group.tab.name);
  assert.deepEqual(pick(null), ['셸', '2', '노트']);
  assert.deepEqual(pick(tabs[1]), ['셸', '1', '노트']);
  assert.deepEqual(groupRunTabs(tabs, null, item => item.run)[1].members.map(item => item.name), ['1', '2', '3']);
});

test('여러 작업에 보내기: 쉬면 바로, 돌거나 기다리면 끝난 뒤, 못 보내는 까닭', async () => {
  const { planBroadcast, deliverAll, rangeKeys } = await load('broadcast-model');
  const pane = { running: true };
  const items = [{ id: 'a', state: 'idle', agent: 'claude', pane, task: {} }, { id: 'b', state: 'running', agent: 'codex', pane, task: {} }, { id: 'c', state: 'waiting', agent: 'claude', pane, task: {} },
    { id: 'd', state: 'idle', agent: 'shell', pane }, { id: 'e', state: 'idle', agent: 'claude' }, { id: 'f', state: 'working', agent: 'claude', pane }, { id: 'g', state: 'done', agent: 'agy', pane, task: {} }];
  const plan = planBroadcast(items);
  assert.deepEqual([plan.now.map(i => i.id), plan.later.map(i => i.id), plan.skip.map(s => s.item.id)], [['a', 'g'], ['b', 'c'], ['d', 'e', 'f']]);
  const calls = [];
  const failed = await deliverAll(plan, { send: async item => { calls.push(item.id); if (item.id === 'a') throw new Error('끊김'); return true; }, queue: item => { calls.push(item.id); return item.id !== 'c'; } });
  assert.deepEqual(calls, ['a', 'g', 'b', 'c']);
  assert.deepEqual(failed.map(item => item.id), ['a', 'c']);
  assert.deepEqual(rangeKeys(['1', '2', '3', '4'], '3', '1'), ['1', '2', '3']);
  assert.deepEqual(rangeKeys(['1', '2'], null, '2'), ['2']);
});

test('PR 다음 한 단계: 앱의 검사 이름과 GitHub의 이름을 모두 읽는다', async () => {
  const { ciOf, ciTag, pullStep, pullFromFeedback, rollupChecks } = await load('pull-model');
  assert.deepEqual(['pass', 'SUCCESS', 'fail', 'FAILURE', 'pending', 'none', undefined].map(ciState => ciOf({ ciState })), ['pass', 'pass', 'fail', 'fail', 'pending', 'none', null]);
  assert.deepEqual(ciTag({ ciState: 'fail' }), ['검사 실패', 'failed']);
  assert.equal(rollupChecks([{ state: 'SUCCESS' }, { state: 'IN_PROGRESS' }]), 'pending');
  const step = pr => pullStep({ number: 7, ...pr });
  assert.deepEqual([step({ ciState: 'fail', failed: ['test'] }).act, step({ ciState: 'pass', mergeable: 'CONFLICTING' }).act, step({ ciState: 'pass', mergeable: 'MERGEABLE', mergeState: 'CLEAN' }).act, step({ ciState: 'pending' }).act], ['pr-fix', 'pr-conflict', 'pr-merge', 'pr']);
  // 보호 규칙·초안·모르는 상태에서는 병합을 권하지 않는다.
  for (const pr of [{ ciState: 'pass', mergeState: 'BLOCKED' }, { ciState: 'pass', isDraft: true }, {}]) assert.notEqual(step(pr).act, 'pr-merge');
  assert.equal(pullStep({ number: 7, ciState: 'fail' }, { sent: true }).label, '다시 붙여넣기');
  const next = pullFromFeedback({ number: 7, title: 't', repository: 'a/b', head: 'x', checks: [{ name: 'test', failed: true, state: 'FAILURE' }] }, { number: 7, url: 'u' });
  assert.equal(next.ciState, 'fail');
  assert.deepEqual(next.failed, ['test']);
  assert.equal(pullFromFeedback(null), null);
});

test('F1: 모르는 검사·병합 상태와 끝난 PR에는 병합을 권하지 않는다', async () => {
  const { mergeBlocker, needsPullWatch, normalizeCheck, pullStep, rollupChecks } = await load('pull-model');
  // gh는 도는 검사의 conclusion을 빈 글자로 준다. 예전에는 이것을 통과로 셌다.
  const roll = entries => rollupChecks(entries.map(normalizeCheck));
  assert.equal(roll([{ __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: '' }]), 'pending');
  assert.equal(roll([{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SKIPPED' }]), 'pass');
  for (const entry of [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: '' }, { __typename: 'StatusContext', state: 'UNKNOWN' }, { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'STALE' }, {}]) assert.equal(roll([entry]), 'unknown', JSON.stringify(entry));
  assert.equal(rollupChecks(null), 'unknown');
  assert.equal(rollupChecks([]), 'none');

  const clean = { number: 7, state: 'OPEN', head: 'a', ciState: 'pass', mergeable: 'MERGEABLE', mergeState: 'CLEAN' };
  assert.equal(pullStep(clean).act, 'pr-merge');
  assert.equal(pullStep({ ...clean, mergeState: 'HAS_HOOKS' }).act, 'pr-merge');
  assert.equal(pullStep({ ...clean, ciState: 'none' }).label, '검사 없이 병합');
  const blocked = [{ mergeable: 'UNKNOWN' }, { mergeable: '' }, { mergeState: 'UNKNOWN' }, { mergeState: '' }, { mergeState: 'NEW_STATE' }, { mergeState: 'UNSTABLE' }, { mergeState: 'BLOCKED' }, { mergeState: 'BEHIND' }, { mergeState: 'DIRTY' },
    { mergeable: 'CONFLICTING' }, { state: 'MERGED' }, { state: 'CLOSED' }, { isDraft: true }, { ciState: 'unknown' }, { ciState: 'pending' }, { ciState: 'fail' }, { reviewDecision: 'CHANGES_REQUESTED' }, { reviewDecision: 'REVIEW_REQUIRED' }, { lookupFailed: true }];
  for (const change of blocked) {
    assert.notEqual(pullStep({ ...clean, ...change }).act, 'pr-merge', JSON.stringify(change));
    assert.notEqual(mergeBlocker({ ...clean, ...change }, 'a'), '', JSON.stringify(change));
  }
  assert.match(pullStep({ ...clean, mergeable: 'UNKNOWN', mergeState: 'UNKNOWN' }).text, /충돌 확인 중/);
  assert.match(pullStep({ ...clean, state: 'MERGED', ciState: 'fail' }).text, /이미 병합됨/, '끝난 PR은 지난 검사 결과에 가려지지 않는다');
  assert.equal(mergeBlocker(clean, 'a'), '');
  assert.match(mergeBlocker({ ...clean, head: 'b' }, 'a'), /새 커밋/);
  assert.notEqual(mergeBlocker({ ...clean, state: '' }, 'a'), '');

  // F8: PR 탭을 닫았고 도는 검사가 없으면 주기 조회를 하지 않는다.
  assert.equal(needsPullWatch({ tabOpen: false, pulls: [clean, null, { ciState: 'fail' }] }), false);
  assert.equal(needsPullWatch({ tabOpen: true }), true);
  assert.equal(needsPullWatch({ tabOpen: false, pulls: [{ ciState: 'pending' }] }), true);
});

test('F1: 병합 직전에 PR을 새로 읽고, 달라졌으면 GitHub에 병합을 요청하지 않는다', async t => {
  const { execFileSync } = require('node:child_process');
  const { mergePullRequest } = require('../changes.cjs');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-merge-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/a/b.git'], { cwd });
  const head = 'a'.repeat(40);
  const view = { number: 7, state: 'OPEN', headRefOid: head, baseRefName: 'main', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }] };
  const attempt = async (...views) => {
    const calls = [];
    const run = async (_root, _repository, args) => { calls.push(args); return args[1] === 'view' ? JSON.stringify({ ...view, ...views[Math.min(calls.length, views.length) - 1] }) : ''; };
    let error = '';
    await mergePullRequest(cwd, { number: 7, method: 'squash', head }, { run, wait: async () => {} }).catch(e => { error = e.message; });
    return { error, merges: calls.filter(args => args[1] === 'merge'), views: calls.filter(args => args[1] === 'view').length };
  };
  const good = await attempt({});
  assert.equal(good.error, '');
  assert.deepEqual(good.merges, [['pr', 'merge', '7', '--squash', '--match-head-commit', head]]);
  // 처음에는 UNKNOWN이다가 다시 물으면 답이 오는 정상 경로
  const settled = await attempt({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }, {});
  assert.deepEqual([settled.error, settled.merges.length, settled.views], ['', 1, 2]);
  for (const change of [{ headRefOid: 'b'.repeat(40) }, { state: 'MERGED' }, { state: 'CLOSED' }, { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }, { mergeStateStatus: 'UNSTABLE' }, { statusCheckRollup: null }, { statusCheckRollup: [{ __typename: 'CheckRun', status: 'QUEUED', conclusion: '' }] }]) {
    const result = await attempt(change);
    assert.equal(result.merges.length, 0, JSON.stringify(change));
    assert.match(result.error, /병합하지 않았습니다/);
  }
});

test('PR 병합 요청은 번호·방식·커밋을 확인한 뒤에만 GitHub로 간다', async () => {
  const { mergePullRequest } = require('../changes.cjs');
  await assert.rejects(mergePullRequest('.', { number: '7', method: 'squash', head: 'a'.repeat(40) }), /번호/);
  await assert.rejects(mergePullRequest('.', { number: 7, method: 'admin', head: 'a'.repeat(40) }), /방식/);
  await assert.rejects(mergePullRequest('.', { number: 7, method: 'squash', head: '--admin' }), /최신 커밋/);
});

test('기록: 종류별로 거르고, 요청이 보여 주는 대화는 전체에서 한 번만 나온다', async () => {
  const { buildRecords, countKinds, filterRecords, withDays } = await load('records-model');
  const rows = buildRecords({
    closedTasks: [{ id: 't9', name: '닫은 일', cwd: 'C:\\w\\shop', closedAt: min(5) }],
    runs: [{ id: 'r1', taskId: 't1', sessionId: 's1', status: 'done', prompt: { text: '환불 고치기', at: min(20) }, turns: [{}], startedAt: min(21) }, { id: 'r2', status: 'done', turns: [], startedAt: min(3) }],
    conversations: [{ id: 's1', provider: 'claude', title: '환불 고치기', cwd: 'C:\\w\\shop', updatedAt: min(20) }, { id: 's2', provider: 'codex', title: '정산 배치', cwd: 'C:\\w\\batch', updatedAt: min(60 * 30) }],
    tasks: [{ id: 't1', name: '환불', cwd: 'C:\\w\\shop', provider: 'claude' }]
  });
  assert.equal(rows.some(row => row.key === 'run:r2'), false, '아무 요청도 없던 실행은 올리지 않는다');
  assert.deepEqual(filterRecords(rows).map(row => row.key), ['task:t9', 'run:r1', 'talk:codexs2']);
  const counts = countKinds(rows);
  assert.deepEqual([counts.all, counts.task, counts.request, counts.talk], [3, 1, 1, 2]);
  assert.deepEqual(filterRecords(rows, { folder: 'c:/w/batch' }).map(row => row.key), ['talk:codexs2']);
  assert.deepEqual(withDays(filterRecords(rows), NOW).filter(row => row.day).map(row => row.day), ['오늘', '어제']);
});

test('기록: 전체에서는 복사 알림을 빼고, 본문 없는 요청은 폴더와 에이전트로 부른다', async () => {
  const { buildRecords, filterRecords } = await load('records-model');
  const rows = buildRecords({
    runs: [{ id: 'r1', provider: 'claude', cwd: 'C:\\w\\shop', status: 'done', turns: [{}], startedAt: min(3) }],
    notices: [{ id: 'c', text: '경로를 복사했습니다.', kind: 'info', at: min(1) }, { id: 'e', text: '복사했습니다만 저장은 실패', kind: 'error', at: min(1) }, { id: 'n', text: '푸시했습니다.', kind: 'info', at: min(2) }],
    agentName: agent => ({ claude: 'Claude' })[agent]
  });
  assert.deepEqual(filterRecords(rows).map(row => row.title), ['복사했습니다만 저장은 실패', '푸시했습니다.', 'shop · Claude 요청']);
  assert.equal(filterRecords(rows, { kind: 'notice' }).length, 3, '알림에는 그대로 있다');
  assert.equal(filterRecords(rows, { query: '경로' }).length, 1, '찾으면 나온다');
});

test('설정 화면: 탭마다 첫 화면이 하나이고, 모르는 이름은 첫 화면으로 간다', async () => {
  const { homeOf, pageGroups, pageOf, settingsPages } = await load('settings-pages');
  const tabs = [...new Set(settingsPages.map(page => page.tab))];
  for (const tab of tabs) assert.equal(settingsPages.filter(page => page.tab === tab && page.home).length, 1, tab);
  assert.equal(new Set(settingsPages.map(page => page.id)).size, settingsPages.length);
  assert.equal(pageOf('workspace', 'nope'), homeOf('workspace'));
  assert.equal(pageOf('workspace', 'look'), homeOf('workspace'), '다른 탭의 화면 이름도 첫 화면으로 간다');
  assert.equal(pageGroups().flatMap(group => group.pages).length, settingsPages.length);
});

test('할 일: 제목과 폴더가 있어야 하고, 템플릿의 {할 일} 자리에 들어간다', async () => {
  const { isTemplate, mergeRequest, normalizeTodos, todoPrompt, todosIn } = await load('todo-model');
  const todos = normalizeTodos([{ id: 'a', title: ' 환불   재시도 ', note: '세 번', folder: 'C:\\w\\shop' }, { id: 'a', title: '겹친 id', folder: 'C:\\w' }, { title: '폴더 없음' }, null]);
  assert.equal(todos.length, 1);
  assert.equal(todos[0].title, '환불 재시도');
  assert.equal(todosIn(todos, 'c:/w/shop/').length, 1);
  assert.equal(todoPrompt(todos[0]), '환불 재시도\n\n세 번');
  assert.equal(mergeRequest('먼저 테스트.\n\n{할 일}\n\n끝나면 요약.', '$& 고치기'), '먼저 테스트.\n\n$& 고치기\n\n끝나면 요약.');
  assert.equal(mergeRequest('먼저 테스트.', '고치기'), '먼저 테스트.\n\n고치기');
  assert.equal(isTemplate({ prompt: 'x' }), true);
  assert.equal(isTemplate({ builtIn: true, prompt: 'x' }), false);
  assert.equal(isTemplate({ name: '그냥 프로필' }), false);
});

test('프로필: 템플릿 칸은 에이전트 실행 도구에만 남는다', async () => {
  const { normalizeProfile } = await load('profiles');
  const raw = { id: 'custom-p1', name: '버그', prompt: ' 고쳐 줘 ', worktree: true, presetId: 'impl-review' };
  const agent = normalizeProfile({ ...raw, launcher: 'claude' }), shell = normalizeProfile({ ...raw, launcher: 'pwsh' });
  assert.deepEqual([agent.prompt, agent.worktree, agent.presetId], ['고쳐 줘', true, 'impl-review']);
  assert.deepEqual([shell.prompt, shell.worktree, shell.presetId], [undefined, undefined, undefined]);
  assert.equal(normalizeProfile({ ...raw, launcher: 'claude', presetId: '../x' }).presetId, undefined);
});

test('웹 채팅 답: 보낸 글·주소·짧은 글·오래된 것은 답으로 보지 않고 한 번만 묻는다', async () => {
  const { isChatReply } = await load('chat-bridge');
  const answer = '원인은 재시도 때 트랜잭션이 이미 닫힌 것입니다.';
  const trip = { at: NOW - 60000, sent: '이 오류의 원인을 알려 줘. 스택은 아래와 같다.', offered: '' };
  const ask = (value, own = trip) => isChatReply(value, own, { now: NOW });
  assert.equal(ask(answer), true);
  assert.equal(ask(answer, null), false);
  assert.equal(ask(trip.sent), false);
  assert.equal(ask('네'), false);
  assert.equal(ask('https://chatgpt.com/c/0123456789abcdef'), false);
  assert.equal(ask(answer, { ...trip, offered: answer }), false);
  assert.equal(ask(answer, { ...trip, at: NOW - 31 * 60000 }), false);
});

test('자동 고침: 고른 횟수까지만 승인 대기 단계를 더하고, 0이면 아무것도 하지 않는다', async () => {
  const { createDagRun, applyNodeEvent, nextRunnable } = await load('dag');
  const { repairAfterFailure } = await load('auto-repair');
  const make = limit => Object.assign(createDagRun({ ctx: { profiles: ['unit'] }, integrate: false, plan: { goal: '고침', nodes: [{ id: 'b', title: 'B', instruction: 'do', scope: { write: ['b/**'] }, dependsOn: [], verify: { profile: 'unit', required: true } }] } }), { repairLimit: limit });
  const fail = (run, id, error) => {
    nextRunnable(run);
    const node = run.nodes.find(item => item.id === id);
    applyNodeEvent(run, { nodeId: id, type: 'start' });
    const attempt = node.attempt;
    applyNodeEvent(run, { nodeId: id, attempt, type: 'prepared', branch: id, worktreePath: 'wt/' + id, startSha: '0' });
    applyNodeEvent(run, { nodeId: id, attempt, type: 'agent-done' });
    applyNodeEvent(run, { nodeId: id, attempt, type: 'checked', headSha: 's', changed: ['b/1.js'], dirty: false, violations: [] });
    applyNodeEvent(run, { nodeId: id, attempt, type: 'verify-result', verdict: '실패', profile: 'unit', error });
    return node;
  };
  const off = make(0);
  fail(off, 'b', '기대 1, 실제 2');
  assert.equal(off.status, 'blocked');
  assert.equal(repairAfterFailure(off, NOW), null);
  assert.equal(off.nodes.length, 1);

  const run = make(1), node = fail(run, 'b', '기대 1, 실제 2');
  assert.equal(repairAfterFailure(run, NOW)?.action, 'repair-node-added');
  assert.equal(run.nodes.length, 2);
  assert.ok(run.nodes.every(item => item.gate && !item.gateApproved), '더한 단계와 다시 할 단계 모두 승인을 기다린다');
  assert.equal(node.status, 'pending');
  assert.equal(repairAfterFailure(run, NOW), null, '같은 실패에 두 번 더하지 않는다');
  assert.equal(run.nodes.length, 2);
});
