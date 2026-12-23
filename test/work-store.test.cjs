// 작업 저장소(renderer/core/work-store.mjs): 실제 실행 기록(main/runs.cjs)과 화면·셸 신호를 넣어 옛 판정과 같은 상태가 나오는지 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRunStore } = require('../main/runs.cjs');
const load = () => import('../renderer/core/work-store.mjs');
const model = () => import('../renderer/core/terminal-model.mjs');

async function world(agent = 'claude') {
  const { createWorkStore } = await load();
  const { classify } = await model();
  const timers = [];
  const w = { clock: 1_000_000, logged: [], old: { agent: 'shell' } };
  w.store = createWorkStore({ now: () => w.clock, onMismatch: item => w.logged.push(item), wait: fn => timers.push(fn) });
  w.runs = createRunStore({ now: () => w.clock, onChange: (run, change) => {
    w.store.run('p', run, change);
    if (run.status === 'ended') { w.store.signal('p', { kind: 'agent-exit', provider: 'shell', failure: run.exitCode ? { label: '실행 실패' } : null }); w.old = { agent: 'shell', tui: run.exitCode ? 'failed' : undefined }; return; }
    w.old = { ...w.old, agent: run.agent, runStatus: run.status, startedAt: run.startedAt, unseen: run.unseen, waitKind: run.waitKind, tui: ['working', 'waiting', 'done', 'failed'].includes(run.status) ? run.status : undefined };
  } });
  w.report = (kind, extra = {}) => { w.clock += 5000; w.runs.report({ kind, paneId: 'p', agent, ...extra }); };
  w.oldState = () => classify({ ...w.old, agentStartElapsedMs: w.clock - w.old.startedAt }).state;
  w.same = expected => { assert.equal(w.store.view('p').state, expected); assert.equal(w.oldState(), expected, '옛 판정'); };
  w.flush = () => { for (const fn of timers.splice(0)) fn(); };
  return w;
}

test('실행 기록만 넣어도 옛 판정과 같은 상태가 나온다', async () => {
  for (const agent of ['claude', 'codex', 'agy', 'custom']) {
    const w = await world(agent);
    w.report('run-start'); w.same('starting');
    w.clock += 5000; w.same('idle');
    w.report('turn-start'); w.same('working');
    w.report('turn-wait', { waitKind: 'permission' }); w.same('waiting');
    assert.equal(w.store.view('p').text, '승인 대기');
    w.report('turn-start'); w.same('working');
    w.report('turn-done'); w.same('done');
    w.store.signal('p', { kind: 'mark-seen' }); w.old.unseen = false; w.same('idle');
    w.report('turn-start'); w.report('turn-fail'); w.same('failed');
    w.report('turn-start'); w.report('turn-wait'); w.report('turn-idle'); w.same('idle');
    w.report('run-end', { exitCode: 3 }); w.same('failed');
    w.report('run-start'); w.clock += 5000; w.same('idle');
    w.report('run-end', { exitCode: 0 }); w.same('idle');
  }
});

test('중간 사건을 놓쳐도 다음 실행 기록 하나로 맞춰진다', async () => {
  const { createWorkStore } = await load();
  const store = createWorkStore({ now: () => 100_000 });
  store.run('p', { id: 'r', agent: 'claude', status: 'waiting', waitKind: 'permission', waitSeq: 3, startedAt: 1, lastEventAt: 90_000, hook: true });
  assert.deepEqual([store.view('p').state, store.view('p').waitingSince], ['waiting', 90_000]);
});

test('화면 읽기: 훅이 없으면 화면이, 있으면 훅이 정한다. 완료 뒤에도 화면이 돌면 작업 중', async () => {
  const w = await world('codex');
  w.report('run-start'); w.clock += 5000;
  const screen = value => w.store.signal('p', { kind: 'screen-state', screen: value });
  screen({ state: 'waiting', waitKind: 'approval', waitingSince: w.clock });
  assert.deepEqual([w.store.view('p').state, w.store.view('p').text], ['waiting', '승인 대기']);
  w.report('turn-start');
  assert.equal(w.store.view('p').state, 'working');
  w.report('turn-done'); screen({ state: null, busy: true });
  assert.equal(w.store.view('p').state, 'working');
  screen({ state: null, busy: false });
  assert.equal(w.store.view('p').state, 'done');
});

test('셸: 시작·명령·결과·종료', async () => {
  const { createWorkStore } = await load();
  let clock = 1000;
  const store = createWorkStore({ now: () => clock });
  const s = event => { clock += 100; store.signal('p', event); return store.view('p').state; };
  assert.equal(s({ kind: 'shell-pending' }), 'starting');
  assert.equal(s({ kind: 'shell-ready' }), 'idle');
  assert.equal(s({ kind: 'command-start', detail: 'npm test' }), 'running');
  assert.equal(s({ kind: 'command-end' }), 'idle');
  assert.equal(s({ kind: 'command-result', result: { ok: false, at: clock, duration: 10, command: 'npm test', seen: false } }), 'failed');
  assert.equal(s({ kind: 'mark-seen' }), 'idle');
  assert.equal(s({ kind: 'process-exit', exitCode: 1 }), 'failed');
  store.remove('p');
  assert.equal(store.view('p'), null);
});

test('어긋남은 이어질 때만 한 번 남긴다', async () => {
  const w = await world();
  w.report('run-start'); w.clock += 5000;
  assert.equal(w.store.compare('p', 'idle', undefined, () => 'idle'), true);
  assert.equal(w.store.compare('p', 'working', undefined, () => 'idle'), false);
  w.flush();
  assert.equal(w.logged.length, 0, '잠깐 어긋난 것은 남기지 않는다');
  w.store.compare('p', 'working', undefined, () => 'working');
  w.store.compare('p', 'working', undefined, () => 'working');
  w.flush();
  assert.deepEqual(w.logged.map(item => [item.old, item.next]), [['working', 'idle']]);
  w.store.compare('p', 'working', undefined, () => 'working');
  w.flush();
  assert.equal(w.logged.length, 1);
  assert.deepEqual(Object.keys(w.logged[0]).sort(), ['agent', 'at', 'next', 'old', 'screen', 'turn'], '이름·폴더·글은 남기지 않는다');
});
