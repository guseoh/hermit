const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const changes = require('../changes.cjs');
const { gitProjectSummary, gitBranches } = require('../main/ipc/git-extra.cjs');

function repo(commit = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-totals-'));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', windowsHide: true });
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.email', 't@example.com'], ['user.name', 't'], ['core.autocrlf', 'false']]) git('config', key, value);
  if (commit) { write('a.txt', '1\n2\n3\n'); write('back.txt', 'x\n'); git('add', '-A'); git('commit', '-qm', 'init'); }
  return { dir, git, write, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('F5 새 폴더·겹친 변경·상쇄·바이너리를 모든 화면이 같은 수로 센다', async () => {
  const { dir, git, write, done } = repo();
  try {
    write('new/one.txt', 'a\nb\n'); write('new/two.txt', 'a'); write('new/pic.bin', Buffer.from([1, 0, 2]));
    write('a.txt', '1\n2\n3\n4\n5\n'); git('add', 'a.txt'); write('a.txt', '1\n2\n3\n4\n'); // 넣은 두 줄 가운데 하나를 다시 지움
    write('back.txt', 'x\ny\n'); git('add', 'back.txt'); write('back.txt', 'x\n');            // 넣었다 모두 되돌림
    const snapshot = await changes.status(dir);
    assert.deepEqual(snapshot.totals, { files: 5, added: 4, removed: 0, binary: 1, unknown: 0 });
    assert.deepEqual(snapshot.files.filter(file => file.kind === 'new').map(file => [file.name, file.added]), [['new/one.txt', 2], ['new/pic.bin', null], ['new/two.txt', 1]]);
    const summary = await gitProjectSummary(dir);
    assert.deepEqual([summary.dirty, summary.add, summary.del, summary.binary], [5, 4, 0, 1]);
    assert.equal((await gitBranches(dir)).dirtyCount, 5);
    const rules = await import('../renderer/core/review-rules.mjs');
    const shown = rules.summarizeDiffTotals(snapshot.files, snapshot.totals);
    assert.deepEqual([shown.fileCount, shown.added, shown.removed], [5, 4, 0]);
    assert.equal(rules.lineCountText(rules.summaryOf(snapshot)), '추가 4줄 · 삭제 0줄\n바이너리 1개는 줄 수 없음');
  } finally { done(); }
});

test('F5 첫 커밋 전 저장소와 너무 큰 새 파일: 모르는 줄 수를 0으로 바꾸지 않는다', async () => {
  const { dir, git, write, done } = repo(false);
  try {
    write('a.txt', '1\n'); git('add', 'a.txt'); write('a.txt', '1\n2\n');
    write('big.txt', 'x\n'.repeat(600000));
    assert.deepEqual((await changes.status(dir)).totals, { files: 2, added: 2, removed: 0, binary: 0, unknown: 1 });
  } finally { done(); }
});

test('F5 이미 읽은 요약이 있을 때만 다른 화면의 값을 받아 바로 맞춘다', async () => {
  const { createProjectSummaryScheduler } = await import('../renderer/core/sidebar-model.mjs');
  const updates = [];
  const store = createProjectSummaryScheduler({ fetchSummary: async () => ({ branch: 'main', dirty: 1 }), onUpdate: (folder, data) => updates.push(data.dirty) });
  assert.equal(store.accept('C:\\p', { dirty: 3 }), false);
  store.request('C:\\p');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(store.accept('c:/p/', { dirty: 3 }), true);
  assert.deepEqual([store.get('C:\\p'), updates], [{ branch: 'main', dirty: 3 }, [1, 3]]);
});
