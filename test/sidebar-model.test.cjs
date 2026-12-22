// U2: 왼쪽 패널 순수 로직(renderer/core/sidebar-model.mjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'sidebar-model.mjs')).href);

test('stateChipCounts: 작업 중(working+progress)·실행 중(running)·입력 대기·실패·완료 개수를 정확히 분리해 센다', async () => {
  const { stateChipCounts, stateChipDefs } = await load();
  assert.deepEqual(stateChipDefs.map(d => d.id), ['working', 'running', 'waiting', 'failed', 'done']);
  const items = [
    { state: 'working' },
    { state: 'running' },
    { state: 'progress' },
    { state: 'waiting' },
    { state: 'waiting' },
    { state: 'failed' },
    { state: 'done' },
    { state: 'idle' },
    { state: 'exited' }
  ];
  assert.deepEqual(stateChipCounts(items), { working: 2, running: 1, waiting: 2, failed: 1, done: 1 });
  assert.deepEqual(stateChipCounts([]), { working: 0, running: 0, waiting: 0, failed: 0, done: 0 });
  assert.deepEqual(stateChipCounts(null), { working: 0, running: 0, waiting: 0, failed: 0, done: 0 });
});

test('createProjectSummaryScheduler: 30초 제한·접힌 프로젝트 무시·동시 2개 제한·실패 시 이전 값 유지', async () => {
  const { createProjectSummaryScheduler, formatProjectSyncText } = await load();
  let clock = 100000;
  let active = 0;
  let maxSeen = 0;
  const calls = [];
  const resolvers = [];
  let shouldFail = false;

  const scheduler = createProjectSummaryScheduler({
    now: () => clock,
    minIntervalMs: 30000,
    maxConcurrent: 2,
    fetchSummary: folder => new Promise((resolve, reject) => {
      calls.push(folder);
      active++;
      if (active > maxSeen) maxSeen = active;
      resolvers.push(() => {
        active--;
        if (shouldFail) reject(new Error('git failed'));
        else resolve({ branch: 'main', dirty: 1, ahead: 2, behind: 0, hasUpstream: true, add: 10, del: 2, worktrees: 1 });
      });
    })
  });

  // 접힌 프로젝트는 읽지 않는다
  assert.equal(scheduler.request('C:\\repo\\folded', { expanded: false }), false);
  assert.equal(calls.length, 0);

  // 3개를 요청해도 동시에 2개까지만 돈다
  assert.equal(scheduler.request('C:\\repo\\a', { expanded: true }), true);
  assert.equal(scheduler.request('C:\\repo\\b', { expanded: true }), true);
  assert.equal(scheduler.request('C:\\repo\\c', { expanded: true }), true);
  await Promise.resolve();
  assert.equal(maxSeen, 2);
  assert.equal(scheduler.inflightCount(), 2);
  assert.equal(scheduler.queuedCount(), 1);

  while (resolvers.length) {
    resolvers.shift()();
    await new Promise(r => setImmediate(r));
  }
  assert.equal(calls.length, 3);
  assert.equal(scheduler.get('C:\\repo\\a').add, 10);

  // 30초 안에는 다시 읽지 않는다
  clock += 15000;
  assert.equal(scheduler.request('C:\\repo\\a', { expanded: true }), false);

  // 30초 뒤에는 다시 읽으며, 실패해도 이전 값을 유지한다
  clock += 20000;
  shouldFail = true;
  assert.equal(scheduler.request('C:\\repo\\a', { expanded: true }), true);
  await Promise.resolve();
  resolvers.shift()();
  await new Promise(r => setImmediate(r));
  assert.equal(scheduler.get('C:\\repo\\a').add, 10, '실패 시 이전 값 유지');

  // 동기화 문자열
  assert.equal(formatProjectSyncText({ hasUpstream: false }), '원격 없음');
  assert.equal(formatProjectSyncText({ hasUpstream: true, ahead: 0, behind: 0 }), '동기화됨');
  assert.equal(formatProjectSyncText({ hasUpstream: true, ahead: 2, behind: 1 }), '↑2 ↓1');
});

