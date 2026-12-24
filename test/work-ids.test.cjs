// 작업 식별자(설계 4.1)와 실행 계약(3.1·3.6).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'renderer', file)).href);

test('옛 저장본: 이어받은 세션은 같은 작업, 두 번 읽어도 번호와 개수가 그대로다', async () => {
  const { ensureWorkIds, idsOf, sessionsOfWork } = await load('core/work-ids.mjs');
  // 새 것이 앞에 오는 저장본(순서에 기대지 않는다). c → b → a로 이어받았고 d는 따로다. e의 원본은 지워졌다.
  const saved = () => [{ id: 'c', handoffFrom: 'b' }, { id: 'd', sessionId: 'claude-1' }, { id: 'b', handoffFrom: 'a' }, { id: 'a' }, { id: 'e', handoffFrom: 'gone' }];
  const once = saved();
  assert.equal(ensureWorkIds(once), 5);
  assert.deepEqual(once.map(task => task.workId), ['a', 'd', 'a', 'a', 'e']);
  const twice = JSON.parse(JSON.stringify(once));
  assert.equal(ensureWorkIds(twice), 0);
  assert.deepEqual(twice, once);
  // 저장하지 못하고 옛 저장본을 다시 읽어도 같은 답이다.
  const again = saved();
  ensureWorkIds(again);
  assert.deepEqual(again, once);
  // 원본을 지워도 이어받은 세션의 작업은 바뀌지 않는다.
  const rest = JSON.parse(JSON.stringify(once.filter(task => task.id !== 'a')));
  assert.equal(ensureWorkIds(rest), 0);
  assert.equal(sessionsOfWork(rest, 'a').length, 2);
  assert.deepEqual(idsOf(once[1]), { workId: 'd', sessionId: 'd', conversationId: 'claude-1' });
});

test('서로를 원본이라고 적은 깨진 저장본에서도 멈추지 않는다', async () => {
  const { ensureWorkIds } = await load('core/work-ids.mjs');
  const loop = [{ id: 'x', handoffFrom: 'y' }, { id: 'y', handoffFrom: 'x' }];
  assert.equal(ensureWorkIds(loop), 2);
  assert.ok(loop.every(task => ['x', 'y'].includes(task.workId)));
});

test('프로세스와 시도를 따로 적고, 앞 시도의 늦은 신호는 새 시도를 바꾸지 않는다', async () => {
  const { runEvents, createWorkStore } = await load('core/work-store.mjs');
  const run = { id: 'proc-2', agent: 'claude', hook: true, status: 'working', startedAt: 10, turnStartedAt: 20, lastEventAt: 20 };
  assert.deepEqual(runEvents(run, { attemptId: 'pipe-1/build/2' }).map(event => [event.generation, event.attemptId]), [['proc-2', 'pipe-1/build/2'], ['proc-2', 'pipe-1/build/2']]);
  assert.equal(runEvents(run)[0].attemptId, 'proc-2', '단계가 아닌 터미널');
  const store = createWorkStore({ now: () => 100 });
  store.run('p1', { ...run, id: 'proc-1' }, null, { attemptId: 'pipe-1/build/1' });
  store.run('p1', run, null, { attemptId: 'pipe-1/build/2' });
  store.signal('p1', { kind: 'turn-done', source: 'hook', generation: 'proc-1', attemptId: 'pipe-1/build/1' });
  assert.equal(store.view('p1').state, 'working');
  assert.equal(store.state('p1').attemptId, 'pipe-1/build/2');
});

test('적용 규칙: 지휘자·쓰기 범위·필수 검사·고침 한도와 실제 강제 여부를 말한다', async () => {
  const { runRules, commands, ownerOf, assignmentSource } = await load('core/run-contract.mjs');
  const { createDagRun } = await load('core/dag.mjs');
  const node = (id, extra) => ({ id, title: id, instruction: 'do', scope: { write: [] }, dependsOn: [], ...extra });
  const run = createDagRun({ ctx: { profiles: ['unit'] }, plan: { goal: 'g', nodes: [node('a', { scope: { write: ['a/**'] }, verify: { profile: 'unit', required: true } }), node('b')] } });
  run.repairLimit = 3;
  const rules = Object.fromEntries(runRules(run).map(rule => [rule.label, [rule.value, rule.enforced]]));
  assert.deepEqual(rules['지휘'], ['Hermit', 'before']);
  assert.deepEqual(rules['쓰기 범위'], ['1단계 지정 · 1단계 제한 없음', 'after'], '미리 막지 못하는 것을 막는다고 적지 않는다');
  assert.deepEqual(rules['필수 검사'], ['unit', 'after']);
  assert.deepEqual(rules['자동 고침'], ['0/3번 씀', 'before']);
  assert.equal(runRules({ ...run, nodes: [run.nodes[1]], repairLimit: 0 }).find(rule => rule.label === '필수 검사').enforced, 'none');
  assert.equal(ownerOf({}), 'hermit', '옛 저장본');
  assert.equal(commands({ owner: 'external' }), false);
  assert.equal(commands({ owner: '모르는 값' }), false, '모르는 지휘자의 실행을 우리 것으로 치지 않는다');
  assert.equal(assignmentSource({ assignment: { reason: 'project-role' } }), '프로젝트 역할');
  assert.equal(assignmentSource({ assignment: { reason: 'fallback:quota' } }), '대체 규칙');
});
