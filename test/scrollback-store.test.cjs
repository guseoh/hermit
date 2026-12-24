// C1 스크롤백 보존: 패인당 1,000줄, 전체 8 MB, UUID만, 목록에 없는 기록은 지움.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../main/scrollback-store.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-scrollback-'));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('tailText: 마지막 1,000줄만, 제어 문자와 끝 빈 줄을 뺀다', () => {
  const text = Array.from({ length: 1500 }, (_, i) => 'line ' + i).join('\r\n') + '\n\n';
  const tail = store.tailText(text);
  const lines = tail.split('\n');
  assert.equal(lines.length, 1000);
  assert.equal(lines[0], 'line 500');
  assert.equal(lines.at(-1), 'line 1499');
  assert.equal(store.tailText('a\x1b[31mb\x07c'), 'a[31mbc');
});

test('save·load·list: 메타 정보를 다듬어 저장하고 다시 읽는다', () => {
  const dir = temp();
  assert.equal(store.save(dir, [{ id: id(1), text: 'hello\nworld', meta: { cwd: 'C:\\repo', name: '셸', launcher: 'shell', provider: '', sessionId: 'nope' } }], { now: 1000 }), 1);
  const loaded = store.load(dir, id(1));
  assert.equal(loaded.text, 'hello\nworld');
  assert.equal(loaded.cwd, 'C:\\repo');
  assert.equal(loaded.sessionId, '');
  assert.equal(loaded.savedAt, 1000);
  store.save(dir, [{ id: id(2), text: 'agent', meta: { launcher: 'claude', provider: 'claude', sessionId: id(9) } }], { keep: [id(1)], now: 2000 });
  assert.deepEqual(store.list(dir).map(item => [item.id, item.provider, item.sessionId]), [[id(2), 'claude', id(9)], [id(1), '', '']]);
});

test('save: 목록에도 keep에도 없는 기록은 지우고, 빈 텍스트면 예전 기록을 둔다', () => {
  const dir = temp();
  store.save(dir, [{ id: id(1), text: 'one' }, { id: id(2), text: 'two' }], { now: 1 });
  store.save(dir, [{ id: id(1), text: '   ' }], { now: 2 });
  assert.equal(store.load(dir, id(1)).text, 'one');
  assert.equal(store.load(dir, id(2)), null);
  assert.equal(fs.existsSync(path.join(dir, id(2) + '.txt')), false);
});

test('save: 잘못된 id는 받지 않는다(경로 조작)', () => {
  const dir = temp();
  assert.equal(store.save(dir, [{ id: '../evil', text: 'x' }, { id: 'abc', text: 'y' }]), 0);
  assert.deepEqual(fs.readdirSync(dir), ['index.json']);
  assert.equal(store.load(dir, '..\\index'), null);
});

test('save: 전체 8 MB를 넘으면 오래된 기록부터 버린다', () => {
  const dir = temp();
  const big = Array.from({ length: 900 }, () => 'x'.repeat(1000)).join('\n');
  for (let n = 1; n <= 10; n++) store.save(dir, [{ id: id(n), text: big }], { keep: store.list(dir).map(item => item.id), now: n });
  const ids = store.list(dir).map(item => item.id);
  assert.ok(ids.length < 10 && ids.length >= 8, String(ids.length));
  assert.equal(ids[0], id(10));
  assert.ok(!ids.includes(id(1)));
  const total = fs.readdirSync(dir).filter(name => name.endsWith('.txt')).reduce((sum, name) => sum + fs.statSync(path.join(dir, name)).size, 0);
  assert.ok(total <= store.maxTotalBytes);
});

const { pathToFileURL } = require('node:url');
const loadRestore = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'restore-history.mjs')).href);

test('restore-history: 시각·구분선·흐린 블록', async () => {
  const { historyStamp, dividerLine, historyBlock } = await loadRestore();
  assert.equal(historyStamp(new Date(2026, 11, 8, 12, 40).getTime()), '12-08 12:40');
  assert.equal(historyStamp('x'), '');
  assert.equal(dividerLine('12-08 12:40'), '— 이전 세션 기록 · 12-08 12:40 · 실행 중 아님 —');
  const block = historyBlock('a\nb\x1b[31m\n\n', '12-08 12:40', 3);
  assert.equal(block, '\x1b[2ma\r\nb[31m\x1b[0m\r\n\x1b[2m— 이전 세션 기록 · 12-08 12:40 · 실행 중 아님 —\x1b[0m\r\n\r\n\r\n');
});

test('restore-history: [대화 재개]는 확인된 대화 ID가 있을 때만(F7: agy도 훅이 알려 준 ID로 이어 연다)', async () => {
  const { restoreActions } = await loadRestore();
  assert.deepEqual(restoreActions({ provider: 'claude', sessionId: id(3) }), ['resume', 'new', 'view']);
  assert.deepEqual(restoreActions({ provider: 'codex', sessionId: id(3) }), ['resume', 'new', 'view']);
  assert.deepEqual(restoreActions({ provider: 'claude', sessionId: '' }), ['new', 'view']);
  assert.deepEqual(restoreActions({ provider: 'agy', sessionId: id(3) }), ['resume', 'new', 'view']);
  assert.deepEqual(restoreActions({ provider: 'agy', sessionId: '' }), ['new', 'view']);
});
