// 꾸미기 분석 C3(패널 머리 한 줄)을 지키는 시험.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

test('패널 머리: 기본은 한 줄, 두 줄은 직접 고른 경우(contextBarSet)에만 남는다', async () => {
  const { normalizeRicing, defaults } = await load('renderer/core/ricing.mjs');
  assert.equal(defaults.contextBar, 'collapsed');
  assert.equal(defaults.contextBarSet, false);
  // PR 3 기본값(full)이 저장돼 있던 사용자는 한 줄로 옮긴다.
  assert.equal(normalizeRicing({ contextBar: 'full' }).contextBar, 'collapsed');
  assert.deepEqual([normalizeRicing({ contextBar: 'full', contextBarSet: true }).contextBar, normalizeRicing({ contextBar: 'full', contextBarSet: true }).contextBarSet], ['full', true]);
  assert.equal(normalizeRicing({ contextBar: 'tiny', contextBarSet: true }).contextBar, 'collapsed');
  // update로 패널 머리를 바꾸면 고른 것으로 친다.
  assert.match(read('renderer/core/ricing.mjs'), /Object\.hasOwn\(patch, 'contextBar'\) && !Object\.hasOwn\(patch, 'contextBarSet'\)\) patch = \{ \.\.\.patch, contextBarSet: true \}/);
});

test('한 줄 머리는 탭 줄에 브랜치 칩과 도구를 둔다', () => {
  const ctx = read('renderer/views/workspace-context.mjs');
  assert.match(ctx, /bar\.insertBefore\(v\.branch, area\.actions\)/);
  assert.match(ctx, /bar\.insertBefore\(v\.tools, area\.actions\)/);
  assert.match(ctx, /v\.row\.insertBefore\(v\.branch, v\.location\.nextSibling\)/, '두 줄이면 브랜치를 경로 줄로 돌려놓는다');
  const css = read('renderer/styles/workspace.css');
  assert.match(css, /\.pane-tabbar > \.context-branch \{/);
  assert.match(css, /@container tabbar \(max-width: 720px\) \{\n  \.pane-tabbar > \.context-branch \{ display: none; \}/);
});

test('분할 진입점: 맨 위 바의 분할 단추는 없고, 패널 도구의 분할과 단축키는 남는다', () => {
  assert.doesNotMatch(read('index.html'), /window-split-(right|down)/);
  assert.doesNotMatch(read('panels.js'), /byId\('window-split-/);
  assert.match(read('renderer/views/workspace-context.mjs'), /control\('split','분할'/);
});

test('맨 위 줄 높이는 UI 밀도를 따른다: 컴팩트 32 · 기본 36 · 여유 44px, 창 단추도 같은 높이', async () => {
  const shell = read('renderer/styles/shell.css');
  assert.match(shell, /:root \{\n  --header-h: 36px;\n  --tabbar-h: 36px;/);
  assert.match(shell, /:root\[data-ui-density="compact"\] \{\n  --header-h: 32px;\n  --tabbar-h: 32px;\n  --header-btn: 26px;/);
  assert.match(shell, /:root\[data-ui-density="relaxed"\] \{\n  --header-h: 44px;\n  --tabbar-h: 44px;/);
  // 다른 파일이 높이를 다시 정하지 않는다(예전에는 styles.css·ricing.css 34/32px, workspace-v4.css 44px가 남아 있었다).
  for (const file of ['styles.css', 'renderer/styles/ricing.css', 'renderer/styles/workspace-v4.css', 'renderer/styles/tokens.css']) {
    assert.doesNotMatch(read(file), /--(header|tabbar)-h\s*:/, file);
    assert.doesNotMatch(read(file), /\.pane-tabbar \{[^}]*height:\s*\d+px/, file);
  }
  const { headerHeight, headerHeights } = await load('renderer/core/ricing.mjs');
  assert.deepEqual({ ...headerHeights }, { compact: 32, normal: 36, relaxed: 44 });
  assert.equal(headerHeight({ uiDensity: 'normal', uiZoom: 100 }), 36);
  assert.equal(headerHeight({ uiDensity: 'compact', uiZoom: 125 }), 40, '창 단추는 화면 배율을 곱한다');
  assert.equal(headerHeight({ uiDensity: 'relaxed', uiZoom: 125 }), 55);
  assert.doesNotMatch(read('renderer/core/ricing.mjs'), /height: 44,/);
  assert.match(read('main.cjs'), /titleBarOverlay: \{[^}]*height: 36 \}/);
  assert.match(read('main/ipc/window-chrome.cjs'), /payload\.height <= 64/);
});
