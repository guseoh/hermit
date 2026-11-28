// 작업 메타데이터(고정·아카이브·태그) 순수 모듈(renderer/core/task-meta.mjs) 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'task-meta.mjs')).href);

test('고정·아카이브·태그 설정과 필터링·정렬이 정확히 동작한다', async () => {
  const { togglePin, toggleArchive, setTaskTags, collectAllTags, filterAndSortTasks, parseTags } = await load();
  let meta = {};
  meta = togglePin(meta, 't2');
  meta = setTaskTags(meta, 't2', '#auth, urgent, AUTH');
  meta = toggleArchive(meta, 't3');

  assert.deepEqual(parseTags('a, b, #a, c'), ['a', 'b', 'c']);
  assert.deepEqual(collectAllTags(meta), ['auth', 'urgent']);

  const list = [{ id: 't1' }, { id: 't2' }, { id: 't3' }];
  assert.deepEqual(filterAndSortTasks(list, meta, { view: 'active' }).map(t => t.id), ['t2', 't1']);
  assert.deepEqual(filterAndSortTasks(list, meta, { view: 'pinned' }).map(t => t.id), ['t2']);
  assert.deepEqual(filterAndSortTasks(list, meta, { view: 'archived' }).map(t => t.id), ['t3']);
  assert.deepEqual(filterAndSortTasks(list, meta, { view: 'active', tag: 'urgent' }).map(t => t.id), ['t2']);
});
