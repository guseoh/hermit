// 파일 탐색·검색(main/files.cjs) 테스트: 폴더 목록 정렬·무시 표시, 경로 가두기, rg·git grep 검색.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listDirectory, searchText, findRipgrep } = require('../main/files.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-files-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  fs.mkdirSync(path.join(root, 'src', 'deep'), { recursive: true });
  fs.mkdirSync(path.join(root, 'build'));
  fs.writeFileSync(path.join(root, '.gitignore'), 'build/\n*.log\n');
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'const Answer = 42;\nfunction login() { return "LOGIN"; }\n');
  fs.writeFileSync(path.join(root, 'src', 'deep', 'b.txt'), 'nothing\nlogin here\n');
  fs.writeFileSync(path.join(root, 'z.log'), 'login in log\n');
  fs.writeFileSync(path.join(root, 'build', 'out.js'), 'login build\n');
  fs.writeFileSync(path.join(root, 'README.md'), '# 로그인\n');
  return root;
}

test('폴더 목록: 폴더 먼저, 이름순, Git 무시 항목 표시, 한 단계씩', async () => {
  const root = fixture();
  const top = await listDirectory(root);
  assert.deepEqual(top.entries.map(entry => [entry.name, entry.dir, entry.ignored]),
    [['build', true, true], ['src', true, false], ['.gitignore', false, false], ['README.md', false, false], ['z.log', false, true]]);
  const src = await listDirectory(root, 'src');
  assert.deepEqual(src.entries.map(entry => entry.path), ['src/deep', 'src/app.js']);
  assert.equal(src.path, 'src');
});

test('작업 폴더 밖이나 .git은 열지 않는다', async () => {
  const root = fixture();
  await assert.rejects(listDirectory(root, '..'), /밖의 경로/);
  await assert.rejects(listDirectory(root, 'src/../../'), /밖의 경로/);
  await assert.rejects(listDirectory(root, '.git'), /\.git/);
});

test('git grep 검색: 대소문자 무시가 기본, 무시된 파일은 빼고, 정규식은 켤 때만', async () => {
  const root = fixture();
  const found = await searchText(root, 'login', { engine: 'git' });
  assert.equal(found.engine, 'git');
  assert.deepEqual(found.matches.map(match => match.path + ':' + match.line).sort(), ['src/app.js:2', 'src/deep/b.txt:2']);
  const exact = await searchText(root, 'LOGIN', { engine: 'git', caseSensitive: true });
  assert.deepEqual(exact.matches.map(match => [match.path, match.column]), [['src/app.js', 28]]);
  assert.equal((await searchText(root, 'log.n here', { engine: 'git' })).matches.length, 0, '기본은 글자 그대로 찾는다');
  assert.equal((await searchText(root, 'log.n here', { engine: 'git', regex: true })).matches.length, 1);
  assert.deepEqual(await searchText(root, '   '), { engine: null, matches: [], truncated: false });

  // Git 저장소가 아닌 폴더에서도 rg 없이 git grep --no-index로 검색한다.
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-files-plain-'));
  fs.mkdirSync(path.join(plain, 'sub'));
  fs.writeFileSync(path.join(plain, 'sub', 'a.js'), 'function login() {}\nlogin();\n');
  const plainFound = await searchText(plain, 'login()', { engine: 'git' });
  assert.equal(plainFound.engine, 'git');
  assert.deepEqual(plainFound.matches.map(match => match.path + ':' + match.line), ['sub/a.js:1', 'sub/a.js:2']);
});

test('rg가 있으면 rg로 같은 결과를 낸다', { skip: !findRipgrep() && 'rg를 찾지 못함' }, async () => {
  const root = fixture();
  const found = await searchText(root, 'login');
  assert.equal(found.engine, 'rg');
  assert.deepEqual(found.matches.map(match => match.path + ':' + match.line + ':' + match.column).sort(), ['src/app.js:2:10', 'src/deep/b.txt:2:1']);
  assert.equal((await searchText(root, '로그인')).matches[0].path, 'README.md');
});