test('activityBuckets & sparkHeights: 1분 단위 칸 넘기기·10분 경과 초기화·로그 척도 높이(2-12px)', async () => {
  const { createActivityCounter, recordActivity, activityBuckets, sparkHeights } = await load();
  const t0 = 60000 * 100;
  const counter = createActivityCounter(t0);
  recordActivity(counter, 100, t0);
  recordActivity(counter, 250, t0 + 10000);
  assert.equal(activityBuckets(counter, t0)[9], 350);

  // 2분 지나면 왼쪽으로 2칸 밀린다
  const b2 = activityBuckets(counter, t0 + 2 * 60000);
  assert.equal(b2[7], 350);
  assert.equal(b2[8], 0);
  assert.equal(b2[9], 0);

  // 새 분에 기록하면 내부 배열도 이동한다
  recordActivity(counter, 1000, t0 + 2 * 60000);
  assert.equal(activityBuckets(counter, t0 + 2 * 60000)[7], 350);
  assert.equal(activityBuckets(counter, t0 + 2 * 60000)[9], 1000);

  // 10분 이상 지나면 모두 0
  assert.deepEqual(activityBuckets(counter, t0 + 15 * 60000), new Array(10).fill(0));

  // 로그 척도 높이: 모두 0이면 2px, 최댓값은 12px, 중간 값은 2..12 사이 단조 증가
  assert.deepEqual(sparkHeights(new Array(10).fill(0)), new Array(10).fill(2));
  const h = sparkHeights([0, 1, 10, 100, 1000, 0, 0, 0, 0, 0]);
  assert.equal(h[0], 2);
  assert.equal(h[4], 12);
  assert.ok(h[1] >= 2 && h[1] <= h[2] && h[2] <= h[3] && h[3] <= 12);
});

test('createActivityFeed: 메모리 링 20개 상한과 같은 패인·같은 상태 5초 합치기', async () => {
  const { createActivityFeed } = await load();
  const feed = createActivityFeed({ limit: 20, dedupeMs: 5000 });

  // 같은 패인+같은 상태가 5초 안에 거듭 오면 하나로 합친다
  feed.push({ paneId: 'p1', state: 'waiting', project: 'hermit', text: '1차', at: 10000 });
  feed.push({ paneId: 'p1', state: 'waiting', project: 'hermit', text: '2차', at: 13000 });
  assert.equal(feed.size(), 1);
  assert.equal(feed.list()[0].text, '2차');

  // 5초 넘으면 별도 항목으로 추가
  feed.push({ paneId: 'p1', state: 'waiting', project: 'hermit', text: '3차', at: 20000 });
  assert.equal(feed.size(), 2);

  // 20개 상한 확인
  for (let i = 0; i < 25; i++) {
    feed.push({ paneId: 'p-' + i, state: 'done', project: 'proj', text: 'done-' + i, at: 30000 + i * 1000 });
  }
  assert.equal(feed.size(), 20);
  assert.equal(feed.list(5).length, 5);
  assert.equal(feed.list(5)[0].text, 'done-24');
});

test('B3 computeLocationGlyph: 단일 패널은 null, 2x2 분할에서 각 패인 위치·가시성·툴팁을 정확히 계산한다', async () => {
  const { computeLocationGlyph, describeSplitPosition } = await load();
  assert.equal(computeLocationGlyph([{ left: 0, top: 0, width: 800, height: 600 }], 0), null, '분할이 하나뿐이면 숨김');

  const grid2x2 = [
    { left: 0, top: 0, width: 400, height: 300 },
    { left: 400, top: 0, width: 400, height: 300 },
    { left: 0, top: 300, width: 400, height: 300 },
    { left: 400, top: 300, width: 400, height: 300 }
  ];
  assert.equal(describeSplitPosition(grid2x2, 0), '왼쪽 위');
  assert.equal(describeSplitPosition(grid2x2, 1), '오른쪽 위');
  assert.equal(describeSplitPosition(grid2x2, 2), '왼쪽 아래');
  assert.equal(describeSplitPosition(grid2x2, 3), '오른쪽 아래');

  const g1 = computeLocationGlyph(grid2x2, 1, { visible: true, size: 12 });
  assert.equal(g1.cells.length, 4);
  assert.equal(g1.cells[1].target, true);
  assert.equal(g1.cells[1].visible, true);
  assert.equal(g1.cells[0].target, false);
  assert.ok(g1.cells[1].x > g1.cells[0].x, '오른쪽 위 셀이 왼쪽 위 셀보다 오른쪽에 있다');
  assert.ok(g1.cells[2].y > g1.cells[0].y, '왼쪽 아래 셀이 왼쪽 위 셀보다 아래에 있다');
  assert.equal(g1.tooltip, '패널 2 · 오른쪽 위 · 보이는 중');

  const gHidden = computeLocationGlyph(grid2x2, 3, { visible: false, size: 12 });
  assert.equal(gHidden.cells[3].target, true);
  assert.equal(gHidden.cells[3].visible, false);
  assert.equal(gHidden.tooltip, '패널 4 · 오른쪽 아래 · 가려짐');
});

