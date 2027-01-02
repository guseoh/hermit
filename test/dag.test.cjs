// U5-B: DAG 순수 로직(renderer/core/dag.mjs), 쓰기 범위 glob(scope-glob.mjs), 계획 펜스(plan-fence.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', file)).href);
const node = (id, extra = {}) => ({ id, title: id, instruction: id + ' 하기', scope: { write: [id + '/**'] }, dependsOn: [], ...extra });

test('진행을 막은 선행 단계는 중복 없이 찾고 완료·건너뜀 뒤의 이전 실패는 제외한다', async () => {
  const { blockingSteps } = await load('dag.mjs');
  const nodes = [
    node('x', { status: 'failed' }), node('y', { status: 'blocked', blockedReason: 'gate' }),
    node('a', { status: 'pending', dependsOn: ['x', 'y'] }), node('b', { status: 'pending', dependsOn: ['x'] }),
    node('end', { status: 'pending', dependsOn: ['a', 'b'] })
  ];
  const blockers = () => blockingSteps(nodes, 'end').map(n => n.id);
  assert.deepEqual(blockers(), ['x', 'y']);
  nodes[2].status = 'skipped';
  assert.deepEqual(blockers(), ['x']);
  nodes[3].status = 'done';
  assert.deepEqual(blockers(), []);
  nodes[3].status = 'pending';
  nodes[3].dependsOn = ['end', 'missing'];
  assert.deepEqual(blockers(), []);
});

test('scope-glob: 상대 glob만 받고 **·*·?·{}·폴더 이름을 판정한다(대소문자·역슬래시 무시)', async () => {
  const { validGlob, compileScope, outOfScope } = await load('scope-glob.mjs');
  for (const bad of ['', '/etc/x', 'C:/x', 'c:\\x', '../x', 'a/../b', 'a\nb', 'x'.repeat(201)]) assert.equal(validGlob(bad), false, bad);
  for (const good of ['src/**', 'src\\api\\*.js', '*.md', 'docs', 'a/{b,c}/d?.ts']) assert.equal(validGlob(good), true, good);
  const inside = compileScope(['src/api/**', '*.md', 'docs', 'test/{unit,e2e}/*.cjs', 'lib/?.js']);
  for (const yes of ['src/api/a.js', 'SRC\\API\\deep\\b.js', 'README.md', 'docs', 'docs/x/y.md', 'test/unit/a.cjs', 'lib/a.js']) assert.equal(inside(yes), true, yes);
  for (const no of ['src/apix/a.js', 'src/a.js', 'sub/README.md', 'docs2/a', 'test/other/a.cjs', 'test/unit/x/a.cjs', 'lib/ab.js']) assert.equal(inside(no), false, no);
  assert.equal(compileScope([])('anything/at/all'), true, '빈 범위는 제한 없음');
  assert.deepEqual(outOfScope(['src/api/a.js', 'package.json', 'src/b.js'], ['src/api/**']), ['package.json', 'src/b.js']);
});

test('scope-glob: 범위 겹침은 보수적으로 본다', async () => {
  const { scopesOverlap } = await load('scope-glob.mjs');
  assert.equal(scopesOverlap(['src/api/**'], ['src/db/**']), false);
  assert.equal(scopesOverlap(['src/**'], ['src/db/**']), true);
  assert.equal(scopesOverlap(['src/api'], ['src/api2/**']), false, '폴더 이름 앞부분만 같은 것은 다른 폴더');
  assert.equal(scopesOverlap(['src/a.js'], ['src/b.js']), false);
  assert.equal(scopesOverlap(['src/a*.js'], ['src/b.js']), true, '와일드카드 단계는 모르므로 겹친다고 본다');
  assert.equal(scopesOverlap([], ['src/**']), true, '제한 없음은 모두와 겹친다');
  assert.equal(scopesOverlap(['*.md'], ['src/**']), true);
});

