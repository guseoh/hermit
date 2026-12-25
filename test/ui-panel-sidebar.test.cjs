// 꾸미기 분석 PR 3(패널 머리·포커스 패널·사이드바·상태 움직임)를 지키는 시험.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
// 릴리스 CI(Windows)는 CRLF로 체크아웃한다.
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);

test('움직임 설정: 기본은 켬, 모르는 값은 기본으로', async () => {
  const { normalizeRicing, defaults, motions } = await load('renderer/core/ricing.mjs');
  assert.deepEqual(motions, ['on', 'off']);
  assert.equal(defaults.motion, 'on');
  assert.equal(normalizeRicing({ motion: 'off' }).motion, 'off');
  assert.equal(normalizeRicing({ motion: 'wild' }).motion, 'on');
});

test('나뉜 화면의 포커스 패널: 위 2px 강조선과 옅은 둘레 선', () => {
  const css = read('renderer/styles/ricing.css');
  assert.match(css, /\.workspace-split \.workspace-panel\[data-focused="true"\]::before \{[^}]*height: 2px;[^}]*background: var\(--accent-line\)/);
  assert.match(css, /\.workspace-split \.workspace-panel\[data-focused="true"\] \{\s*border-color: color-mix\(in srgb, var\(--accent-line\)/);
});

test('상태 움직임: 설정이 켜져 있고 OS가 움직임 줄이기가 아닐 때만', () => {
  const css = read('renderer/styles/ricing.css');
  const start = css.indexOf('@media (prefers-reduced-motion: no-preference) {\n  :root[data-motion=on]');
  assert.ok(start >= 0, '움직임 규칙은 no-preference 미디어 안에 있어야 한다');
  for (const name of ['hermit-text-sweep', 'hermit-bar-pulse', 'hermit-dot-pulse', 'hermit-pop-in']) {
    const uses = [...css.matchAll(new RegExp('animation: ' + name, 'g'))].map(m => m.index);
    assert.ok(uses.length > 0, name + '을 쓴다');
    for (const at of uses) assert.ok(at > start, name + '은 미디어 블록 안에서만 쓴다');
  }
  for (const m of css.slice(start).matchAll(/\n  ([^@\n{][^{]*)\{/g)) {
    assert.match(m[1], /:root\[data-motion=on\]/, '움직임 규칙은 data-motion=on을 조건으로 한다: ' + m[1]);
  }
});
