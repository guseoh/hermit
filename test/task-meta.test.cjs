// 작업 메타데이터(고정·아카이브·태그) 순수 모듈(renderer/core/task-meta.mjs) 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'task-meta.mjs')).href);

test('고정·보관·태그 설정: 태그는 정리해 담고 모르는 값은 버린다', async () => {
  const { togglePin, toggleArchive, setTaskTags, parseTags } = await load();
  let meta = {};
  meta = togglePin(meta, 't2');
  meta = setTaskTags(meta, 't2', '#auth, urgent, AUTH');
  meta = toggleArchive(meta, 't3');

  assert.deepEqual(parseTags('a, b, #a, c'), ['a', 'b', 'c']);
  assert.deepEqual([meta.t2.pinned, meta.t2.tags, meta.t3.archived], [true, ['auth', 'urgent'], true]);
});