test('plan-fence: 마지막 hermit-plan 펜스를 읽고, 스트리밍 중·깨진 JSON·모양 오류를 구별한다', async () => {
  const { parsePlanFence, findPlanFence, planHash } = await load('plan-fence.mjs');
  const plan = { version: 1, goal: 'g', nodes: [node('a')] };
  const text = '설명\n```hermit-plan\n{"nodes":[]}\n```\n고친 계획:\n```hermit-plan\n' + JSON.stringify(plan) + '\n```\n끝';
  const parsed = parsePlanFence(text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.plan.nodes[0].id, 'a', '마지막 펜스가 이긴다');
  assert.equal(parsed.hash, planHash(parsed.plan));
  assert.match(parsed.hash, /^[0-9a-f]{16}$/);
  assert.notEqual(planHash({ nodes: [node('b')] }), parsed.hash);
  assert.deepEqual(parsePlanFence('그냥 답').error, 'none');
  assert.deepEqual(parsePlanFence('```js\n{}\n```').error, 'none', '다른 언어 펜스는 계획이 아니다');
  assert.equal(parsePlanFence('```hermit-plan\n{"nodes":[').error, 'incomplete');
  assert.match(parsePlanFence('```hermit-plan\n{nodes: 1}\n```').error, /JSON/);
  assert.match(parsePlanFence('```hermit-plan\n[]\n```').error, /객체/);
  assert.match(parsePlanFence('```hermit-plan\n{"version":2,"nodes":[]}\n```').error, /버전/);
  assert.match(parsePlanFence('```hermit-plan\n{"goal":"x"}\n```').error, /nodes/);
  assert.match(parsePlanFence('```hermit-plan\n{"nodes":[],"pad":"' + 'x'.repeat(33 * 1024) + '"}\n```').error, /32KB/);
  assert.equal(findPlanFence('~~~~hermit-plan\n{"nodes":[]}\n~~~~').open, false, '물결 펜스도 읽는다');
  assert.equal(parsePlanFence('````hermit-plan\n{"nodes":[]}\n```\n````').error.startsWith('JSON'), true, '여는 줄보다 짧은 닫는 줄은 내용으로 본다');
});

test('plan-fence: 리드 지시문은 형식 예시와 쓸 수 있는 CLI·프로필·역할을 담는다', async () => {
  const { leadInstructions, parsePlanFence } = await load('plan-fence.mjs');
  const text = leadInstructions({ providers: ['claude', 'codex'], profiles: ['단위 테스트'], roles: [{ id: 'implement', title: '구현' }] });
  assert.match(text, /claude, codex/);
  assert.match(text, /단위 테스트/);
  assert.match(text, /implement\(구현\)/);
  assert.equal(parsePlanFence(text).ok, true, '지시문 속 예시는 형식대로 읽힌다');
});

test('validatePlan: id·의존·순환·CLI·모델·effort·범위를 검사하고 단과 위상 순서를 낸다', async () => {
  const { validatePlan } = await load('dag.mjs');
  const ok = validatePlan({ nodes: [node('db'), node('api', { dependsOn: ['db'] }), node('web', { dependsOn: ['db'] }), node('e2e', { dependsOn: ['api', 'web'], scope: { write: [] } })] },
    { providers: ['claude', 'codex'] });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.deepEqual(ok.order, ['db', 'api', 'web', 'e2e']);
  assert.deepEqual(ok.levels, [['db'], ['api', 'web'], ['e2e']]);
  assert.ok(ok.warnings.some(w => w.nodeId === 'e2e' && /제한 없음/.test(w.text)));
  assert.deepEqual(ok.exclusive, [], 'e2e는 api·web에 기대므로 동시에 돌 일이 없다');

  const cycle = validatePlan({ nodes: [node('a', { dependsOn: ['c'] }), node('b', { dependsOn: ['a'] }), node('c', { dependsOn: ['b'] })] });
  assert.equal(cycle.ok, false);
  assert.ok(cycle.errors.some(e => /순환.*a, b, c/.test(e.text)));

  const bad = validatePlan({ nodes: [
    node('A'), node('dup'), node('dup'), node('self', { dependsOn: ['self'] }), node('ghost', { dependsOn: ['nope'] }),
    node('cli', { provider: 'gemini' }), node('missing', { provider: 'agy' }), node('model', { model: 'gpt 5; rm' }),
    node('effort', { provider: 'codex', effort: 'max' }), node('glob', { scope: { write: ['../x'] } }), node('empty', { instruction: '' })
  ] }, { providers: ['claude', 'codex'], capabilities: { codex: { effort: { values: ['low', 'medium', 'high', 'xhigh'] } } } });
  const by = id => bad.errors.filter(e => e.nodeId === id).map(e => e.text).join(' ');
  assert.match(bad.errors.map(e => e.text).join(' '), /'A'/);
  assert.match(by('dup'), /겹칩니다/);
  assert.match(by('self'), /자기 자신/);
  assert.match(by('ghost'), /nope/);
  assert.match(by('cli'), /알 수 없는 CLI/);
  assert.match(by('missing'), /agy를 쓸 수 없습니다/);
  assert.match(by('model'), /모델/);
  assert.match(by('effort'), /max/);
  assert.match(by('glob'), /상대 경로/);
  assert.match(by('empty'), /지시/);
  assert.equal(validatePlan({ nodes: Array.from({ length: 13 }, (_, i) => node('n' + i)) }).ok, false, '13개는 넘친다');
  assert.equal(validatePlan({ nodes: [] }).ok, false);
});