test('소스 탭용 읽기: 작업 폴더 안의 텍스트만', async () => {
  const { readText } = require('../main/files.cjs');
  const root = fixture();
  assert.deepEqual(await readText(root, 'src/app.js'), { path: 'src/app.js', text: 'const Answer = 42;\nfunction login() { return "LOGIN"; }\n' });
  fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([1, 0, 2]));
  await assert.rejects(readText(root, 'bin.dat'), /바이너리/);
  await assert.rejects(readText(root, '../x'), /밖의 경로/);
  await assert.rejects(readText(root, 'src'), /텍스트 파일/);
});

test('C9 이미지 바이트 읽기: 작업 폴더 안의 이미지만, 종류·크기·경로를 검사한다', async () => {
  const { readBytes } = require('../main/files.cjs');
  const root = fixture();
  fs.mkdirSync(path.join(root, 'img'));
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  fs.writeFileSync(path.join(root, 'img', 'a.png'), png);
  const read = await readBytes(root, 'img/a.png', 'image');
  assert.equal(read.path, 'img/a.png');
  assert.equal(read.mime, 'image/png');
  assert.deepEqual([...read.bytes], [...png]);
  await assert.rejects(readBytes(root, 'src/app.js', 'image'), /이 종류로 열 수 없는/);
  await assert.rejects(readBytes(root, '../outside.png', 'image'), /작업 폴더 밖/);
  await assert.rejects(readBytes(root, 'img/a.png', 'video'), /알 수 없는 파일 종류/);
  await assert.rejects(readBytes(root, '.git/HEAD.png', 'image'), /\.git/);
});

test('F2 files-read-bytes: { bytes, mime, size, mtime, kind }, magic 우선, 상한 넘으면 메타만, head면 앞부분만', async () => {
  const { readBytes } = require('../main/files.cjs');
  const root = fixture();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  fs.writeFileSync(path.join(root, 'shot.png'), png);
  const read = await readBytes(root, 'shot.png');
  assert.equal(read.kind, 'image');
  assert.equal(read.mime, 'image/png');
  assert.equal(read.size, png.length);
  assert.ok(read.mtime > 0);
  assert.deepEqual([...read.bytes], [...png]);
  // 확장자가 없어도, 이름이 틀려도 magic을 따른다.
  fs.writeFileSync(path.join(root, 'noext'), png);
  assert.equal((await readBytes(root, 'noext')).kind, 'image');
  fs.writeFileSync(path.join(root, 'report.docx'), Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(70 * 1024, 7)]));
  const docx = await readBytes(root, 'report.docx');
  assert.deepEqual([docx.kind, docx.tooLarge, docx.bytes.length, docx.truncated, docx.size], ['binary', undefined, 64 * 1024, true, 70 * 1024 + 4], '바이너리는 앞 64KB만(16진수 보기)');
  const head = await readBytes(root, 'shot.png', { head: true, maxBytes: 8 });
  assert.deepEqual([head.bytes.length, head.truncated], [8, true], 'head는 앞부분만');
  const capped = await readBytes(root, 'shot.png', { maxBytes: 10 });
  assert.equal(capped.tooLarge, true, '호출자가 준 상한이 더 작으면 그것을 따른다');
  // 경계: 밖, .git, 폴더
  await assert.rejects(readBytes(root, '../x.png'), /밖의 경로/);
  await assert.rejects(readBytes(root, 'src'), /파일을 찾을 수 없/);
});

test('F2 링크로 작업 폴더 밖을 가리키면 거절한다(realpath 재검사)', async () => {
  const { readBytes, readText } = require('../main/files.cjs');
  const root = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-outside-'));
  fs.writeFileSync(path.join(outside, 'secret.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  fs.symlinkSync(outside, path.join(root, 'escape'), 'junction');
  await assert.rejects(readBytes(root, 'escape/secret.png'), /밖의 경로/);
  await assert.rejects(readText(root, 'escape/secret.png'), /밖의 경로/);
});

test('외부 앱으로 열기: 실행되는 형식은 막는다', () => {
  const { canOpenExternally } = require('../main/files.cjs');
  for (const name of ['a.png', 'doc.pdf', 'clip.mp4', 'report.docx', 'data.csv']) assert.equal(canOpenExternally(name), true, name);
  for (const name of ['setup.exe', 'run.BAT', 'x.ps1', 'a.js', 'link.lnk', 'a.vbs', 'p.msi', 'h.hta', 'u.url']) assert.equal(canOpenExternally(name), false, name);
});
