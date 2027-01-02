// README가 코드와 어긋나기 쉬운 곳: 코드에서 셀 수 있는 이름과 개수만 본다. 문장은 시험하지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..'), readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const load = file => import(pathToFileURL(path.join(root, 'renderer', file)).href);
const section = title => { const from = readme.indexOf(title); assert.ok(from >= 0, title); return readme.slice(from, readme.indexOf('\n###', from + 4)); };

test('레이아웃 모드의 이름과 개수가 README와 같다', async () => {
  const { modes } = await load('views/layout-modes.mjs');
  const text = section('가지 레이아웃 모드');
  assert.match(readme, new RegExp(`${modes.length}가지 레이아웃 모드`));
  assert.deepEqual([...text.matchAll(/^\| \*\*(\w+)\*\* \|/gm)].map(match => match[1].toLowerCase()), modes);
});

test('오른쪽 검토 탭의 이름과 개수가 README와 같다', async () => {
  const { dockTabs } = await load('views/dock-rail.mjs');
  const line = readme.split('\n').find(text => text.includes('개 검토 탭'));
  assert.match(line, new RegExp(`${dockTabs.length}개 검토 탭`));
  assert.deepEqual([...line.matchAll(/`([^`]+)`/g)].map(match => match[1]), dockTabs.map(tab => tab.shortLabel));
});
