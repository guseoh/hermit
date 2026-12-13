// PR 상세 작업 탭: 통합 diff를 파일 단위로 나누는 규칙, 탭 키, 저장소 불일치 거절.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'pr-tab.mjs')).href);

const combined = [
  'diff --git a/src/a.js b/src/a.js',
  'index 1111111..2222222 100644',
  '--- a/src/a.js',
  '+++ b/src/a.js',
  '@@ -1,2 +1,2 @@',
  '-old',
  '+new',
  ' same',
  'diff --git a/docs/new.md b/docs/new.md',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/docs/new.md',
  '@@ -0,0 +1 @@',
  '+hello',
  'diff --git a/gone.txt b/gone.txt',
  'deleted file mode 100644',
  '--- a/gone.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-bye',
  'diff --git a/img.png b/img.png',
  'Binary files a/img.png and b/img.png differ',
  ''
].join('\n');

test('splitCombinedDiff: 수정·추가·삭제·바이너리 파일을 각각 한 구역으로 나누고 경로를 고른다', async () => {
  const { splitCombinedDiff } = await load();
  const sections = splitCombinedDiff(combined);
  assert.deepEqual(sections.map(section => section.file), ['src/a.js', 'docs/new.md', 'gone.txt', 'img.png']);
  assert.equal(sections[0].lines[0], 'diff --git a/src/a.js b/src/a.js');
  assert.ok(sections[0].lines.includes('+new'));
  assert.ok(!sections[0].lines.some(line => line.startsWith('diff --git a/docs')), '다음 파일 머리줄이 앞 구역에 섞이지 않는다');
});

test('splitCombinedDiff: CRLF와 빈 입력', async () => {
  const { splitCombinedDiff } = await load();
  assert.deepEqual(splitCombinedDiff(''), []);
  assert.deepEqual(splitCombinedDiff(null), []);
  const sections = splitCombinedDiff(combined.replace(/\n/g, '\r\n'));
  assert.equal(sections.length, 4);
  assert.equal(sections[0].file, 'src/a.js');
  assert.ok(sections[0].lines.every(line => !line.endsWith('\r')));
});

test('prTabKey: 저장소 대소문자는 같게, 저장소가 다르면 같은 번호도 다른 키', async () => {
  const { prTabKey } = await load();
  assert.equal(prTabKey('Owner/Repo', 5), prTabKey('owner/repo', 5));
  assert.notEqual(prTabKey('owner/repo', 5), prTabKey('other/repo', 5));
  assert.notEqual(prTabKey('owner/repo', 5), prTabKey('owner/repo', 6));
});

test('pullDetails: 작업 폴더 origin과 PR 저장소가 다르면 gh를 부르기 전에 거절한다', async () => {
  const { pullDetails } = require('../changes.cjs');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-pr-tab-'));
  try {
    execFileSync('git', ['-C', repo, 'init', '-q']);
    execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/owner/repo.git']);
    await assert.rejects(pullDetails(repo, 3, false, 'other/repo'), /저장소\(owner\/repo\)가 PR 저장소와 다릅니다/);
    await assert.rejects(pullDetails(repo, 3, 'patch-ish'), /잘못된 PR 보기 형식/);
    await assert.rejects(pullDetails(repo, 0), /잘못된 PR 번호/);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
