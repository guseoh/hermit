// C8 파일 끌어다 놓기: 셸 문법에 맞게 따옴표를 친 경로(renderer/core/text-utils.mjs의 dropPath).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'text-utils.mjs')).href);

test('PowerShell(5.1·7): 늘 작은따옴표, 안의 작은따옴표는 두 번', async () => {
  const { dropPath } = await load();
  assert.equal(dropPath(String.raw`C:\work\a.txt`, 'shell'), String.raw`'C:\work\a.txt'`);
  assert.equal(dropPath(String.raw`C:\My Files\it's $x.txt`, 'pwsh'), String.raw`'C:\My Files\it''s $x.txt'`);
});

test("Git Bash: '/c/…' 형태로 늘 작은따옴표", async () => {
  const { dropPath } = await load();
  assert.equal(dropPath(String.raw`C:\Users\a b\f.txt`, 'gitbash'), `'/c/Users/a b/f.txt'`);
  assert.equal(dropPath(String.raw`D:\it's`, 'gitbash'), String.raw`'/d/it'\''s'`);
  assert.equal(dropPath('E:\\', 'gitbash'), `'/e'`);
  assert.equal(dropPath(String.raw`\\server\share\f`, 'gitbash'), `'//server/share/f'`);
});

test('WSL: /mnt/c/…, 특수 문자가 있을 때만 작은따옴표, \\\\wsl$ 경로는 리눅스 경로로', async () => {
  const { dropPath } = await load();
  assert.equal(dropPath(String.raw`C:\work\a.txt`, 'wsl'), '/mnt/c/work/a.txt');
  assert.equal(dropPath(String.raw`C:\My Files\a.txt`, 'wsl'), `'/mnt/c/My Files/a.txt'`);
  assert.equal(dropPath(String.raw`\\wsl.localhost\Ubuntu\home\u\f.txt`, 'wsl'), '/home/u/f.txt');
  assert.equal(dropPath(String.raw`\\wsl$\Ubuntu`, 'wsl'), '/');
  assert.equal(dropPath(String.raw`\\server\share\f`, 'wsl'), String.raw`'\\server\share\f'`);
});

test('에이전트 CLI·cmd·사용자 정의는 예전처럼 필요할 때만 큰따옴표', async () => {
  const { dropPath } = await load();
  assert.equal(dropPath(String.raw`C:\a\b.png`, 'claude'), String.raw`C:\a\b.png`);
  assert.equal(dropPath(String.raw`C:\a b\c.png`, 'codex'), String.raw`"C:\a b\c.png"`);
  assert.equal(dropPath(String.raw`C:\a b\c`, 'cmd'), String.raw`"C:\a b\c"`);
});
