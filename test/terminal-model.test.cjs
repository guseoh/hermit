const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'terminal-model.mjs')).href);

test('상태: 에이전트 훅 신호가 프로세스·결과보다 앞서고, 본 완료는 유휴가 된다', async () => {
  const { classify } = await load();
  assert.equal(classify({ agent: 'claude', tui: 'waiting' }).state, 'waiting');
  assert.equal(classify({ agent: 'claude', tui: 'working' }).state, 'working');
  assert.equal(classify({ agent: 'claude', tui: 'done', unseen: true }).state, 'done');
  assert.equal(classify({ agent: 'claude', tui: 'done', unseen: false }).state, 'idle');
  assert.equal(classify({ agent: 'agy', runStatus: 'running' }).state, 'idle', '떠 있기만 한 CLI는 유휴다(F-04)');
  assert.equal(classify({ agent: 'agy', runStatus: 'running' }).text, '유휴');
  assert.equal(classify({ agent: 'agy', runStatus: 'running', agentStartElapsedMs: 100 }).state, 'starting');
  assert.equal(classify({ agent: 'claude', shellStartPending: true }).state, 'starting', '셸이 뜨는 동안의 에이전트 탭');
  assert.deepEqual(classify({ agent: 'codex', exited: true, exitCode: 2 }), { state: 'failed', text: '종료 코드 2', since: null, timeKind: 'activity' });
  assert.equal(classify({ agent: 'codex', exited: true, exitCode: 0 }).text, '종료됨');
});

test('상태: 끝난 프로세스에 남은 훅 신호(입력 대기·작업 중)는 종료에 진다', async () => {
  const { classify } = await load();
  assert.equal(classify({ agent: 'claude', tui: 'waiting', exited: true, exitCode: 1 }).state, 'failed', '실패 종료를 입력 대기로 가리지 않는다');
  assert.deepEqual([classify({ agent: 'claude', tui: 'waiting', exited: true, exitCode: 0 }).state, classify({ agent: 'claude', tui: 'waiting', exited: true, exitCode: 0 }).text], ['idle', '종료됨']);
  assert.equal(classify({ agent: 'codex', tui: 'working', exited: true, exitCode: 0 }).state, 'idle');
  assert.equal(classify({ agent: 'claude', tui: 'done', unseen: true, exited: true, exitCode: 0 }).state, 'done', '확인 안 한 완료는 남긴다');
  assert.equal(classify({ agent: 'claude', tui: 'failed', exited: true, exitCode: 0 }).state, 'failed');
});

test('프로젝트: 같은 이름이라도 폴더가 다르면 따로 묶고, 이름은 상위 폴더로 구분한다', async () => {
  const { projectSummary, projectLabels } = await load();
  const items = [
    { project: 'hermit', projectFolder: 'C:\\code\\hermit', state: 'working' },
    { project: 'hermit', projectFolder: 'c:/code/hermit/', state: 'idle' },
    { project: 'hermit', projectFolder: 'D:\\work\\hermit', state: 'failed' }
  ];
  const summary = projectSummary(items);
  assert.equal(summary.length, 2, '대소문자·구분자가 달라도 같은 폴더는 하나');
  assert.deepEqual(summary.map(entry => [entry.total, entry.counts]), [[2, { working: 1 }], [1, { failed: 1 }]]);
  assert.deepEqual(projectLabels(summary), ['hermit · code', 'hermit · work']);
  assert.deepEqual(projectLabels([{ project: 'a', folder: 'C:\\x\\a' }, { project: 'b', folder: 'C:\\x\\b' }]), ['a', 'b'], '겹치지 않으면 그대로');
  assert.deepEqual(projectLabels([{ project: 'a', folder: 'C:\\x\\a' }, { project: 'a', folder: 'D:\\x\\a' }]), ['C:\\x\\a', 'D:\\x\\a'], '상위 폴더까지 같으면 전체 경로');
});