test('validatePlan: 의존 경로가 없는 노드의 범위가 겹치면 경고하고 exclusive로 묶는다. 프로필이 없으면 경고', async () => {
  const { validatePlan } = await load('dag.mjs');
  const result = validatePlan({ nodes: [node('a', { scope: { write: ['src/**'] } }), node('b', { scope: { write: ['src/b/**'] }, verify: { profile: '없는 프로필' } }), node('c', { scope: { write: ['src/c.js'] }, dependsOn: ['a'] })] }, { profiles: ['단위 테스트'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.exclusive, [['a', 'b']], 'a·c는 의존 관계라 제외, b·c는 범위가 다르다');
  assert.ok(result.warnings.some(w => w.nodeId === 'b' && /없는 프로필/.test(w.text)));
});

const makeRun = async (nodes, extra = {}) => {
  const { createDagRun } = await load('dag.mjs');
  return createDagRun({ plan: { goal: '목표', nodes }, hash: 'h', cwd: 'C:\\repo', baseSha: 'a'.repeat(40), baseBranch: 'main', now: 1700000000000, rand: () => 0.123456, ...extra });
};

test('createDagRun: 검증된 계획으로 실행을 만들고, 틀린 계획은 거부한다', async () => {
  const { createDagRun } = await load('dag.mjs');
  const run = await makeRun([node('a'), node('b', { dependsOn: ['a'] })], { maxParallel: 9 });
  assert.match(run.id, /^pipe-\d{13}-[a-z0-9]{5}$/);
  assert.equal(run.kind, 'dag');
  assert.equal(run.maxParallel, 4, '최대 4');
  assert.deepEqual(run.nodes.map(n => [n.id, n.status, n.attempt]), [['a', 'pending', 0], ['b', 'pending', 0]]);
  assert.throws(() => createDagRun({ plan: { nodes: [node('a', { dependsOn: ['a'] })] } }), /계획이 올바르지 않습니다/);
  assert.equal((await makeRun([node('a')])).maxParallel, 2, '기본 2');
});

test('nextRunnable: 의존이 끝난 노드만, maxParallel과 범위 겹침을 지켜 고른다', async () => {
  const { nextRunnable, applyNodeEvent } = await load('dag.mjs');
  const run = await makeRun([node('a'), node('b'), node('c', { scope: { write: ['a/x/**'] } }), node('d', { dependsOn: ['a'] })], { maxParallel: 2 });
  assert.deepEqual(nextRunnable(run), ['a', 'b'], 'c는 a와 범위가 겹치고 자리도 없다');
  for (const id of ['a', 'b']) applyNodeEvent(run, { type: 'start', nodeId: id });
  assert.deepEqual(nextRunnable(run), []);
  // b가 끝나면 자리가 나지만 c는 a와 겹쳐 아직 못 돈다.
  const b = run.nodes.find(n => n.id === 'b');
  applyNodeEvent(run, { type: 'prepared', nodeId: 'b', attempt: 1, branch: 'agent/b', startSha: 's' });
  applyNodeEvent(run, { type: 'agent-done', nodeId: 'b', attempt: 1 });
  applyNodeEvent(run, { type: 'checked', nodeId: 'b', attempt: 1, changed: ['b/x.js'] });
  assert.equal(b.status, 'done');
  assert.deepEqual(nextRunnable(run), []);
  applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 1 });
  applyNodeEvent(run, { type: 'checked', nodeId: 'a', attempt: 1 });
  assert.deepEqual(nextRunnable(run), ['c', 'd']);
});

