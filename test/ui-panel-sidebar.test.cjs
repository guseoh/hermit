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

test('경로 줄: 두 번째 줄 높이는 세 열이 같은 32px, 접기 설정은 full/collapsed', async () => {
  assert.match(read('renderer/styles/shell.css'), /--subbar-h: 32px;/);
  assert.match(read('renderer/styles/shell.css'), /\.workspace-context \{ flex:0 0 var\(--subbar-h\);/);
  const { normalizeRicing, defaults, contextBars, motions } = await load('renderer/core/ricing.mjs');
  assert.deepEqual(contextBars, ['full', 'collapsed']);
  assert.deepEqual(motions, ['on', 'off']);
  assert.equal(defaults.contextBar, 'collapsed', 'C3부터 한 줄이 기본(test/ui-panel-header.test.cjs)');
  assert.equal(defaults.motion, 'on');
  assert.equal(normalizeRicing({ contextBar: 'collapsed', motion: 'off' }).contextBar, 'collapsed');
  assert.equal(normalizeRicing({ contextBar: 'tiny', motion: 'wild' }).motion, 'on');
  const ctx = read('renderer/views/workspace-context.mjs');
  assert.match(ctx, /bar\.insertBefore\(v\.tools, area\.actions\)/, '접으면 도구를 탭 줄로 옮긴다');
  assert.match(ctx, /v\.location\.hidden = /, '탭 제목에 보이는 폴더 이름은 경로 줄에서 뺀다');
});

test('나뉜 화면의 포커스 패널: 위 2px 강조선과 옅은 둘레 선', () => {
  const css = read('renderer/styles/ricing.css');
  assert.match(css, /\.workspace-split \.workspace-panel\[data-focused="true"\]::before \{[^}]*height: 2px;[^}]*background: var\(--accent-line\)/);
  assert.match(css, /\.workspace-split \.workspace-panel\[data-focused="true"\] \{\s*border-color: color-mix\(in srgb, var\(--accent-line\)/);
});

test('사이드바: 현재 줄 한 겹, 글자 크기는 토큰 단계, 아이콘 색은 프로필 → Space 순', async () => {
  const css = read('renderer/styles/sidebar.css');
  // 앞쪽 '기본 모양'의 같은 규칙은 뒤 규칙이 덮으므로 마지막 것을 본다.
  const current = [...css.matchAll(/\.terminal-row-2l\[data-current=true\] \{([^}]*)\}/g)].at(-1)[1];
  assert.doesNotMatch(current, /box-shadow|border-color/, '현재 줄에 테두리·그림자를 다시 겹치지 않는다');
  // 줄 글자 크기는 토큰 단계(C6 뒤로는 --text-*)만 쓴다.
  const sizes = [...css.matchAll(/#terminal-rows \.terminal-row-2l[^{]*\{[^}]*font-size: ([^;]+);/g)].map(m => m[1]);
  assert.ok(sizes.length >= 3, JSON.stringify(sizes));
  for (const value of sizes) assert.match(value, /^var\(--text-(sm|xs|2xs)\)$/, '줄 글자 크기 ' + value);
  const { rowTint } = await load('renderer/views/sidebar-row.mjs');
  const profiles = [{ id: 'p', accent: '#f43f5e' }];
  const spaces = { 'c:\\work': '#4ade80' };
  const spaceColorFor = key => spaces[key] ?? '';
  assert.equal(rowTint({ tab: { profileId: 'p' }, cwd: 'C:\\work\\app' }, { profiles, spaceColorFor }), '#f43f5e');
  assert.equal(rowTint({ cwd: 'C:/work/app/src' }, { profiles, spaceColorFor }), '#4ade80', '위 폴더 Space 색을 쓴다');
  assert.equal(rowTint({ cwd: 'D:\\other' }, { profiles, spaceColorFor }), '');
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