test('B4 summarizeSpaceStates: 0이 아닌 상태만 집계하고 모두 유휴면 hasActive=false, 주목 상태면 hasAttention=true', async () => {
  const { summarizeSpaceStates } = await load();
  const active = summarizeSpaceStates([
    { state: 'waiting' },
    { state: 'working' },
    { state: 'working' },
    { state: 'idle' }
  ]);
  assert.equal(active.hasActive, true);
  assert.equal(active.hasAttention, true);
  assert.deepEqual(active.entries.map(e => [e.id, e.symbol, e.count]), [
    ['waiting', '?', 1],
    ['working', '⟳', 2]
  ]);

  const workingOnly = summarizeSpaceStates([{ state: 'working' }, { state: 'idle' }]);
  assert.equal(workingOnly.hasActive, true);
  assert.equal(workingOnly.hasAttention, false);

  const allIdle = summarizeSpaceStates([{ state: 'idle' }, { state: 'idle' }, { state: 'idle' }]);
  assert.equal(allIdle.hasActive, false);
  assert.equal(allIdle.hasAttention, false);
  assert.equal(allIdle.total, 3);
});

test('B6 resolveRowName & markDuplicateRowNames: 작업명 → 터미널 제목 → 에이전트 이름 우선순위, 셸 접두어 제거 및 중복 표시', async () => {
  const { resolveRowName, markDuplicateRowNames } = await load();
  const label = a => ({ shell: '셸', claude: 'claude', codex: 'codex' }[a] || a);
  assert.equal(resolveRowName({ agent: 'claude', task: { name: 'fix-tax' }, terminalTitle: 'Claude', project: 'hermit' }, label), 'fix-tax');
  assert.equal(resolveRowName({ agent: 'claude', terminalTitle: 'auth refactor', project: 'hermit' }, label), 'auth refactor');
  assert.equal(resolveRowName({ agent: 'claude', name: 'hermit', project: 'hermit' }, label), 'claude');
  assert.equal(resolveRowName({ agent: 'shell', name: 'hermit', project: 'hermit' }, label), '셸');
  assert.equal(resolveRowName({ agent: 'shell', customName: 'api-server', project: 'hermit' }, label), 'api-server');
  // 6A·A07: 명시적 사용자 지정 이름은 작업명보다 우선하고, 배너·비밀값·경로·셸 접두어를 정제한다.
  assert.equal(resolveRowName({ agent: 'claude', customName: '내 작업', task: { name: 'auto-task' }, project: 'hermit' }, label), '내 작업');
  assert.equal(resolveRowName({ agent: 'claude', firstUserPrompt: '결제 재시도 버그 수정해줘', terminalTitle: 'Claude Code v2', project: 'hermit' }, label), '결제 재시도 버그 수정해줘');
  assert.equal(resolveRowName({ agent: 'claude', terminalTitle: '셸 · 로그인 화면 고치기', project: 'hermit' }, label), '로그인 화면 고치기');
  assert.equal(resolveRowName({ agent: 'claude', terminalTitle: 'Claude Code 2.1.3', project: 'hermit' }, label), 'claude');
  assert.equal(resolveRowName({ agent: 'claude', terminalTitle: 'token sk-abcdefghijklmnop12345', project: 'hermit' }, label), 'claude');
  assert.equal(resolveRowName({ agent: 'claude', terminalTitle: 'C:\\Users\\sample\\repo', project: 'hermit' }, label), 'claude');

  const { middleTruncate } = await load();
  assert.equal(middleTruncate('feat/very-long-branch-name-verification-2026', 22).includes('…'), true);
  assert.equal(middleTruncate('feat/very-long-branch-name-verification-2026', 22).endsWith('2026'), true);
  assert.equal(middleTruncate('main', 22), 'main');

  const marked = markDuplicateRowNames([
    { id: '1', agent: 'shell', name: 'hermit', project: 'hermit' },
    { id: '2', agent: 'shell', name: 'hermit', project: 'hermit' },
    { id: '3', agent: 'claude', task: { name: 'fix-tax' }, project: 'hermit' }
  ], label);
  assert.equal(marked[0].duplicateName, true);
  assert.equal(marked[1].duplicateName, true);
  assert.equal(marked[2].duplicateName, false);
});