test('셸: 도는 명령은 실행 중, 보지 않은 실패는 실패, 오래 걸린 성공만 완료(안 봄)', async () => {
  const { classify } = await load();
  assert.deepEqual(classify({ agent: 'shell', commandRunning: { text: 'npm run dev', at: 5 } }), { state: 'running', text: 'npm run dev', since: 5, timeKind: 'elapsed' });
  assert.deepEqual(classify({ agent: 'shell', lastResult: { ok: false, at: 9, seen: false, command: 'npm test' } }).text, '명령 실패 · npm test');
  assert.equal(classify({ agent: 'shell', lastResult: { ok: false, at: 9, seen: true } }).state, 'idle');
  assert.equal(classify({ agent: 'shell', lastResult: { ok: true, at: 9, seen: false, duration: 500 } }).state, 'idle');
  assert.equal(classify({ agent: 'shell', lastResult: { ok: true, at: 9, seen: false, duration: 12000, command: 'npm ci' } }).text, '완료 · npm ci');
  // 다음 명령이 돌기 시작하면 지난 결과보다 그것이 앞선다.
  assert.equal(classify({ agent: 'shell', commandRunning: { text: 'x', at: 1 }, lastResult: { ok: false, seen: false } }).state, 'running');
  assert.equal(classify({ agent: 'shell' }).text, '유휴');
});

test('정렬: 입력 대기 → 실패 → 완료 → 작업 중 → 실행 중 → 유휴, 같은 상태는 최근 신호 순', async () => {
  const { sortTerminals } = await load();
  const items = [
    { id: 'idle', state: 'idle', signalAt: 99 },
    { id: 'run', state: 'running', signalAt: 1 },
    { id: 'work-old', state: 'working', signalAt: 1 },
    { id: 'work-new', state: 'working', signalAt: 5 },
    { id: 'done', state: 'done' },
    { id: 'fail', state: 'failed' },
    { id: 'wait', state: 'waiting' }
  ];
  assert.deepEqual(sortTerminals(items).map(item => item.id), ['wait', 'fail', 'done', 'work-new', 'work-old', 'run', 'idle']);
});

test('포커스 중 순서 고정: 이전 순서를 지키고 새 줄은 끝에', async () => {
  const { keepOrder } = await load();
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(keepOrder(items, ['c', 'x', 'a']).map(item => item.id), ['c', 'a', 'b']);
  assert.deepEqual(keepOrder(items, null).map(item => item.id), ['a', 'b', 'c']);
});

test('둘째 줄과 구별 이름: 같은 프로젝트·에이전트가 둘이면 이름(없으면 위치)을 붙이고, 브랜치가 프로젝트 이름과 같으면 뺀다', async () => {
  const { distinguish, secondLine } = await load();
  const rows = distinguish([
    { project: 'csforge', agent: 'claude', name: '로그인 수정' },
    { project: 'csforge', agent: 'claude', name: '', location: '패널 2' },
    { project: 'csforge', agent: 'shell', name: 'x' },
    { project: 'p', agent: 'shell', name: 'p', location: '패널 1' },
    { project: 'p', agent: 'shell', name: 'q' }
  ]);
  // 쓸 만한 이름이 없으면(빈 이름·프로젝트와 같은 이름) 위치로 구별한다.
  assert.deepEqual(rows.map(row => row.suffix), ['로그인 수정', '패널 2', '', '패널 1', 'q']);
  assert.equal(secondLine({ project: 'csforge', branch: 'dev', location: '패널 2' }), 'csforge · dev · 패널 2');
  assert.equal(secondLine({ project: 'csforge', branch: 'csforge', location: '스크래치' }), 'csforge · 스크래치');
});

test('프로젝트 요약과 짧은 시간', async () => {
  const { projectSummary, shortAge } = await load();
  assert.deepEqual(projectSummary([{ project: 'a', state: 'waiting' }, { project: 'a', state: 'idle' }, { project: 'b', state: 'working' }]),
    [{ project: 'a', folder: '', total: 2, counts: { waiting: 1 } }, { project: 'b', folder: '', total: 1, counts: { working: 1 } }]);
  assert.deepEqual([shortAge(0, 30000), shortAge(0, 5 * 60000), shortAge(0, 3 * 3600000)], ['방금', '5m', '3h']);
});

