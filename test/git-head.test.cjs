const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitHead } = require('../main/git-head.cjs');

test('.git/HEAD로 저장소 뿌리와 브랜치를 찾는다(하위 폴더, worktree의 .git 파일, 분리된 HEAD, 저장소 아님)', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-head-'));
  try {
    const repo = path.join(base, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat/x\n');
    assert.deepEqual(await gitHead(path.join(repo, 'src', 'deep')), { root: repo, branch: 'feat/x' });

    const wt = path.join(base, 'wt');
    const wtGit = path.join(repo, '.git', 'worktrees', 'wt');
    fs.mkdirSync(wt);
    fs.mkdirSync(wtGit, { recursive: true });
    fs.writeFileSync(path.join(wt, '.git'), 'gitdir: ' + wtGit + '\n');
    fs.writeFileSync(path.join(wtGit, 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n');
    assert.deepEqual(await gitHead(wt), { root: wt, branch: '0123456' });

    const plain = path.join(base, 'plain');
    fs.mkdirSync(plain);
    // 임시 폴더 위쪽에 저장소가 없다고 가정한다(있다면 그 저장소를 찾는 것도 맞는 동작).
    const above = await gitHead(plain);
    assert.ok(above === null || !above.root.startsWith(base));
    assert.equal(await gitHead('relative/path'), null);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
