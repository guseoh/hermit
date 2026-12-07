// U4-D 오른쪽 패널 순수 규칙(renderer/core/review-rules.mjs) 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/review-rules.mjs')).href);
}

test('buildResultSendText: 명령·종료 코드·cwd·ANSI 제거된 출력 끝 40줄을 조합한다', async () => {
  const { buildResultSendText } = await load();
  const lines = Array.from({ length: 55 }, (_, i) => `\x1b[31mline-${i + 1}\x1b[0m`).join('\n');
  const text = buildResultSendText({
    command: 'npm test',
    exitCode: 1,
    sourceCwd: 'C:\\repo',
    output: lines
  }, 40);
  assert.match(text, /^명령: npm test\n종료 코드: 1\ncwd: C:\\repo\n/);
  assert.ok(!text.includes('\x1b['), 'ANSI 이스케이프가 제거되어야 한다');
  assert.ok(text.includes('끝 40줄'));
  assert.ok(!text.includes('line-15\n'));
  assert.ok(text.includes('line-16\n'));
  assert.ok(text.includes('line-55'));
});

test('extractCardPreviewLines: 실패는 끝 6줄, 성공은 앞 6줄을 추출한다', async () => {
  const { extractCardPreviewLines } = await load();
  const out = Array.from({ length: 10 }, (_, i) => `row-${i + 1}`).join('\n');
  assert.equal(extractCardPreviewLines(out, { failed: false, maxLines: 6 }), 'row-1\nrow-2\nrow-3\nrow-4\nrow-5\nrow-6');
  assert.equal(extractCardPreviewLines(out, { failed: true, maxLines: 6 }), 'row-5\nrow-6\nrow-7\nrow-8\nrow-9\nrow-10');
});

test('splitChangesBySession: 세션 기준점 변경 파일과 현재 작업 트리 교집합만 세션 묶음으로 분리한다', async () => {
  const { splitChangesBySession, summarizeDiffTotals } = await load();
  const files = [
    { name: 'src/a.js', kind: 'unstaged', added: 10, removed: 2 },
    { name: 'src/b.js', kind: 'unstaged', added: 4, removed: 6 },
    { name: 'README.md', kind: 'new', added: 20, removed: 0 }
  ];
  const res = splitChangesBySession(files, new Set(['src\\a.js', 'deleted-not-in-tree.js']));
  assert.equal(res.hasSessionGroup, true);
  assert.deepEqual(res.sessionFiles.map(f => f.name), ['src/a.js']);
  assert.deepEqual(res.otherFiles.map(f => f.name), ['src/b.js', 'README.md']);

  const none = splitChangesBySession(files, new Set(['other.js']));
  assert.equal(none.hasSessionGroup, false);
  assert.equal(none.otherFiles.length, 3);

  const totals = summarizeDiffTotals(files);
  assert.deepEqual(totals, { fileCount: 3, entryCount: 3, added: 34, removed: 8, addRatio: 81 });
});
