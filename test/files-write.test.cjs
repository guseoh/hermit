// Markdown 고쳐 쓰기(main/files.cjs): 바깥에서 바뀐 파일을 덮지 않고, 줄 끝과 인코딩을 지키고, 폴더 밖과 다른 종류는 쓰지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText, writeMarkdown } = require('../main/files.cjs');

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-files-write-'));

test('읽은 글이 그대로면 쓰고, 임시 파일을 남기지 않는다', async () => {
  const root = folder(), file = path.join(root, 'a.md');
  fs.writeFileSync(file, '# 하나\n');
  assert.deepEqual(await writeMarkdown(root, 'a.md', '# 둘\n', { base: '# 하나\n' }), { conflict: false, text: '# 둘\n' });
  assert.equal(fs.readFileSync(file, 'utf8'), '# 둘\n');
  assert.deepEqual(fs.readdirSync(root), ['a.md']);
});

test('그 사이 바뀐 파일은 덮지 않고 지금 글을 알려 준다. 그 글을 보고 다시 저장하면 쓴다', async () => {
  const root = folder(), file = path.join(root, 'a.md');
  fs.writeFileSync(file, '에이전트가 고친 글\n');
  assert.deepEqual(await writeMarkdown(root, 'a.md', '내 글\n', { base: '처음 글\n' }), { conflict: true, text: '에이전트가 고친 글\n' });
  assert.equal(fs.readFileSync(file, 'utf8'), '에이전트가 고친 글\n');
  assert.equal((await writeMarkdown(root, 'a.md', '내 글\n', { base: '에이전트가 고친 글\n' })).conflict, false);
  assert.equal(fs.readFileSync(file, 'utf8'), '내 글\n');
});

test('CRLF 파일은 편집칸이 LF로 돌려줘도 CRLF로 남고, BOM도 지킨다', async () => {
  const root = folder(), file = path.join(root, 'a.md');
  fs.writeFileSync(file, '\ufeff하나\r\n둘\r\n');
  const { text } = await readText(root, 'a.md');
  await writeMarkdown(root, 'a.md', text.replace(/\r\n/g, '\n') + '셋\n', { base: text.replace(/\r\n/g, '\n') });
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeff하나\r\n둘\r\n셋\r\n');
});

test('UTF-8이 아닌 파일은 읽을 때 알리고, 쓰지 않는다', async () => {
  const root = folder(), file = path.join(root, 'a.md'), bytes = Buffer.from([0xb0, 0xa1, 0x0a]); // CP949 '가'
  fs.writeFileSync(file, bytes);
  const read = await readText(root, 'a.md');
  assert.equal(read.utf8, false);
  await assert.rejects(writeMarkdown(root, 'a.md', '가\n', { base: read.text }), /UTF-8/);
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test('폴더 밖, .git, Markdown이 아닌 파일, 없는 파일에는 쓰지 않는다', async () => {
  const root = folder(), out = folder();
  fs.writeFileSync(path.join(root, 'a.js'), '1');
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'x.md'), '1');
  fs.writeFileSync(path.join(out, 'x.md'), '밖');
  await assert.rejects(writeMarkdown(root, 'a.js', '2', { base: '1' }), /Markdown/);
  await assert.rejects(writeMarkdown(root, '.git/x.md', '2', { base: '1' }), /\.git/);
  await assert.rejects(writeMarkdown(root, path.join('..', path.basename(out), 'x.md'), '2', { base: '밖' }), /밖의 경로/);
  await assert.rejects(writeMarkdown(root, 'none.md', '2', { base: '' }), /파일이 없습니다/);
  fs.symlinkSync(out, path.join(root, 'link'), 'junction');
  await assert.rejects(writeMarkdown(root, 'link/x.md', '2', { base: '밖' }), /밖의 경로/);
  assert.equal(fs.readFileSync(path.join(out, 'x.md'), 'utf8'), '밖');
});
