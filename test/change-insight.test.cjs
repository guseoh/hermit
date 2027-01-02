// 변경 탭의 "함께 볼 것".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const changes = require('../changes.cjs');
const { relatedTo } = require('../main/change-insight.cjs');

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-insight-'));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const write = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const commit = files => { for (const [name, text] of Object.entries(files)) text === null ? fs.rmSync(path.join(root, name)) : write(name, text); git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  git('init', '-q');
  return { root, git, commit, clean: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }) };
}
test('함께 볼 것: 이름이 바뀐 파일을 잇고, 큰 커밋은 빼고, 까닭을 적는다', async () => {
  const r = repo();
  try {
    r.commit({ 'src/login.js': '1', 'src/session.js': '1', 'src/once.js': '1', 'test/login.test.js': "require('../src/login');", 'test/flow.test.js': "require('../src/login.js');", 'test/other.test.js': 'x' });
    r.commit({ 'src/login.js': '2', 'src/session.js': '2' });
    r.commit({ 'src/login.js': '3', 'src/session.js': null, 'src/auth-session.js': '2' });
    r.commit({ 'src/login.js': '4', ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['big/f' + i + '.txt', 'x'])) });
    r.commit({ 'src/login.js': '5', ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['big/f' + i + '.txt', 'y'])) });
    const { files, missing } = await relatedTo(changes, r.root, ['src/login.js']);
    assert.deepEqual(missing, []);
    const by = Object.fromEntries(files.map(item => [item.file, item.reasons.join(' / ')]));
    assert.match(by['test/login.test.js'], /이름이 맞는 시험/);
    assert.match(by['test/flow.test.js'], /login\.js를 부르는 시험/);
    assert.match(by['src/auth-session.js'], /login\.js의 최근 커밋 3개 중 3개에서 함께 바뀜/);
    assert.ok(files.length <= 5 && !files.some(item => /^big\/|once|other|^src\/session/.test(item.file)), JSON.stringify(by));
    assert.deepEqual((await relatedTo(changes, r.root, [])).files, []);
    // 시간 안에 못 읽으면 없다고 하지 않고 빠졌다고 한다.
    const slow = { repositoryPaths: changes.repositoryPaths, git: async (cwd, args, ms) => { if (args[0] === 'log') { assert.equal(ms, 3000); throw Object.assign(Error('시간'), { killed: true }); } return changes.git(cwd, args, ms); } };
    assert.deepEqual((await relatedTo(slow, r.root, ['src/login.js'])).missing, ['커밋']);
  } finally { r.clean(); }
});

test('커밋이 적은 저장소에서도 지어내지 않는다', async () => {
  const r = repo();
  try {
    r.commit({ 'src/only.js': '1', 'src/b.js': '1' });
    assert.deepEqual(await relatedTo(changes, r.root, ['src/only.js']), { files: [], missing: [] });
  } finally { r.clean(); }
});
