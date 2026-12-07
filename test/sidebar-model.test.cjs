// U2: 왼쪽 패널 순수 로직(renderer/core/sidebar-model.mjs) 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'sidebar-model.mjs')).href);

test('stateChipCounts: 작업 중(working+running+progress)·입력 대기·실패·완료 개수를 정확히 센다', async () => {
  const { stateChipCounts, stateChipDefs } = await load();
  assert.deepEqual(stateChipDefs.map(d => d.id), ['working', 'waiting', 'failed', 'done']);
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
  assert.deepEqual(stateChipCounts(items), { working: 3, waiting: 2, failed: 1, done: 1 });
  assert.deepEqual(stateChipCounts([]), { working: 0, waiting: 0, failed: 0, done: 0 });
  assert.deepEqual(stateChipCounts(null), { working: 0, waiting: 0, failed: 0, done: 0 });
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