test('B2 formatReasonText & formatRowAge: 대기 질문+경과 분, 작업 요약+경과 시간, 실패 종료 코드', async () => {
  const { formatReasonText, formatRowAge } = await load();
  const now = 1000000;
  const wait4m = formatReasonText({
    state: 'waiting',
    waitKind: 'approval',
    detectedSummary: 'Do you want to proceed?',
    waitingSince: now - 4 * 60000
  }, { displayState: 'approval', now });
  assert.equal(wait4m, 'Do you want to proceed? · 4분째');
  assert.equal(formatRowAge(now - 4 * 60000, now, { waiting: true }), '4분');

  const working = formatReasonText({
    state: 'working',
    detectedSummary: '테스트 실행 중',
    since: now - 25000
  }, { displayState: 'working', now });
  assert.equal(working, '테스트 실행 중 · 25s');

  const failed = formatReasonText({ state: 'failed', exited: true, exitCode: 2 }, { displayState: 'failed', now });
  assert.equal(failed, '종료 코드 2');
});

test('B10 formatRowAriaLabel: "상태, 이유, 에이전트, 위치" 순서를 지키고 중복 상태 문구는 생략한다', async () => {
  const { formatRowAriaLabel } = await load();
  assert.equal(
    formatRowAriaLabel({
      stateLabel: '승인 대기',
      reasonText: 'Do you want to proceed? · 4분째',
      agentLabel: 'claude',
      locationLabel: '패널 2 · 오른쪽 위'
    }),
    '승인 대기, Do you want to proceed? · 4분째, claude, 패널 2 · 오른쪽 위'
  );
  assert.equal(
    formatRowAriaLabel({
      stateLabel: '유휴',
      reasonText: '유휴',
      agentLabel: '셸',
      locationLabel: '패널 1 · 왼쪽 위'
    }),
    '유휴, 셸, 패널 1 · 왼쪽 위'
  );
  assert.equal(
    formatRowAriaLabel({
      stateLabel: '작업 중',
      reasonText: '단위 테스트 실행 중 · 12s',
      agentLabel: 'codex',
      locationLabel: ''
    }),
    '작업 중, 단위 테스트 실행 중 · 12s, codex'
  );
});

test('Stage 2 collectNeedsYouItems: waiting·failed·DAG blocked만 모으고 done은 제외하며 1줄 요약을 만든다', async () => {
  const { collectNeedsYouItems } = await load();
  const res = collectNeedsYouItems([
    { id: 'p1', state: 'done', project: 'app', text: '완료됨' },
    { id: 'p2', state: 'working', project: 'app', text: '작업 중' },
    { id: 'p3', state: 'failed', project: 'api', text: '테스트 실패', signalAt: 2000 },
    { id: 'p4', state: 'waiting', waitKind: 'approval', project: 'web', detectedSummary: 'rm 허용?', waitingSince: 1000, task: { id: 't4' } }
  ], [
    {
      id: 'run1',
      status: 'blocked',
      goal: '결제 리팩터링',
      nodes: [
        { id: 'n1', title: '설계 검토', status: 'blocked', blockedReason: 'gate', updatedAt: 1500 },
        { id: 'n2', title: '중복 노드', status: 'failed', taskId: 't4', updatedAt: 1800 }
      ]
    }
  ]);
  assert.equal(res.total, 3, 'done·working 및 중복 taskId는 제외');
  assert.equal(res.waitingCount, 1);
  assert.equal(res.blockedCount, 1);
  assert.equal(res.failedCount, 1);
  assert.equal(res.summaryText, '확인 필요 3 · 대기 2 · 실패 1');
  assert.deepEqual(res.items.map(i => [i.kind, i.badge]), [
    ['waiting', '승인'],
    ['blocked', '단계 대기'],
    ['failed', '실패']
  ]);
  assert.equal(collectNeedsYouItems([{ id: 'p1', state: 'done' }], []).total, 0);
});
