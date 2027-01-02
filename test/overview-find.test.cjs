// 대화 옆 개요와 대화에서 찾기의 규칙.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer/core', name)).href);

test('개요: 있는 것만 보이고, 질문만 한 대화에는 줄이 없다', async () => {
  const { overviewRows } = await load('overview.mjs');
  const keys = facts => overviewRows(facts).map(row => row.key + '=' + row.text);
  assert.deepEqual(keys({ check: { state: 'pending', label: '아직 안 함' } }), []);
  assert.deepEqual(keys({ files: 2, check: { state: 'pending', label: '아직 안 함' } }), ['files=2개', 'check=아직 안 함']);
  assert.deepEqual(keys({ files: 1, mayMiss: true, check: { state: 'none', label: '등록 안 함' } }), ['files=1개 이상'], '명령이 더 바꿨을 수 있다');
  assert.deepEqual(keys({ ask: '승인 기다림', todo: { done: 2, total: 5 }, background: null, pull: { state: 'failed', text: 'PR #12 검사 실패' } }), ['ask=승인 기다림', 'todo=2/5', 'background=확인 안 됨', 'pull=#12 검사 실패']);
  assert.equal(overviewRows({ check: { state: 'changed', label: '그 뒤 바뀜' } })[0].state, 'idle', '바뀐 뒤의 통과를 완료로 칠하지 않는다');
});

test('개요를 여는 때: 글을 덮지 않고, 읽는 중에는 새로 열지 않고, 닫으면 열지 않는다', async () => {
  const { hasRoom, overviewOpen } = await load('overview.mjs');
  const base = { rows: [1], width: 1300 };
  assert.equal(overviewOpen(base), true);
  for (const no of [{ on: false }, { rows: [] }, { closed: true }, { panelOpen: true }, { width: 1100 }, { reading: true }]) assert.equal(overviewOpen({ ...base, ...no }), false, JSON.stringify(no));
  assert.equal(overviewOpen({ ...base, reading: true, open: true }), true, '열린 뒤 위로 올려도 그대로다');
  assert.deepEqual([hasRoom(1208), hasRoom(1207)], [true, false]);
});

test('Claude 채팅: 도구에서 고친 파일과 할 일을 읽고, 실패한 수정은 세지 않는다', async () => {
  const { toolFacts } = await load('overview.mjs');
  const edit = (file, extra = {}) => ({ name: 'Edit', input: JSON.stringify({ file_path: file }), ...extra });
  const todo = list => ({ name: 'TodoWrite', input: JSON.stringify({ todos: list.map(status => ({ status })) }) });
  assert.deepEqual(toolFacts([edit('C:\\a\\x.js'), edit('c:/a/X.js'), edit('C:/a/y.js', { isError: true }), todo(['completed', 'pending']), { name: 'TodoWrite', input: '{"todos":[{"sta' }]), { files: 1, mayMiss: false, todo: { done: 1, total: 2 } });
  assert.deepEqual(toolFacts([{ name: 'Bash', input: '{"command":"ls"}' }]), { files: 0, mayMiss: true, todo: null });
  assert.deepEqual(toolFacts(), { files: 0, mayMiss: false, todo: null });
});

test('찾기: 여러 조각에 걸친 글은 찾고, 다른 단락은 잇지 않는다', async () => {
  const { findInPieces } = await load('text-find.mjs');
  const pieces = [{ text: '가나 Ab', block: 1 }, { text: 'Cd', block: 1 }, { text: 'ab', block: 2 }, { text: 'cd ab', block: 3 }];
  assert.deepEqual(findInPieces(pieces, 'abcd'), [{ from: [0, 3], to: [1, 2] }]);
  assert.deepEqual(findInPieces(pieces, 'AB'), [{ from: [0, 3], to: [0, 5] }, { from: [2, 0], to: [2, 2] }, { from: [3, 3], to: [3, 5] }]);
  assert.deepEqual(findInPieces(pieces, 'cd'), [{ from: [1, 0], to: [1, 2] }, { from: [3, 0], to: [3, 2] }]);
  assert.deepEqual([findInPieces(pieces, ' '), findInPieces([], 'a')], [[], []]);
  assert.equal(findInPieces([{ text: 'İab', block: 1 }], 'ab')[0].from[1], 1, '소문자로 바꾸면 길이가 달라지는 글자');
});
