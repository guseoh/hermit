// 후속 요청 대기열(renderer/agents/turns-queue.mjs): 저장값 읽기와, 보낸 요청만 빼는 규칙.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', 'turns-queue.mjs')).href);

test('보낸 요청만 뺀다: 맨 앞이 보낸 것과 다르면(사이에 목록이 바뀜) 그대로 둔다', async () => {
  const { removeHead } = await load();
  assert.deepEqual(removeHead(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(removeHead(['x', 'a'], 'a'), ['x', 'a']);
  assert.deepEqual(removeHead([], 'a'), []);
  assert.deepEqual(removeHead(null, 'a'), []);
});

test('저장값: 문자열 목록만, 작업마다 20개까지', async () => {
  const { loadQueueStore, queueStorageKey } = await load();
  const storage = value => ({ getItem: key => (key === queueStorageKey ? value : null) });
  const many = Array.from({ length: 25 }, (_, i) => 'p' + i);
  assert.deepEqual(loadQueueStore(storage(JSON.stringify({ t1: ['a', ' ', 3, 'b'], t2: [], t3: 'x', t4: many }))),
    { t1: ['a', 'b'], t4: many.slice(0, 20) });
  assert.deepEqual(loadQueueStore(storage('not json')), {});
  assert.deepEqual(loadQueueStore(storage('[1]')), {});
});
