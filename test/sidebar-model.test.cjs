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
