const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => Promise.all([import('../renderer/views/run-graph.mjs'), import('../renderer/views/run-card.mjs')]);
const node = (id, dependsOn = [], more = {}) => ({ id, title: '단계 ' + id, status: 'done', dependsOn, ...more });
const dag = (nodes, more = {}) => ({ id: 'r', status: 'running', nodes, ...more });

test('그래프: 갈라지거나 합쳐질 때만 있고, 상태는 목록과 같다(1·4·12개, 옛 저장본)', async () => {
  const [{ graphShape }, { dagCardModel }] = await load();
  const shape = run => graphShape(run, dagCardModel(run).levels);
  assert.equal(shape(dag([node('a')])), null);
  assert.equal(shape(dag([node('a'), node('b', ['a']), node('c', ['b']), node('d', ['c'])])), null, '한 줄이면 목록');
  const states = ['done', 'running', 'failed', 'blocked', 'pending', 'verifying', 'skipped', 'ready'];
  const four = dag([node('a'), node('b', ['a'], { status: 'running' }), node('c', ['a'], { status: 'blocked', blockedReason: 'conflict' }), node('d', ['b', 'c'], { status: 'pending' })], { levels: [['a'], ['b', 'c'], ['d']], order: ['a', 'b', 'c', 'd'] });
  const twelve = dag(Array.from({ length: 12 }, (_, i) => node('n' + i, i < 4 ? [] : ['n' + (i - 4)], { status: states[i % 8], blockedReason: i % 2 ? 'gate' : undefined })));
  const old = dag([node('a'), node('b', ['a']), node('c', ['a'], { status: 'failed' })]); // levels·order가 없던 저장본
  for (const run of [four, twelve, old]) {
    const got = shape(run), list = new Map(dagCardModel(run).levels.flat().map(chip => [chip.id, chip.state]));
    assert.equal(got.nodes.length, run.nodes.length);
    for (const item of got.nodes) assert.equal(item.state, list.get(item.id), item.id);
  }
  assert.deepEqual([shape(four).rows, shape(four).cols, shape(four).edges.length], [3, 2, 4]);
  assert.equal(shape(dag([node('a', ['b']), node('b', ['a']), node('c')])), null, '돌고 도는 기록은 그리지 않는다');
  assert.equal(shape(dag(Array.from({ length: 13 }, (_, i) => node('n' + i)))), null);
});

test('그래프: 파이프라인의 병렬 단계도 갈래로 보인다', async () => {
  const [{ graphShape }, { pipelineCardModel }] = await load();
  const run = { id: 'p', status: 'running', currentIndex: 1, steps: [{ id: 's1', title: '설계', kind: 'agent', status: 'completed' },
    { id: 's2', title: '구현', kind: 'parallel', status: 'running', providers: ['claude', 'codex'], lanes: [{ provider: 'claude', status: 'done' }, { provider: 'codex', status: 'running' }] },
    { id: 's3', title: '검증', kind: 'verify', status: 'pending' }] };
  assert.deepEqual(graphShape(run, pipelineCardModel(run).levels).nodes.map(item => [item.id, item.state]), [['s1', 'done'], ['s2:claude', 'done'], ['s2:codex', 'working'], ['s3', 'idle']]);
  assert.equal(graphShape({ ...run, steps: run.steps.filter(step => step.kind !== 'parallel') }, []), null);
});

test('고른 단계: 막힌 것부터, 모르는 값은 모른다고 적는다', async () => {
  const [{ firstPick, stepFacts }] = await load();
  const run = dag([node('a', [], { status: 'running', attempt: 2, startedAt: 1000 }), node('b', [], { status: 'failed', attempt: 1, error: '첫 줄\n둘째 줄', verify: { profile: 'unit' }, verifyResult: { verdict: '실패' }, startedAt: 1000, endedAt: 73000 }), node('c', [], { status: 'blocked', blockedReason: 'gate' })]);
  assert.equal(firstPick(run), 'c');
  assert.equal(firstPick(dag(run.nodes.slice(0, 2))), 'b');
  assert.deepEqual(stepFacts(run, 'b'), { tries: '시도 1회', time: '1분 12초', check: '검사 실패 · unit', why: '첫 줄' });
  assert.deepEqual([stepFacts(run, 'a', 6000).time, stepFacts(run, 'a', 6000).check], ['5초', '검사 없음']);
  assert.equal(stepFacts(run, 'c').tries, '아직 시작 안 함');
  assert.equal(stepFacts(dag([node('x', [], { attempt: 1 })]), 'x').time, '시간 기록 없음');
  assert.equal(stepFacts(run, '없음'), null);
});