test('터미널 목록 설정: 기본값·정리, 일반 셸 거르기, 둘째 줄 칸', async () => {
  const { normalizeListPrefs, filterTerminals, secondLine, listDefaults } = await load();
  assert.deepEqual(normalizeListPrefs(null), { showShells: true, hideIdleShells: false, fields: ['project', 'branch', 'location'], wideOneLine: false });
  assert.deepEqual(normalizeListPrefs({ showShells: false, fields: ['location', 'bogus', 'project'], wideOneLine: 1 }).fields, ['project', 'location'], '알려진 칸만, 정해진 순서');
  const items = [
    { id: 'a', agent: 'claude', state: 'idle' },
    { id: 'b', agent: 'shell', state: 'idle' },
    { id: 'c', agent: 'shell', state: 'failed' },
    { id: 'd', agent: 'shell', state: 'running' }
  ];
  const ids = prefs => filterTerminals(items, normalizeListPrefs(prefs)).map(item => item.id);
  assert.deepEqual(filterTerminals(items, listDefaults).map(item => item.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids({ hideIdleShells: true }), ['a', 'c', 'd'], '유휴 셸만 숨긴다');
  assert.deepEqual(ids({ showShells: false }), ['a', 'c', 'd'], '셸을 숨겨도 알릴 것이 있는 셸은 남긴다');
  const item = { project: 'csforge', branch: 'dev', location: '패널 1' };
  assert.equal(secondLine(item, ['project', 'location']), 'csforge · 패널 1');
  assert.equal(secondLine(item, []), '');
});

test('트레이·유휴 업데이트 개수: 작업 세션이 아닌 터미널과 파이프라인도 센다', async () => {
  const { activityCounts, classify } = await load();
  // 프로필로 연 에이전트(작업 없음)가 턴을 도는 중: 예전에는 작업 세션만 세서 0이었다.
  const profileAgent = { agent: 'claude', ...classify({ agent: 'claude', tui: 'working' }) };
  const shellCommand = { agent: 'shell', ...classify({ agent: 'shell', commandRunning: { text: 'npm run build', at: 1 } }) };
  const hooklessCli = { agent: 'custom', ...classify({ agent: 'custom', runStatus: 'running' }) };
  const unseenAgentDone = { agent: 'codex', ...classify({ agent: 'codex', tui: 'done', unseen: true }) };
  const unseenShellDone = { agent: 'shell', state: 'done' };
  const idleShell = { agent: 'shell', ...classify({ agent: 'shell' }) };
  assert.deepEqual(activityCounts([profileAgent]), { working: 1, waiting: 0, busy: 0 });
  assert.deepEqual(activityCounts([shellCommand, hooklessCli]), { working: 0, waiting: 0, busy: 2 }, '셸 명령·턴 신호 없는 CLI');
  assert.deepEqual(activityCounts([unseenAgentDone, unseenShellDone, idleShell]), { working: 0, waiting: 1, busy: 0 }, '확인 안 한 에이전트 완료만 대기로');
  // 예전 작업 세션 계산처럼 확인 안 한 에이전트 실패도 대기로 센다(본 실패는 세지 않는다).
  const failedAgent = { agent: 'claude', ...classify({ agent: 'claude', tui: 'failed' }) };
  assert.deepEqual(activityCounts([{ ...failedAgent, unseen: true }, failedAgent]), { working: 0, waiting: 1, busy: 0 }, '확인 안 한 에이전트 실패');
  const pipelines = [{ status: 'running' }, { status: 'awaiting_choice' }, { status: 'pending' }, { status: 'completed' }, { status: 'failed' }, { status: 'aborted' }];
  assert.deepEqual(activityCounts([], pipelines), { working: 0, waiting: 0, busy: 3 }, '끝나지 않은 파이프라인');
  assert.deepEqual(activityCounts(), { working: 0, waiting: 0, busy: 0 });
  assert.deepEqual(activityCounts([null], [null]), { working: 0, waiting: 0, busy: 0 });
});

test('상태 거르기: 전체·주의(대기·실패·안 본 완료)·실패·작업 중·실행 중과 개수', async () => {
  const { filterByState, stateFilterCounts, normalizeStateFilter } = await load();
  const items = [{ id: 'a', state: 'waiting' }, { id: 'b', state: 'failed' }, { id: 'c', state: 'done' }, { id: 'd', state: 'working' }, { id: 'e', state: 'running' }, { id: 'f', state: 'idle' }];
  assert.deepEqual(filterByState(items, 'attention').map(item => item.id), ['a', 'b', 'c']);
  assert.deepEqual(filterByState(items, 'failed').map(item => item.id), ['b']);
  assert.deepEqual(filterByState(items, 'working').map(item => item.id), ['d']);
  assert.deepEqual(filterByState(items, 'running').map(item => item.id), ['e']);
  assert.equal(filterByState(items, 'all').length, 6);
  assert.equal(filterByState(items, '모름').length, 6, '모르는 값은 전체');
  assert.deepEqual(stateFilterCounts(items), { all: 6, attention: 3, failed: 1, working: 1, running: 1 });
  assert.equal(normalizeStateFilter('failed'), 'failed');
  assert.equal(normalizeStateFilter('running'), 'running');
  assert.equal(normalizeStateFilter('<script>'), 'all');
  assert.deepEqual(stateFilterCounts(null), { all: 0, attention: 0, failed: 0, working: 0, running: 0 });
});

test('다음 주의 터미널: 실패 → 대기 → 안 본 완료 순으로 돌고, 거꾸로도 간다', async () => {
  const { nextAttention } = await load();
  const items = [{ id: 'w', state: 'waiting' }, { id: 'f1', state: 'failed' }, { id: 'i', state: 'idle' }, { id: 'd', state: 'done' }, { id: 'f2', state: 'failed' }];
  assert.equal(nextAttention(items, null).id, 'f1', '지금 터미널이 주의 대상이 아니면 첫 실패');
  assert.equal(nextAttention(items, 'i').id, 'f1');
  assert.equal(nextAttention(items, 'f1').id, 'f2');
  assert.equal(nextAttention(items, 'f2').id, 'w');
  assert.equal(nextAttention(items, 'w').id, 'd');
  assert.equal(nextAttention(items, 'd').id, 'f1', '끝에서 처음으로');
  assert.equal(nextAttention(items, 'f1', -1).id, 'd', '거꾸로');
  assert.equal(nextAttention(items, null, -1).id, 'd');
  assert.equal(nextAttention([{ id: 'x', state: 'idle' }], null), null);
  assert.equal(nextAttention(null, null), null);
});

test('F-22 createFixedOrder: 상태 여덟 가지를 모두 돌려도 만든 순서 그대로이고, 잠든 작업을 열어도 같은 자리다', async () => {
  const { createFixedOrder } = await load();
  const fixed = createFixedOrder();
  const ids = items => items.map(item => item.id);
  const task = (id, createdAt) => ({ id, createdAt });
  const make = state => [
    { id: 'p2', state: 'idle', task: task('t2', 200) },
    { id: 'shell', state: 'idle', signalAt: 5 },
    { id: 'p1', state, signalAt: 9999, task: task('t1', 100) },
    { id: 'task:t3', state: 'idle', task: task('t3', 300) }
  ];
  const first = ids(fixed(make('idle'), 1000));
  assert.deepEqual(first, ['p1', 'p2', 'task:t3', 'shell']);
  for (const state of ['waiting', 'failed', 'done', 'working', 'running', 'starting', 'idle', undefined]) {
    assert.deepEqual(ids(fixed(make(state), 2000)), first, String(state));
  }
  // 잠든 작업(t3)을 열면 항목 ID가 패인 ID로 바뀌고 목록 앞쪽에서 오지만 자리는 그대로다. 새 셸은 맨 뒤.
  const opened = [{ id: 'new', state: 'idle' }, { id: 'p3', state: 'working', task: task('t3', 300) }, ...make('waiting').slice(0, 3)];
  assert.deepEqual(ids(fixed(opened, 3000)), ['p1', 'p2', 'p3', 'shell', 'new']);
});

test('B8 createSortStabilizer: 상태가 바뀔 때 700ms 안에 행이 다시 정렬되지 않고, 700ms 유지 후 상태순(유휴 맨 아래)으로 정렬된다', async () => {
  const { createSortStabilizer, SORT_DWELL_MS } = await load();
  assert.equal(SORT_DWELL_MS, 700);
  const stabilizer = createSortStabilizer();

  // 초기 등록: working이 idle보다 앞선다.
  const t0 = stabilizer.stabilize([
    { id: 'a', state: 'idle', signalAt: 10 },
    { id: 'b', state: 'working', signalAt: 20 }
  ], 1000);
  assert.deepEqual(t0.ordered.map(x => x.id), ['b', 'a']);
  assert.equal(t0.nextDueMs, null);

  // t=1100: a가 waiting으로 변경 → 700ms 전에는 순서가 바뀌지 않는다(단, 아이템의 최신 state는 그대로 유지).
  const t1 = stabilizer.stabilize([
    { id: 'a', state: 'waiting', signalAt: 1100 },
    { id: 'b', state: 'working', signalAt: 20 }
  ], 1100);
  assert.deepEqual(t1.ordered.map(x => x.id), ['b', 'a'], '0ms 경과: 아직 재정렬 안 함');
  assert.equal(t1.ordered[1].state, 'waiting', '아이템 표시 상태는 즉시 반영');
  assert.equal(t1.nextDueMs, 700);

  // t=1799 (699ms 경과): 여전히 재정렬되지 않는다.
  const t2 = stabilizer.stabilize([
    { id: 'a', state: 'waiting', signalAt: 1100 },
    { id: 'b', state: 'working', signalAt: 20 }
  ], 1799);
  assert.deepEqual(t2.ordered.map(x => x.id), ['b', 'a'], '699ms 경과: 700ms 미만이라 순서 유지');
  assert.equal(t2.nextDueMs, 1);

  // t=1800 (700ms 경과): waiting이 맨 위로 올라온다.
  const t3 = stabilizer.stabilize([
    { id: 'a', state: 'waiting', signalAt: 1100 },
    { id: 'b', state: 'working', signalAt: 20 }
  ], 1800);
  assert.deepEqual(t3.ordered.map(x => x.id), ['a', 'b'], '700ms 유지 후 재정렬');
  assert.equal(t3.nextDueMs, null);

  // 흔들림(flicker): b가 300ms만 idle로 갔다가 다시 working으로 돌아오면 순서가 흔들리지 않는다.
  const f1 = stabilizer.stabilize([
    { id: 'a', state: 'waiting', signalAt: 1100 },
    { id: 'b', state: 'idle', signalAt: 2000 },
    { id: 'c', state: 'running', signalAt: 1500 }
  ], 2000);
  assert.deepEqual(f1.ordered.map(x => x.id), ['a', 'b', 'c'], '새 항목 c(running)는 즉시 제자리, b는 아직 working 순위 유지');
  const f2 = stabilizer.stabilize([
    { id: 'a', state: 'waiting', signalAt: 1100 },
    { id: 'b', state: 'working', signalAt: 2300 },
    { id: 'c', state: 'running', signalAt: 1500 }
  ], 2300);
  assert.deepEqual(f2.ordered.map(x => x.id), ['a', 'b', 'c']);
  assert.equal(f2.nextDueMs, null);
});

test('§3.4 normalizeMotionPrefs: 진행 링(T-D16 기본 켬), 진행 표시 강하게(기본 끔), 애니메이션 끄기(기본 끔)', async () => {
  const { normalizeMotionPrefs, motionDefaults } = await load();
  assert.deepEqual(motionDefaults, { progressRing: true, strongProgress: false, disableAnimations: false });
  assert.deepEqual(normalizeMotionPrefs(null), { progressRing: true, strongProgress: false, disableAnimations: false });
  assert.deepEqual(normalizeMotionPrefs({ progressRing: false, strongProgress: true, disableAnimations: true }), {
    progressRing: false,
    strongProgress: true,
    disableAnimations: true
  });
  assert.deepEqual(normalizeMotionPrefs({ progressRing: 'yes', strongProgress: 1 }), {
    progressRing: true,
    strongProgress: false,
    disableAnimations: false
  });
});

test('agent exit distinguishes launch, turn and process failures after shell return',async()=>{
  const {agentFailure}=await import('../renderer/core/terminal-model.mjs');
  assert.equal(agentFailure({missing:true}).kind,'launch');
  assert.equal(agentFailure({exitCode:9}).kind,'process');
  assert.equal(agentFailure({previous:'failed',exitCode:0}).kind,'turn');
  assert.equal(agentFailure({previous:'failed',reason:'replaced'}),null);
  assert.equal(agentFailure({previous:'done',exitCode:-1073741510,reason:'closed'}),null);
  assert.equal(agentFailure({previous:'done',exitCode:-1073741510,reason:'pane-exited'}).kind,'process');
  assert.equal(agentFailure({previous:'done',exitCode:0}),null);
});
