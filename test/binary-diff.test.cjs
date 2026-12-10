// F9 바이너리 diff: changes.diff의 바이너리 정보(options.binary)와, PDF 텍스트 비교에 쓰는 diff.mjs textPatch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const changes = require('../changes.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'git', 'diff.mjs')).href);
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const temp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-bdiff-')));

test('textPatch: 만든 헝크를 git apply하면 새 텍스트가 된다', async () => {
  const { textPatch, parsePatch } = await load();
  const cases = [
    ['a\nb\nc\n', 'a\nB\nc\n'],
    ['', 'one\ntwo\n'],
    ['one\ntwo\n', ''],
    ['x\n'.repeat(20) + 'tail\n', 'head\n' + 'x\n'.repeat(20)],
    [Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\n') + '\n', Array.from({ length: 40 }, (_, i) => i === 5 ? 'five' : i === 30 ? 'thirty' : 'line ' + i).join('\n') + '\n'],
    ['— 1쪽 —\n한글 문서 첫 줄\n같은 줄\n', '— 1쪽 —\n한글 문서 첫 줄 고침\n같은 줄\n— 2쪽 —\n새 쪽\n']
  ];
  const root = temp();
  try {
    git(root, 'init', '-q');
    git(root, 'config', 'core.autocrlf', 'false');
    for (const [index, [before, after]] of cases.entries()) {
      const file = path.join(root, 'f.txt');
      fs.writeFileSync(file, before);
      const patch = textPatch(before, after);
      assert.ok(patch.startsWith('@@ '), 'case ' + index);
      const full = 'diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n' + patch + '\n';
      execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', 'apply', '--unidiff-zero', '-'], { input: full });
      assert.equal(fs.readFileSync(file, 'utf8'), after, 'case ' + index);
      assert.ok(parsePatch(patch).rows.length > 0);
    }
    // 멀리 떨어진 두 변경은 헝크 둘, 가까우면 하나.
    assert.equal((cases[4] && textPatch(cases[4][0], cases[4][1]).match(/^@@ /gm).length), 2);
    assert.equal(textPatch('a\nb\nc\nd\n', 'A\nb\nc\nD\n').match(/^@@ /gm).length, 1);
    assert.equal(textPatch('same\n', 'same\n'), '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('changes.diff binary: 바이너리 수정·새 파일·삭제는 정보 객체, 옵션이 없으면 예전 문자열', async () => {
  const root = temp();
  try {
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'core.autocrlf', 'false');
    const bin = size => Buffer.from(Array.from({ length: size }, (_, i) => i % 7 === 0 ? 0 : i % 251));
    fs.writeFileSync(path.join(root, 'blob.bin'), bin(300));
    fs.writeFileSync(path.join(root, 'gone.bin'), bin(100));
    fs.writeFileSync(path.join(root, 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'init');
    fs.writeFileSync(path.join(root, 'blob.bin'), bin(400));
    fs.rmSync(path.join(root, 'gone.bin'));
    fs.writeFileSync(path.join(root, 'fresh.bin'), bin(50));
    fs.writeFileSync(path.join(root, 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="3"/>\n');

    const modified = await changes.diff(root, 'blob.bin', 'unstaged', { binary: true });
    assert.equal(modified.binary, true);
    assert.equal(modified.status, 'modified');
    assert.equal(modified.oldRef, 'HEAD');
    assert.deepEqual([modified.oldSize, modified.newSize], [300, 400]);
    assert.equal(modified.oldHash, git(root, 'rev-parse', 'HEAD:blob.bin').trim());
    assert.equal(modified.newHash, git(root, 'hash-object', 'blob.bin').trim());
    assert.equal(path.resolve(modified.root), path.resolve(root));
    assert.match(await changes.diff(root, 'blob.bin', 'unstaged'), /Binary files/, '옵션이 없으면 예전처럼 문자열');

    const deleted = await changes.diff(root, 'gone.bin', 'unstaged', { binary: true });
    assert.deepEqual([deleted.status, deleted.newSize, deleted.newHash, deleted.oldSize], ['deleted', null, null, 100]);
    const added = await changes.diff(root, 'fresh.bin', 'new', { binary: true });
    assert.deepEqual([added.status, added.oldRef, added.oldHash, added.newSize], ['added', null, null, 50]);
    assert.equal(await changes.diff(root, 'fresh.bin', 'new'), '바이너리 파일');
    // 8000바이트보다 작은 새 텍스트 파일은 바이너리가 아니다(읽지 않은 버퍼 칸의 0을 NUL로 보면 안 된다).
    fs.writeFileSync(path.join(root, 'small.md'), '# report B\n');
    const small = await changes.diff(root, 'small.md', 'new', { binary: true });
    assert.equal(typeof small, 'string');
    assert.match(small, /^\+# report B$/m);

    // SVG는 텍스트 diff가 기본이고, 'always'일 때만 이미지 비교용 정보를 준다.
    assert.match(await changes.diff(root, 'pic.svg', 'unstaged', { binary: true }), /^\+<svg/m);
    const svg = await changes.diff(root, 'pic.svg', 'unstaged', { binary: 'always' });
    assert.deepEqual([svg.binary, svg.status], [true, 'modified']);

    // 스테이지한 바이너리도 HEAD ↔ 작업 트리로 비교한다.
    git(root, 'add', 'blob.bin');
    const staged = await changes.diff(root, 'blob.bin', 'staged', { binary: true });
    assert.deepEqual([staged.kind, staged.status, staged.newSize], ['staged', 'modified', 400]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
