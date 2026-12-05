// 작업 근거(main/ipc/work-evidence.cjs): HEAD·브랜치·작업 트리 지문. 새 파일·수정이 지문을 바꾸고, 사용자 인덱스는 그대로다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const changes = require('../changes.cjs');
const { workEvidence } = require('../main/ipc/work-evidence.cjs');

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

test('작업 트리 지문은 내용이 같으면 같고, 수정·새 파일이면 바뀐다. 인덱스는 건드리지 않는다', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-evidence-')));
  try {
    assert.equal(await workEvidence(changes, root), null, 'Git 폴더가 아니면 null');
    assert.equal(await workEvidence(changes, 'relative'), null);
    git(root, 'init', '-q', '-b', 'main');
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
    fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
    const first = await workEvidence(changes, root);
    assert.equal(first.branch, 'main');
    assert.equal(first.head, git(root, 'rev-parse', 'HEAD'));
    assert.match(first.tree, /^[0-9a-f]{40}$/);
    assert.equal((await workEvidence(changes, root)).tree, first.tree, '같은 내용이면 같은 지문');
    fs.writeFileSync(path.join(root, 'a.txt'), 'two\n');
    assert.notEqual((await workEvidence(changes, root)).tree, first.tree, '내용이 바뀌면 다른 지문');
    assert.equal(git(root, 'status', '--porcelain'), '?? a.txt', '사용자 인덱스는 그대로');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