test('applyNodeEvent: 늦은 이벤트는 버리고, 충돌·커밋 안 함·범위 밖·검증을 막힘·실패로 나눈다', async () => {
  const { applyNodeEvent, nextRunnable } = await load('dag.mjs');
  const run = await makeRun([node('a', { verify: { profile: '단위 테스트' } }), node('b', { dependsOn: ['a'] })]);
  nextRunnable(run);
  assert.deepEqual(applyNodeEvent(run, { type: 'start', nodeId: 'a' }).actions, ['prepare:a']);
  const a = run.nodes[0];
  assert.equal(applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 0 }).ignored, true, '지난 시도');
  assert.deepEqual(applyNodeEvent(run, { type: 'prepared', nodeId: 'a', attempt: 1, branch: 'agent/a', worktreePath: 'C:\\w\\a', startSha: 's1' }).actions, ['launch:a']);
  applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 1 });
  assert.deepEqual(applyNodeEvent(run, { type: 'checked', nodeId: 'a', attempt: 1, dirty: true }).actions, ['report:a', 'schedule']);
  assert.deepEqual([a.status, a.blockedReason], ['blocked', 'uncommitted']);
  assert.equal(run.status, 'blocked');
  assert.deepEqual(applyNodeEvent(run, { type: 'committed', nodeId: 'a', attempt: 1 }).actions, ['check:a']);
  applyNodeEvent(run, { type: 'checked', nodeId: 'a', attempt: 1, violations: ['package.json'] });
  assert.deepEqual([a.status, a.blockedReason, a.scopeViolations], ['blocked', 'scope', ['package.json']]);
  applyNodeEvent(run, { type: 'accept-scope', nodeId: 'a', attempt: 1 });
  assert.deepEqual(applyNodeEvent(run, { type: 'checked', nodeId: 'a', attempt: 1, violations: ['package.json'], headSha: 'h1' }).actions, ['verify:a'], '받아들인 뒤에는 검증으로');
  applyNodeEvent(run, { type: 'verify-result', nodeId: 'a', attempt: 1, verdict: '실패' });
  assert.deepEqual([a.status, a.error], ['failed', '검증 실패']);
  assert.equal(applyNodeEvent(run, { type: 'verify-result', nodeId: 'a', attempt: 1, verdict: '통과' }).ignored, true, '끝난 노드에 늦은 결과');
});

test('applyNodeEvent: merge 충돌은 막힘, 직접 해결하면 다시 시작한다', async () => {
  const { applyNodeEvent, nextRunnable } = await load('dag.mjs');
  const run = await makeRun([node('a')]);
  nextRunnable(run);
  applyNodeEvent(run, { type: 'start', nodeId: 'a' });
  applyNodeEvent(run, { type: 'prepared', nodeId: 'a', attempt: 1, conflict: true, files: ['x.js'] });
  assert.deepEqual([run.nodes[0].status, run.nodes[0].blockedReason, run.nodes[0].conflictFiles], ['blocked', 'conflict', ['x.js']]);
  assert.deepEqual(applyNodeEvent(run, { type: 'resolved-conflict', nodeId: 'a', attempt: 1, startSha: 's2' }).actions, ['launch:a']);
  assert.equal(run.nodes[0].startSha, 's2');
});

test('gate·건너뛰기·통합 상태: skipped는 의존을 채우고, 모두 끝나면 integrating', async () => {
  const { applyNodeEvent, nextRunnable, integrationBranches, dagProgress } = await load('dag.mjs');
  const run = await makeRun([node('a'), node('b', { gate: true }), node('c', { dependsOn: ['b'] })]);
  assert.deepEqual(nextRunnable(run), ['a']);
  assert.deepEqual([run.nodes[1].status, run.nodes[1].blockedReason], ['blocked', 'gate']);
  applyNodeEvent(run, { type: 'start', nodeId: 'a' });
  applyNodeEvent(run, { type: 'skip', nodeId: 'b' });
  assert.deepEqual(nextRunnable(run), ['c'], 'b를 건너뛰면 c가 돈다');
  applyNodeEvent(run, { type: 'start', nodeId: 'c' });
  for (const id of ['a', 'c']) {
    applyNodeEvent(run, { type: 'prepared', nodeId: id, attempt: 1, branch: 'agent/' + id });
    applyNodeEvent(run, { type: 'agent-done', nodeId: id, attempt: 1 });
    applyNodeEvent(run, { type: 'checked', nodeId: id, attempt: 1 });
  }
  assert.equal(run.status, 'integrating');
  assert.deepEqual(integrationBranches(run).map(item => item.branch), ['agent/a', 'agent/c']);
  assert.equal(dagProgress(run).text, '노드 3/3');
});

