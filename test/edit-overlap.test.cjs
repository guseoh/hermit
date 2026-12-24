// 같은 파일 수정 경고(v3 6.3)와 선택 기능의 기본값.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = name => import(`../renderer/core/${name}.mjs`);
const NOW = 1_700_000_000_000;
const min = n => NOW - n * 60000;
const edit = (file, at) => ({ path: file, at });
const pairs = map => [...map].map(([id, list]) => [id, list.map(item => [item.file, item.others, item.sure])]);

test('10분 안에 같은 파일을 고친 두 세션을 양쪽에 알린다', async () => {
  const { editOverlaps } = await load('edit-overlap');
  const sessions = [
    { id: 'a', cwd: 'C:\\w\\shop', run: { edits: [edit('C:\\w\\shop\\src\\pay.js', min(3)), edit('C:\\w\\shop\\src\\only.js', min(1))] } },
    { id: 'b', cwd: 'C:\\w\\shop\\src', run: { edits: [edit('c:/w/shop/src/pay.js', min(1))] } }
  ];
  assert.deepEqual(pairs(editOverlaps(sessions, { now: NOW })), [['a', [['C:\\w\\shop\\src\\pay.js', ['b'], true]]], ['b', [['c:/w/shop/src/pay.js', ['a'], true]]]]);
  assert.equal(editOverlaps(sessions, { now: NOW + 11 * 60000 }).size, 0, '10분이 지나면 사라진다');
});

test('다른 worktree의 같은 상대 경로, 한 세션이 두 번 고친 파일은 겹침이 아니다', async () => {
  const { editOverlaps } = await load('edit-overlap');
  assert.equal(editOverlaps([
    { id: 'a', cwd: 'C:\\w\\shop', run: { edits: [edit('C:\\w\\shop\\a.js', min(1))] } },
    { id: 'b', cwd: 'C:\\w\\shop-2', run: { edits: [edit('C:\\w\\shop-2\\a.js', min(1))] } },
    { id: 'c', cwd: 'C:\\w\\x', run: null }
  ], { now: NOW }).size, 0);
});

test('명령으로 고친 것은 추정이고, 둘 다 추정이면 알리지 않는다', async () => {
  const { editOverlaps, guessWrites } = await load('edit-overlap');
  const shell = { tools: [{ command: 'sed -i s/a/b/ src/pay.js', startedAt: min(2), endedAt: min(2), isError: null }] };
  const sure = { edits: [edit('C:\\w\\shop\\src\\pay.js', min(3))] };
  const cwd = 'C:\\w\\shop';
  assert.deepEqual(pairs(editOverlaps([{ id: 'a', cwd, run: sure }, { id: 'b', cwd, run: shell }], { now: NOW })).map(([id, list]) => [id, list[0][2]]), [['a', false], ['b', false]]);
  assert.equal(editOverlaps([{ id: 'a', cwd, run: shell }, { id: 'b', cwd, run: shell }], { now: NOW }).size, 0);
  assert.deepEqual(guessWrites('npm test -- src/pay.test.js', cwd), [], '읽거나 돌리기만 한 명령');
  assert.deepEqual(guessWrites('cat a.txt 2>&1', cwd), []);
  assert.deepEqual(guessWrites("Set-Content -Path '..\\b c.md' -Value x", cwd), ['C:\\w\\b c.md']);
});

test('대화 기록: 고친 파일의 전체 경로와 시각을 메모리에만 남기고, 실패한 수정은 뺀다', () => {
  const { emptyWork, applyClaudeWork, applyCodexWork, snapshotWork } = require('../main/session-work.cjs');
  const cwd = 'C:\\w\\demo', at = '2026-12-23T01:00:00Z';
  const work = emptyWork();
  const use = (id, name, input) => ({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  applyClaudeWork(work, use('1', 'Edit', { file_path: 'C:\\w\\other\\a.js' }), { cwd });
  applyClaudeWork(work, use('2', 'Read', { file_path: 'C:\\w\\demo\\b.js' }), { cwd });
  applyClaudeWork(work, use('3', 'Write', { file_path: 'C:\\w\\demo\\c.js' }), { cwd });
  applyClaudeWork(work, { type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: '3', content: 'x', is_error: true }] } }, { cwd });
  assert.deepEqual(snapshotWork(work).edits, [{ path: 'C:\\w\\other\\a.js', at: Date.parse(at) }]);
  const codex = emptyWork();
  applyCodexWork(codex, { type: 'response_item', timestamp: at, payload: { type: 'custom_tool_call', call_id: 'x', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/a.js\n*** End Patch' } }, { cwd });
  assert.deepEqual(snapshotWork(codex).edits.map(item => item.path), ['C:\\w\\demo\\src\\a.js']);
});

test('선택 기능: 동작을 바꾸는 것은 꺼 둔 채로 시작하고, 고른 값만 덮는다', async () => {
  const { normalizeFeatures } = await load('optional-features');
  assert.deepEqual(normalizeFeatures(null), { workGroups: true, editOverlap: true, instructionView: true, limitResume: false, sleep: false });
  assert.equal(normalizeFeatures({ sleep: true, editOverlap: 'no', other: true }).sleep, true);
  assert.equal(normalizeFeatures({ editOverlap: 'no' }).editOverlap, true);
});
