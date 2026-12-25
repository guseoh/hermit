// 맨 위 줄 높이와 탭 줄을 지키는 시험.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

test('없앤 패널 머리·요약 띠 설정이 저장돼 있어도 나머지 꾸미기는 그대로 읽는다', async () => {
  const { normalizeRicing, defaults } = await load('renderer/core/ricing.mjs');
  assert.deepEqual(normalizeRicing({ contextBar: 'full', contextBarSet: true, recapBar: 'always', palette: 'ocean' }), { ...normalizeRicing(defaults), palette: 'ocean' });
});

test('분할 진입점: 맨 위 바의 분할 단추는 없고, 패널 머리의 분할은 남는다', () => {
  assert.doesNotMatch(read('index.html'), /window-split-(right|down)/);
  assert.doesNotMatch(read('panels.js'), /byId\('window-split-/);
  assert.match(read('renderer/views/pane-head.mjs'), /data: \{ act: 'split' \}, title: '분할'/);
});

test('맨 위 줄 높이는 UI 밀도를 따른다: 컴팩트 32 · 기본 36 · 여유 40px, 창 단추도 같은 높이', async () => {
  const shell = read('renderer/styles/next-shell.css');
  for (const [at, header] of [['', 36], ['[data-ui-density=compact]', 32], ['[data-ui-density=relaxed]', 40]]) {
    const start = shell.indexOf(':root' + at + ' {'), block = shell.slice(start, shell.indexOf('}', start));
    assert.ok(start >= 0, at);
    assert.match(block, new RegExp('--header-h: ' + header + 'px;[^}]*--tabbar-h: ' + header + 'px;'), at);
  }
  // 다른 파일이 높이를 다시 정하지 않는다(예전에는 styles.css·ricing.css 34/32px가 남아 있었다).
  for (const file of ['styles.css', 'renderer/styles/ricing.css', 'renderer/styles/tokens.css', 'renderer/styles/shell.css', 'renderer/styles/top-bar.css']) {
    assert.doesNotMatch(read(file), /--(header|tabbar)-h\s*:/, file);
    assert.doesNotMatch(read(file), /\.pane-tabbar \{[^}]*height:\s*\d+px/, file);
  }
  const { headerHeight, headerHeights } = await load('renderer/core/ricing.mjs');
  assert.deepEqual({ ...headerHeights }, { compact: 32, normal: 36, relaxed: 40 });
  assert.equal(headerHeight({ uiDensity: 'normal', uiZoom: 100 }), 36);
  assert.equal(headerHeight({ uiDensity: 'compact', uiZoom: 125 }), 40, '창 단추는 화면 배율을 곱한다');
  assert.equal(headerHeight({ uiDensity: 'relaxed', uiZoom: 125 }), 50);
  assert.doesNotMatch(read('renderer/core/ricing.mjs'), /height: 44,/);
  assert.match(read('main.cjs'), /titleBarOverlay: \{[^}]*height: 32 \}/);
  assert.match(read('main/ipc/window-chrome.cjs'), /payload\.height <= 64/);
});

test('패널 ⋯ 메뉴에 작업 폴더 검색과 요청 초안이 있다', () => {
  const menus = read('renderer/views/menus.mjs');
  assert.match(menus, /'작업 폴더 검색'/);
  assert.match(menus, /'요청 초안…', \(\) => window\.hermitAreaView\?\.openDraftMenu/);
});

test('탭 2개 이상일 때 이전 탭이 밀려 사라지지 않도록 유연 축소·최소 폭·스크롤 복원을 유지한다', () => {
  assert.match(read('renderer/styles/next-pane.css'), /\.workspace-panel \.pane-tabs \.work-tab \{[^}]*flex: 0 1 auto;[^}]*min-width: 112px;[^}]*max-width: 200px;/);
  assert.match(read('renderer/styles/shell.css'), /\.workspace-panel \.pane-tabs \.work-tab \.work-tab-select \{[^}]*flex: 1 1 auto;/);
  assert.match(read('renderer/styles/next-pane.css'), /\.pane-tabs:has\(\.work-tab:nth-child\(2\)\) \{\s*min-width: min\(55%, 280px\);/);
  const panels = read('panels.js');
  assert.match(panels, /if \(max <= 1 && strip\.scrollLeft > 0\) strip\.scrollLeft = 0;/);
});
