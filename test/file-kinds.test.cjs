// F1 파일 종류 판정(renderer/core/file-kinds.mjs)과 main의 magic 판정(main/files.cjs sniffKind)이 같은 규칙인지 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'file-kinds.mjs')).href);

test('kindFromPath: 확장자 표(대소문자 무시), 모르는 확장자와 확장자 없음은 text', async () => {
  const { kindFromPath } = await load();
  const cases = {
    'a/b.PNG': 'image', 'x.jpeg': 'image', 'x.avif': 'image', 'icon.svg': 'svg', 'doc.pdf': 'pdf', 'a.mp3': 'audio', 'a.flac': 'audio',
    'v.mp4': 'video', 'v.webm': 'video', 'd.csv': 'table', 'd.TSV': 'table', 'README.md': 'markdown', 'x.markdown': 'markdown',
    'w.docx': 'binary', 'z.zip': 'binary', 'a.exe': 'binary', 'src/app.js': 'text', 'Makefile': 'text', '.gitignore': 'text', 'dir.d/name': 'text'
  };
  for (const [file, kind] of Object.entries(cases)) assert.equal(kindFromPath(file), kind, file);
});

test('resolveKind: magic이 있으면 magic, 없으면 NUL 여부와 확장자로', async () => {
  const { resolveKind } = await load();
  assert.equal(resolveKind('image', 'binary', true), 'binary', '이름만 png인 zip');
  assert.equal(resolveKind('text', 'image', true), 'image', '확장자 없는 png');
  assert.equal(resolveKind('text', null, true), 'binary');
  assert.equal(resolveKind('svg', null, false), 'svg');
  assert.equal(resolveKind('table', null, true), 'binary');
  assert.equal(resolveKind('image', null, false), 'text', '형식을 알 수 없고 NUL도 없으면 텍스트(LFS 포인터 등)');
  assert.equal(resolveKind('binary', null, false), 'binary');
});

test('formatBytes와 상한 표', async () => {
  const { formatBytes, SIZE_LIMITS, HEX_LIMIT } = await load();
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(182 * 1024), '182 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3 MB');
  assert.equal(SIZE_LIMITS.image, 30 * 1024 * 1024);
  assert.equal(SIZE_LIMITS.pdf, 50 * 1024 * 1024);
  assert.equal(SIZE_LIMITS.video, 100 * 1024 * 1024);
  assert.equal(HEX_LIMIT, 64 * 1024);
  const { kindLimits } = require('../main/files.cjs');
  for (const kind of Object.keys(SIZE_LIMITS)) assert.equal(kindLimits[kind], SIZE_LIMITS[kind], kind + ' 상한이 main과 같다');
});

test('main sniffKind: magic 우선, LFS 포인터 표시, 텍스트 계열 확장자는 NUL이면 바이너리', async () => {
  const { sniffKind, magicKind, extensionKind } = require('../main/files.cjs');
  const { kindFromPath } = await load();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.equal(sniffKind('a.png', png).kind, 'image');
  assert.equal(sniffKind('noext', png).kind, 'image');
  assert.equal(sniffKind('doc.pdf', Buffer.from('%PDF-1.7\n')).kind, 'pdf');
  assert.equal(sniffKind('a.docx', Buffer.from('PK\x03\x04....word/document.xml', 'latin1')).label, 'Word 문서(ZIP)');
  assert.equal(sniffKind('fake.png', Buffer.from('PK\x03\x04\0\0', 'latin1')).kind, 'binary', '이름은 png, 내용은 zip');
  assert.equal(sniffKind('v.mp4', Buffer.from('\0\0\0\x18ftypisom\0\0\0\0', 'latin1')).kind, 'video');
  assert.equal(sniffKind('a.m4a', Buffer.from('\0\0\0\x18ftypM4A \0\0\0\0', 'latin1')).kind, 'audio');
  assert.equal(sniffKind('clip.mov', Buffer.from('\0\0\0\x14ftypqt  \0\0\0\0', 'latin1')).kind, 'binary', 'mov는 메타 정보만');
  assert.equal(sniffKind('a.exe', Buffer.from('MZ\x90\0', 'latin1')).kind, 'binary');
  const lfs = sniffKind('big.png', Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 123\n'));
  assert.deepEqual([lfs.kind, lfs.lfs], ['text', true]);
  assert.equal(sniffKind('data.csv', Buffer.from('a,b\n1,2\n')).kind, 'table');
  assert.equal(sniffKind('data.csv', Buffer.from([0x61, 0, 0x62])).kind, 'binary');
  assert.equal(sniffKind('x.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')).kind, 'svg');
  assert.equal(magicKind(Buffer.from('plain text')), null);
  // 확장자 표가 렌더러와 같다.
  for (const name of ['a.png', 'a.svg', 'a.pdf', 'a.mp3', 'a.mp4', 'a.csv', 'a.md', 'a.docx', 'a.zip', 'a.js', 'Makefile']) {
    assert.equal(extensionKind(name).kind, kindFromPath(name), name);
  }
});

test('hexLines(16진수 보기)와 formatDuration', async () => {
  const { hexLines, formatDuration } = await load();
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0x41]);
  const lines = hexLines(bytes);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '00000000  89 50 4e 47 0d 0a 1a 0a  00 00 00 0d 49 48 44 52  |.PNG........IHDR|');
  assert.ok(lines[1].startsWith('00000010  41 '));
  assert.ok(lines[1].endsWith('|A|'));
  assert.equal(lines[1].indexOf('|'), lines[0].indexOf('|'), '글자 칸이 줄마다 같은 자리');
  assert.deepEqual(hexLines(new Uint8Array(0)), []);
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3723), '1:02:03');
  assert.equal(formatDuration(NaN), '');
});