test('자동 진행을 끄면 의존 노드는 하나씩 승인받는다', async () => {
  const { applyNodeEvent, nextRunnable } = await load('dag.mjs');
  const run = await makeRun([node('a'), node('b', { dependsOn: ['a'] })], { autoAdvance: false });
  assert.deepEqual(nextRunnable(run), ['a'], '첫 노드는 계획 승인으로 시작');
  applyNodeEvent(run, { type: 'start', nodeId: 'a' });
  applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 1 });
  applyNodeEvent(run, { type: 'checked', nodeId: 'a', attempt: 1 });
  assert.deepEqual(nextRunnable(run), []);
  assert.equal(run.nodes[1].blockedReason, 'gate');
  applyNodeEvent(run, { type: 'approve-gate', nodeId: 'b' });
  assert.deepEqual(nextRunnable(run), ['b']);
});

test('rerunNode: 실패 노드는 그 노드만, 뒤 노드가 결과를 쓴 done 노드는 묻고, 실행 중이면 거부한다', async () => {
  const { applyNodeEvent, nextRunnable, rerunNode, dependencyBranches } = await load('dag.mjs');
  const run = await makeRun([node('a'), node('b', { dependsOn: ['a'] }), node('c', { dependsOn: ['b'] })]);
  const finish = id => {
    nextRunnable(run);
    applyNodeEvent(run, { type: 'start', nodeId: id });
    const attempt = run.nodes.find(n => n.id === id).attempt;
    applyNodeEvent(run, { type: 'prepared', nodeId: id, attempt, branch: 'agent/' + id + '-' + attempt });
    applyNodeEvent(run, { type: 'agent-done', nodeId: id, attempt });
    applyNodeEvent(run, { type: 'checked', nodeId: id, attempt });
  };
  finish('a');
  finish('b');
  assert.deepEqual(dependencyBranches(run, 'c'), [{ nodeId: 'b', branch: 'agent/b-1' }]);
  nextRunnable(run);
  applyNodeEvent(run, { type: 'start', nodeId: 'c' });
  assert.equal(rerunNode(run, 'a', { withDependents: true }).error, 'running-dependents');
  applyNodeEvent(run, { type: 'agent-failed', nodeId: 'c', attempt: 1, error: '한도 소진' });
  assert.equal(run.status, 'blocked');
  assert.deepEqual(rerunNode(run, 'c'), { ok: true, reset: ['c'] });
  assert.equal(run.nodes[2].attempt, 1, '시도 번호는 이어진다');
  const ask = rerunNode(run, 'a');
  assert.equal(ask.needsConfirm, true);
  assert.deepEqual(ask.dependents, ['b']);
  assert.deepEqual(rerunNode(run, 'a', { withDependents: true }).reset, ['a', 'b']);
  assert.deepEqual(run.nodes.map(n => n.status), ['pending', 'pending', 'pending']);
  assert.equal(rerunNode(run, 'a').error, 'not-started');
  finish('a');
  assert.equal(run.nodes[0].attempt, 2);
  assert.equal(run.nodes[0].branch, 'agent/a-2');
});

