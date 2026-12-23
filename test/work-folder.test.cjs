// 작업 폴더를 정하는 함수 하나(renderer/core/selection.mjs resolveWorkFolder)와, 다른 곳이 따로 정하지 않는지.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = () => import('../renderer/core/selection.mjs');

test('탭 종류 6개: 폴더가 있으면 그 탭, 없으면 마지막 터미널', async () => {
  const { resolveWorkFolder } = await load();
  const lastPane = { cwd: 'C:\\work\\last' };
  const tabs = {
    터미널: [{ panes: [], activePane: { cwd: 'C:\\work\\a', promptDirectory: 'C:\\elsewhere' } }, 'C:\\work\\a'],
    작업: [{ task: { cwd: 'C:\\work\\task' } }, 'C:\\work\\task'],
    채팅: [{ chat: {}, cwd: 'C:\\work\\chat' }, 'C:\\work\\chat'],
    파일: [{ cwd: 'C:\\work\\file' }, 'C:\\work\\file'],
    노트: [{ name: '노트' }, 'C:\\work\\last'],
    'Git 개요': [{ name: 'Git 개요' }, 'C:\\work\\last']
  };
  for (const [name, [tab, want]] of Object.entries(tabs)) assert.equal(resolveWorkFolder({ tab, lastPane, task: { cwd: 'C:\\x' } }), want, name);
});

test('고정이 앞서고, 고정한 터미널이 닫히면 다른 폴더로 넘어가지 않으며, 아무것도 없으면 null이다', async () => {
  const { resolveWorkFolder } = await load();
  const tab = { cwd: 'C:\\b' };
  assert.equal(resolveWorkFolder({ pinned: { cwd: 'C:\\pin' }, tab }), 'C:\\pin');
  assert.equal(resolveWorkFolder({ closedPin: true, tab }), null);
  assert.equal(resolveWorkFolder({ task: { cwd: 'C:\\t' } }), 'C:\\t');
  assert.equal(resolveWorkFolder(), null);
});

test('도구가 폴더를 몰라 홈 폴더로 대신하지 않는다', () => {
  const root = path.join(__dirname, '..');
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  for (const name of ['renderer/views/settings-hub.mjs', 'workbench-tools.js', 'renderer/git/git-statusbar.mjs', 'renderer/git/git-overview.mjs', 'renderer/views/settings/controls.mjs', 'renderer/workspace/review.js'])
    assert.ok(!/api\.home\(/.test(read(name)), name);
  for (const name of ['renderer/git/git-statusbar.mjs', 'renderer/git/git-overview.mjs', 'renderer/views/settings/controls.mjs'])
    assert.ok(!/reviewCwd\?*\.*\(\)[^\n]*(?:actionTask|currentPane)/.test(read(name)), name + '가 순서를 따로 정한다');
});
