// 통과 옆의 "확인할 것".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer/core', name)).href);
const changes = require('../changes.cjs');
const { testConcerns } = require('../main/change-insight.cjs');

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-insight-'));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const write = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const commit = files => { for (const [name, text] of Object.entries(files)) text === null ? fs.rmSync(path.join(root, name)) : write(name, text); git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  git('init', '-q');
  return { root, git, commit, clean: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }) };
}
const body = (n, extra = '') => `const assert = require('assert');\n${Array.from({ length: n }, (_, i) => `test('이름 ${i}', () => { assert.equal(f(${i}), ${i}); });`).join('\n')}\n${extra}`;

test('시험이 약해진 변경만 알린다: 이름이 바뀌거나 옮긴 시험은 아니다', async () => {
  const r = repo();
  try {
    const first = r.commit({ 'test/a.test.js': body(4), 'test/b.test.js': body(3), 'src/app.js': 'assert(1);\n', 'package.json': '{\n"scripts": {\n"test": "node --test",\n"build": "x"\n}\n}\n' });
    const tell = async (before, after) => (await testConcerns(changes, r.root, { before, after })).items.map(item => [item.kind, item.file]);
    const skipped = r.commit({ 'test/a.test.js': body(4).replace("test('이름 1'", "test.skip('이름 1'") });
    assert.deepEqual(await tell(first, skipped), [['skipped', 'test/a.test.js']]);
    assert.deepEqual(await tell(skipped, first), [], '다시 켠 것은 알리지 않는다');
    const fewer = r.commit({ 'test/a.test.js': body(2), 'src/app.js': '' });
    assert.deepEqual(await tell(first, fewer), [['asserts', 'test/a.test.js']], '시험이 아닌 파일의 단언은 세지 않는다');
    const renamed = r.commit({ 'test/b.test.js': null, 'test/c.test.js': body(3) });
    assert.deepEqual(await tell(fewer, renamed), []);
    const moved = r.commit({ 'test/c.test.js': null, 'test/a.test.js': body(2) + body(3).replaceAll('이름', '옮긴') });
    assert.deepEqual(await tell(renamed, moved), [], '다른 파일로 옮긴 단언');
    const gone = r.commit({ 'test/a.test.js': null });
    assert.deepEqual(await tell(moved, gone), [['deleted', 'test/a.test.js']]);
    const setup = r.commit({ 'package.json': '{\n"scripts": {\n"test": "node --test || exit 0",\n"build": "x"\n}\n}\n', '.github/workflows/ci.yml': 'on: push\n' });
    assert.deepEqual((await tell(gone, setup)).sort(), [['setup', '.github/workflows/ci.yml'], ['setup', 'package.json']]);
    const other = r.commit({ 'package.json': '{\n"scripts": {\n"test": "node --test || exit 0",\n"build": "y"\n}\n}\n' });
    assert.deepEqual(await tell(setup, other), [], '시험과 상관없는 줄');
    await assert.rejects(testConcerns(changes, r.root, { before: 'f'.repeat(40), after: other }), '읽지 못한 것은 문제없음이 아니다');
    await assert.rejects(testConcerns(changes, r.root, { before: '--output=x', after: other }));
  } finally { r.clean(); }
});

test('건수는 명령이 같은 지난 통과하고만 견준다', async () => {
  const { countConcerns, keepPass, lastPass } = await load('test-integrity.mjs');
  const counts = (total, skipped = 0) => ({ total, skipped, failed: 0, ran: total - skipped });
  assert.deepEqual(countConcerns(counts(12), counts(11, 2)).map(item => item.kind), ['fewer', 'skips']);
  assert.deepEqual(countConcerns(counts(12, 1), counts(14, 1)), []);
  assert.deepEqual([countConcerns(null, counts(1)), countConcerns(counts(1), null)], [[], []], '모르면 말하지 않는다');
  const saved = keepPass(undefined, { profile: '단위', profileVersion: 'v1', counts: counts(12), head: 'h', tree: 't', treeAfter: 't2', at: 1, output: '비밀' });
  assert.deepEqual(saved, { 단위: { profileVersion: 'v1', counts: counts(12), head: 'h', tree: 't2', at: 1 } });
  assert.equal(lastPass(saved, { profile: '단위', profileVersion: 'v2' }), null, '명령이 바뀌었으면 다른 검사다');
  assert.equal(lastPass(saved, { profile: '단위', profileVersion: 'v1' }).tree, 't2');
  assert.equal(lastPass(undefined, { profile: '단위', profileVersion: 'v1' }), null);
});
