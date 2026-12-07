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
