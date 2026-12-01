// 결과 비교의 파일 단위 선별 병합(main/compare-merge.cjs) 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyFileSelections, safeRelative } = require('../main/compare-merge.cjs');

test('비교 결과 파일 단위 선별 병합: 여러 worktree에서 고른 파일만 대상 폴더에 복사·삭제하고 경로 탈출을 막는다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cmerge-'));
  const target = path.join(root, 'target');
  const wtA = path.join(root, 'wt-codex');
  const wtB = path.join(root, 'wt-claude');
  fs.mkdirSync(path.join(target, 'src'), { recursive: true });
  fs.mkdirSync(path.join(wtA, 'src'), { recursive: true });
  fs.mkdirSync(path.join(wtB, 'test'), { recursive: true });

  fs.writeFileSync(path.join(target, 'src', 'a.js'), 'old A');
  fs.writeFileSync(path.join(target, 'obsolete.txt'), 'remove me');
  fs.writeFileSync(path.join(wtA, 'src', 'a.js'), 'codex A');
  fs.writeFileSync(path.join(wtB, 'test', 'b.test.js'), 'claude test');

  const result = await applyFileSelections(target, [
    { sourceCwd: wtA, file: 'src/a.js' },
    { sourceCwd: wtB, file: 'test/b.test.js' },
    { sourceCwd: wtA, file: 'obsolete.txt' }
  ]);
  assert.deepEqual(result.copied, ['src/a.js', 'test/b.test.js']);
  assert.deepEqual(result.deleted, ['obsolete.txt']);
  assert.equal(fs.readFileSync(path.join(target, 'src', 'a.js'), 'utf8'), 'codex A');
  assert.equal(fs.readFileSync(path.join(target, 'test', 'b.test.js'), 'utf8'), 'claude test');
  assert.equal(fs.existsSync(path.join(target, 'obsolete.txt')), false);

  assert.throws(() => safeRelative('../outside.js'), /허용되지 않은/);
  assert.throws(() => safeRelative('.git/config'), /허용되지 않은/);
  fs.rmSync(root, { recursive: true, force: true });
});
