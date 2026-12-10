// G4b 변경 목록 트리·필터(renderer/views/changes-tree.mjs의 순수 함수).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'changes-tree.mjs')).href);

test('상태 글자를 필터 묶음으로: ??·A·C는 추가, R은 이름 변경, U는 충돌', async () => {
  const { statusGroup } = await load();
  assert.deepEqual(['M', 'A', '??', 'D', 'R', 'R100', 'C', 'U', 'T', ''].map(statusGroup), ['M', 'A', 'A', 'D', 'R', 'R', 'A', 'U', 'M', 'M']);
});

test('경로 검색은 대소문자를 가리지 않고 낱말마다 모두 맞아야 한다', async () => {
  const { matchesFilter } = await load();
  assert.equal(matchesFilter('src/Views/Diff.mjs', 'M', 'all', 'views diff'), true);
  assert.equal(matchesFilter('src/Views/Diff.mjs', 'M', 'all', 'views css'), false);
  assert.equal(matchesFilter('src/a.js', '??', 'A', ''), true);
  assert.equal(matchesFilter('src/a.js', 'M', 'D', ''), false);
  assert.equal(matchesFilter('문서/한글.md', 'M', 'M', '한글'), true);
});

test('트리 행: 폴더 먼저, 한 갈래 폴더는 합치고, 깊이를 단다', async () => {
  const { treeRows } = await load();
  const rows = treeRows(['z.txt', 'src/views/a.mjs', 'src/views/b.mjs', 'src/core/c.mjs', 'deep/one/two/file.txt', 'README.md']);
  assert.deepEqual(rows.map(row => row.type === 'folder' ? 'D' + row.depth + ':' + row.name : 'F' + row.depth + ':' + row.file), [
    'D0:deep/one/two', 'F1:deep/one/two/file.txt',
    'D0:src', 'D1:core', 'F2:src/core/c.mjs', 'D1:views', 'F2:src/views/a.mjs', 'F2:src/views/b.mjs',
    'F0:README.md', 'F0:z.txt'
  ]);
  assert.equal(rows[0].path, 'deep/one/two');
});