test('U6: provider-unavailable 이벤트는 worktree 전에만 노드를 막고, pinned는 계획에 남는다', async () => {
  const { createDagRun, nextRunnable, applyNodeEvent, normalizeNode } = await import(require('node:url').pathToFileURL(require('node:path').join(__dirname, '..', 'renderer', 'core', 'dag.mjs')).href);
  assert.equal(normalizeNode({ id: 'a', pinned: true }).pinned, true);
  assert.equal(normalizeNode({ id: 'a', pinned: 'yes' }).pinned, false);
  const run = createDagRun({ plan: { nodes: [{ id: 'a', instruction: 'x', provider: 'claude', pinned: true }, { id: 'b', instruction: 'y', dependsOn: ['a'] }] }, cwd: 'C:\r', baseSha: 'a'.repeat(40) });
  assert.equal(run.nodes[0].pinned, true);
  for (const id of nextRunnable(run)) applyNodeEvent(run, { type: 'start', nodeId: id });
  const result = applyNodeEvent(run, { type: 'provider-unavailable', nodeId: 'a', attempt: 1, error: 'Claude 한도 소진' });
  assert.deepEqual(result.actions, ['report:a', 'schedule']);
  assert.deepEqual([run.nodes[0].status, run.nodes[0].blockedReason, run.nodes[0].error, run.status], ['blocked', 'provider-unavailable', 'Claude 한도 소진', 'blocked']);
  assert.equal(applyNodeEvent(run, { type: 'provider-unavailable', nodeId: 'a', attempt: 1 }).ok, false, '막힌 노드에 다시 오면 무시');
});

test('U6-D addCliNode: 리드 CLI 임시 노드는 범위 없이 모든 노드와 배타, 끝난 실행·잘못된 값은 거절', async () => {
  const { createDagRun, addCliNode, nextRunnable, applyNodeEvent } = await load('dag.mjs');
  const run = createDagRun({ plan: { goal: 'g', nodes: [node('a'), node('b')] }, maxParallel: 4 });
  assert.equal(addCliNode(run, { provider: 'gpt', instruction: 'x' }).error, 'invalid-provider');
  assert.equal(addCliNode(run, { provider: 'codex', instruction: '  ' }).error, 'empty-instruction');
  const added = addCliNode(run, { provider: 'Codex', title: '테스트 보강', instruction: '테스트를 더한다' });
  assert.deepEqual([added.ok, added.node.id, added.node.kind, added.node.provider, added.node.pinned, added.node.scope.write, added.node.status, added.actions],
    [true, 'cli-1', 'cli', 'codex', true, [], 'pending', ['schedule']]);
  assert.deepEqual(run.order, ['a', 'b', 'cli-1']);
  assert.deepEqual(run.exclusive.filter(pair => pair.includes('cli-1')), [['a', 'cli-1'], ['b', 'cli-1']]);
  assert.deepEqual(nextRunnable(run), ['a', 'b'], '범위가 없으니 다른 노드가 도는 동안은 미룬다');
  assert.equal(addCliNode(run, { provider: 'claude', instruction: 'y' }).node.id, 'cli-2');
  // 통합을 시작한 실행에는 더하지 않는다.
  for (const id of ['a', 'b']) {
    const n = run.nodes.find(x => x.id === id);
    applyNodeEvent(run, { type: 'skip', nodeId: id, attempt: n.attempt });
  }
  run.integration = { status: 'ready' };
  assert.equal(addCliNode(run, { provider: 'claude', instruction: 'z' }).error, 'run-finished');
  assert.equal(addCliNode({ kind: 'pipeline' }, { provider: 'claude', instruction: 'z' }).error, 'not-dag');
});

test('diamond retry joins B2 and C1 once, rejects stale approval and late success',async()=>{
  const {applyNodeEvent,nextRunnable,rerunNode}=await load('dag.mjs');
  const run=await makeRun([node('a'),node('b',{dependsOn:['a']}),node('c',{dependsOn:['a']}),node('d',{dependsOn:['b','c'],gate:true})],{maxParallel:2});
  const send=(nodeId,type,attempt)=>applyNodeEvent(run,{nodeId,type,attempt});
  const finish=(id,n)=>{
    assert.ok(send(id,'prepared',n).ok);
    assert.ok(send(id,'agent-done',n).ok);
    assert.ok(send(id,'checked',n).ok);
  };
  nextRunnable(run);send('a','start');finish('a',1);
  nextRunnable(run);send('b','start');send('c','start');
  send('b','agent-failed',1);finish('c',1);
  assert.ok(rerunNode(run,'b').ok);
  assert.deepEqual(nextRunnable(run),['b']);
  send('b','start');
  assert.equal(send('b','agent-done',1).ok,false);
  finish('b',2);
  assert.deepEqual(nextRunnable(run),[]);
  assert.equal(send('d','approve-gate',-1).ok,false);
  assert.ok(send('d','approve-gate',0).ok);
  assert.deepEqual(nextRunnable(run),['d']);
  assert.ok(send('d','start').ok);
  assert.equal(send('d','start').ok,false);
  assert.deepEqual(run.nodes.find(n=>n.id==='d').inputAttempts,{b:2,c:1});
  assert.deepEqual(run.nodes.find(n=>n.id==='b').history.map(h=>h.result),['failed','done']);
  assert.equal(run.nodes.find(n=>n.id==='c').history.length,1);
  send('d','aborted',1);
  assert.equal(send('d','agent-done',1).ok,false);
});

