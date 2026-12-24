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

test('훅이 기다리는 까닭을 말하지 않으면 입력 대기로 지어내지 않는다', async () => {
  const { createWorkStore } = await load();
  const store = createWorkStore({ now: () => 100_000 });
  store.run('p', { id: 'r', agent: 'claude', status: 'waiting', waitKind: null, waitSeq: 1, startedAt: 1, lastEventAt: 90_000, hook: true });
  assert.deepEqual([store.view('p').state, store.view('p').waitKind], ['waiting', 'waiting']);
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

// ── 1C: 비교 범위와 집계 ──
async function watched() {
  const { createWorkStore } = await load();
  const { createStateObserver } = await import('../renderer/core/state-observer.mjs');
  const timers = [], w = { clock: new Date(2026, 11, 23, 9).getTime(), logged: [] };
  w.observer = createStateObserver({ now: () => w.clock });
  w.store = createWorkStore({ now: () => w.clock, observer: w.observer, onMismatch: item => w.logged.push(item), wait: fn => timers.push(fn),
    intended: item => (item.old === 'done' && item.next === 'idle' ? '알고 바꾼 것' : null) });
  w.flush = () => { for (const fn of timers.splice(0)) fn(); };
  w.total = kind => w.observer.report().kinds[kind];
  return w;
}

test('기록이 없는 대상은 같다고 치지 않고 누락으로 센다', async () => {
  const w = await watched();
  assert.equal(w.store.compare('x', 'idle', undefined, () => 'idle'), null);
  w.store.compare('x', 'idle', undefined, () => 'idle');
  w.flush();
  assert.deepEqual([w.total('terminal').missing, w.total('terminal').compared, w.total('terminal').targets], [1, 0, 1]);
  // 첫 신호가 곧 온 터미널과 그새 닫힌 터미널은 누락이 아니다.
  w.store.compare('y', 'idle', undefined, () => 'idle'); w.store.signal('y', { kind: 'shell-ready' });
  w.store.compare('z', 'idle', undefined, () => null);
  w.flush();
  assert.equal(w.total('terminal').missing, 1);
});

test('상태가 같아도 기다리는 까닭과 시작 시각이 다르면 어긋남이다', async () => {
  const w = await watched();
  w.store.signal('p', { kind: 'process-start', provider: 'claude', at: w.clock - 60000 });
  w.store.signal('p', { kind: 'turn-wait', source: 'hook', waitKind: 'permission', at: w.clock - 5000 });
  const same = { state: 'waiting', waitKind: 'approval', since: w.clock - 5000 };
  assert.equal(w.store.compare('p', same, undefined, () => same), true, 'permission과 approval은 같은 말이다');
  assert.equal(w.store.compare('p', same, undefined, () => same), true);
  assert.deepEqual([w.total('terminal').matched, w.total('terminal').compared], [1, 1], '같은 상태를 여러 번 읽어도 한 번만 센다');
  const kind = { ...same, waitKind: 'question' }, since = { ...same, since: w.clock - 60000 };
  assert.equal(w.store.compare('p', kind, undefined, () => kind), false); w.flush();
  assert.equal(w.store.compare('p', since, undefined, () => since), false); w.flush();
  assert.deepEqual(w.logged.map(item => item.fields), [['waitKind'], ['since']]);
  assert.equal(w.total('terminal').unknown, 2);
});

test('의도한 차이는 원인 미상과 나눠 세고 로그에 남기지 않는다', async () => {
  const w = await watched();
  w.store.signal('p', { kind: 'process-start', provider: 'claude', at: w.clock - 60000 });
  w.store.compare('p', 'done', undefined, () => 'done'); w.flush();
  assert.deepEqual([w.total('terminal').intended, w.total('terminal').unknown, w.logged.length], [1, 0, 0]);
});

test('채팅과 파이프라인 단계도 센다', async () => {
  const w = await watched();
  w.store.signal('chat:1', { kind: 'process-start', provider: 'codex', at: 1 });
  w.store.signal('chat:1', { kind: 'turn-start', source: 'hook', at: w.clock });
  assert.equal(w.store.compare('chat:1', { state: 'working', since: w.clock }, undefined, () => null, { kind: 'chat' }), true);
  w.store.signal('chat:1', { kind: 'turn-wait', source: 'hook', waitKind: 'approval', requestId: 'r', at: w.clock + 100 });
  assert.equal(w.store.compare('chat:1', { state: 'waiting', waitKind: 'approval', since: w.clock + 100 }, undefined, () => null, { kind: 'chat' }), true);
  w.store.signal('chat:1', { kind: 'request-resolved', requestId: 'r', resumeWorking: true });
  assert.equal(w.store.view('chat:1').state, 'working');
  w.store.signal('chat:1', { kind: 'turn-idle', source: 'hook', settled: true });
  assert.equal(w.store.compare('chat:1', { state: 'idle', since: null }, undefined, () => null, { kind: 'chat' }), true);
  assert.equal(w.total('chat').matched, 3);

  const step = { key: 'run:s1', status: 'running' };
  w.store.signal('p', { kind: 'process-start', provider: 'claude', at: w.clock - 60000 });
  assert.equal(w.store.compareStep('p', step, () => step), false); w.flush();
  assert.equal(w.total('pipeline').intended, 1, '첫 요청을 보내기 전의 유휴는 정상이다');
  w.store.signal('p', { kind: 'turn-start', source: 'hook', at: w.clock });
  assert.equal(w.store.compareStep('p', step, () => step), true);
  const next = { key: 'run:s2', status: 'running' };
  w.store.signal('p', { kind: 'turn-done', source: 'hook', at: w.clock + 1 });
  assert.equal(w.store.compareStep('p', next, () => next), false); w.flush();
  assert.equal(w.total('pipeline').unknown, 1);
  assert.equal(w.store.compareStep('p', { ...step, status: 'done' }, () => null), null);
});

test('전환 조건: 일주일 동안 세 종류를 모두 비교하고 누락·원인 미상이 0이어야 한다', async () => {
  const { createStateObserver, observeSummary } = await import('../renderer/core/state-observer.mjs');
  const start = new Date(2026, 11, 1, 9).getTime();
  let clock = start;
  const empty = createStateObserver({ now: () => clock });
  assert.equal(empty.report().ready, false, '비교한 것이 없으면 검증 미완료다');
  let observer = empty;
  for (let day = 0; day < 7; day++) {
    clock = start + day * 86400000;
    for (const kind of ['terminal', 'chat', 'pipeline']) observer.count(kind, 'a', 'matched');
    if (day < 6) assert.equal(observer.report().ready, false);
    observer = createStateObserver({ now: () => clock, saved: observer.serialize() }); // 껐다 켜도 이어 센다
  }
  assert.deepEqual([observer.report().ready, observer.report().activeDays], [true, 7]);
  observer.count('chat', 'b', 'missing', 'chat idle');
  assert.equal(observer.report().ready, false);
  assert.match(observeSummary(observer.report()), /비교 누락 1건/);
  clock += 40 * 86400000;
  assert.equal(createStateObserver({ now: () => clock, saved: observer.serialize() }).report().activeDays, 0, '오래된 기록은 근거로 쓰지 않는다');
  assert.equal(createStateObserver({ now: () => clock, saved: '{깨짐' }).report().ready, false);
});

// ── 상태 신호(OSC 7501) ──
const program = { claude: 'claude-code', codex: 'codex', agy: 'antigravity' };
async function speaking(agent) {
  const w = await world(agent);
  w.report('run-start'); w.clock += 5000;
  w.say = (state, kind = null) => { w.clock += 5000; w.runs.signal('p', { state, kind, app: program[agent] }); };
  w.screen = value => w.store.signal('p', { kind: 'screen-state', screen: value });
  w.view = () => [w.store.view('p').state, w.store.view('p').text];
  return w;
}

test('신호: 세 에이전트 모두 같은 이름으로 보인다', async () => {
  for (const agent of ['claude', 'codex', 'agy']) {
    const w = await speaking(agent);
    w.say('working'); w.same('working');
    w.say('blocked', 'permission'); w.same('waiting'); assert.equal(w.store.view('p').text, '승인 대기');
    w.say('blocked', 'question'); assert.deepEqual(w.view(), ['waiting', '입력 대기']);
    w.say('blocked', 'auth'); assert.deepEqual(w.view(), ['waiting', '로그인 필요']);
    w.say('working'); w.say('done'); w.same('done');
    w.say('working'); w.say('error'); w.same('failed');
    w.say('working'); w.say('idle'); w.same('idle');
  }
});

test('신호가 온 실행은 화면 글자로 덮지 않고, 신호가 지워지면 화면을 다시 본다', async () => {
  const w = await speaking('codex');
  w.say('working');
  w.screen({ state: 'waiting', waitKind: 'approval', waitingSince: w.clock });
  assert.equal(w.view()[0], 'working');
  w.say('done'); w.screen({ state: null, busy: true });
  assert.equal(w.view()[0], 'done', "신호가 끝났다고 하면 화면에 남은 'esc to interrupt'를 보지 않는다");
  w.say('working'); w.say('idle'); w.screen({ state: 'working', busy: true });
  assert.equal(w.view()[0], 'idle');
  // 폴더 신뢰 질문처럼 신호가 알리지 않는 기다림은 화면이 알려 준다.
  w.screen({ state: 'waiting', waitKind: 'question', waitingSince: w.clock });
  assert.equal(w.view()[0], 'waiting');
  w.screen(null); w.say('working'); w.say('clear');
  assert.equal(w.view()[0], 'working', '화면이 말하지 않으면 마지막 상태를 둔다');
  w.screen({ state: 'waiting', waitKind: 'approval', waitingSince: w.clock });
  assert.equal(w.view()[0], 'waiting');
});

test('훅이 먼저 끝냈어도 신호와 화면이 아직 돈다고 하면 작업 중으로 보인다', async () => {
  const w = await speaking('codex');
  w.say('working'); w.report('turn-done', { source: 'hook', event: 'codex-turn' }); w.screen({ state: null, busy: true });
  assert.equal(w.view()[0], 'working');
  w.say('done');
  assert.equal(w.view()[0], 'done');
});

test('신호만으로는 바로 답하는 단추를 켜지 않는다', async () => {
  const { selectSessionView } = await import('../renderer/core/session-state.mjs');
  const w = await speaking('claude');
  w.say('working'); w.say('blocked', 'permission');
  assert.equal(selectSessionView(w.store.state('p'), w.clock).canDirectApprove, false);
  w.report('turn-wait', { source: 'hook', waitKind: 'permission' });
  assert.equal(selectSessionView(w.store.state('p'), w.clock).canDirectApprove, true);
});