test('새 단계 멈춤: 도는 단계는 끝까지 가고, 이어 가면 남은 단계만 시작한다', async () => {
  const { activeCount, applyNodeEvent, createDagRun, nextRunnable, setPaused } = await load('dag.mjs');
  const run = createDagRun({ plan: { version: 1, goal: 'g', nodes: [node('a'), node('b', { dependsOn: ['a'] }), node('c', { dependsOn: ['b'] })] }, cwd: 'C:/r' });
  assert.deepEqual(nextRunnable(run), ['a']);
  applyNodeEvent(run, { type: 'start', nodeId: 'a' });
  assert.equal(setPaused(run, true, 7), true);
  assert.equal(setPaused(run, true), false, '두 번 눌러도 그대로다');
  assert.deepEqual(run.paused, { at: 7 });
  applyNodeEvent(run, { type: 'launched', nodeId: 'a', attempt: 1, taskId: 't' });
  applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 1 });
  applyNodeEvent(run, { type: 'checked', nodeId: 'a', attempt: 1, headSha: 'a'.repeat(40), changed: [] });
  assert.equal(run.nodes[0].status, 'done', '멈춘 사이 끝난 단계의 결과는 남는다');
  assert.deepEqual([nextRunnable(run), activeCount(run)], [[], 0]);
  assert.equal(setPaused(run, false), true);
  assert.deepEqual(nextRunnable(run), ['b']);
  run.status = 'aborted';
  assert.equal(setPaused(run, true), false);
});

test('멈춘 단계에 늦게 온 완료는 새 시도를 덮지 않고, 이번만 고른 담당은 한 번만 쓴다', async () => {
  const { applyNodeEvent, createDagRun, nextRunnable, rerunNode } = await load('dag.mjs');
  const { resolveAssignment, assignmentLabel } = await load('agent-policy.mjs');
  const run = createDagRun({ plan: { version: 1, goal: 'g', nodes: [node('a', { provider: 'claude' })] }, cwd: 'C:/r' }), a = run.nodes[0];
  nextRunnable(run); applyNodeEvent(run, { type: 'start', nodeId: 'a' }); applyNodeEvent(run, { type: 'launched', nodeId: 'a', attempt: 1, taskId: 't' });
  assert.equal(applyNodeEvent(run, { type: 'aborted', nodeId: 'a', attempt: 1 }).ok, true);
  assert.deepEqual([a.status, a.error, run.status], ['failed', '중단됨', 'blocked']);
  assert.equal(applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 1 }).ok, false);
  assert.equal(rerunNode(run, 'a', { once: { provider: 'codex', model: 'gpt-x', effort: 'high' } }).ok, true);
  const given = resolveAssignment(a, { remaining: () => 1 });
  assert.deepEqual([given.provider, given.model, given.effort, given.reason], ['codex', 'gpt-x', 'high', 'once'], '한도가 적어도 고른 것을 쓴다');
  assert.equal(assignmentLabel(given), '이번만 Codex · gpt-x');
  assert.deepEqual([a.provider, a.pinned], ['claude', false], '계획의 담당은 그대로다');
  nextRunnable(run); applyNodeEvent(run, { type: 'start', nodeId: 'a' });
  assert.equal(a.attempt, 2);
  assert.equal(applyNodeEvent(run, { type: 'agent-done', nodeId: 'a', attempt: 1 }).ok, false, '지난 시도의 늦은 완료');
  applyNodeEvent(run, { type: 'agent-failed', nodeId: 'a', attempt: 2 });
  rerunNode(run, 'a');
  assert.equal(a.once, null, '그냥 다시 실행하면 계획대로다');
  rerunNode(run, 'a', { once: { provider: '없는 것' } });
  assert.equal(a.once, null);
});
