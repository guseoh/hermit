// 꾸미기 분석 PR 1(결함과 토큰 한 벌)이 되돌아가지 않게 지키는 시험.
// v4 토큰(renderer/styles/tokens.css) 대비, 동기화 면 매핑, 흐림 금지, 탭 줄 끌기 영역, 활성 탭 규칙 단일화, 터미널 바탕 알파.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('../agents.js');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const stylesDir = path.join(root, 'renderer', 'styles');
const allCss = [['styles.css', read('styles.css')],
  ...fs.readdirSync(stylesDir).filter(name => name.endsWith('.css')).map(name => ['renderer/styles/' + name, read('renderer/styles/' + name)])];
const tokens = read('renderer/styles/tokens.css');

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lum(rgb) {
  const lin = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = rgb.map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const l1 = lum(hexToRgb(a)), l2 = lum(hexToRgb(b));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function tokenBlock(selector) {
  const start = tokens.indexOf(selector + ' {');
  assert.ok(start >= 0, selector + ' 블록이 있어야 한다');
  const body = tokens.slice(start, tokens.indexOf('\n}', start));
  const map = {};
  for (const m of body.matchAll(/^\s+(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/gm)) map[m[1]] = m[2];
  return { body, map };
}

test('v4 면 토큰 위의 글자 대비: 본문 글자 4.5:1 이상, 상태 배지 글자 4.5:1 이상', () => {
  const { map: t } = tokenBlock(':root');
  for (const bg of ['--surface-canvas', '--surface-shell', '--surface-card', '--surface-float']) {
    for (const fg of ['--ink-primary', '--ink-secondary', '--ink-muted']) {
      const c = ratio(t[fg], t[bg]);
      assert.ok(c >= 4.5, `${fg}(${t[fg]}) on ${bg}(${t[bg]}) = ${c.toFixed(2)}`);
    }
  }
  for (const bg of ['--state-waiting', '--state-working', '--state-done']) {
    const c = ratio(t['--ink-on-state'], t[bg]);
    assert.ok(c >= 4.5, `--ink-on-state on ${bg} = ${c.toFixed(2)}`);
  }
});

test('동기화를 켜도 본문 면은 스킴 바탕(--canvas)을 따른다(사이드바 색과 같아지지 않는다)', () => {
  const { body } = tokenBlock(':root[data-sync-chrome=true]');
  assert.match(body, /--surface-canvas:\s*var\(--canvas/);
  const ricing = read('renderer/core/ricing.mjs');
  assert.match(ricing, /root\.dataset\.syncChrome = String\(synced\)/, '건너뛸 때(hermit-dark)는 동기화 표시를 달지 않는다');
});

test('앱 CSS에 backdrop-filter 흐림이 없다(솔리드 매트)', () => {
  const found = allCss.filter(([, text]) => /backdrop-filter\s*:\s*blur/.test(text)).map(([name]) => name);
  assert.deepEqual(found, []);
});

test('아래로 나눈 패널의 탭 줄은 창 끌기 영역이 아니다', () => {
  const shell = read('renderer/styles/shell.css');
  assert.match(shell, /\.workspace-split\[data-axis=vertical\] > :last-child \.pane-tabbar \{\s*-webkit-app-region: no-drag;/);
  assert.doesNotMatch(shell, /\.panel-split\.horizontal/, '없는 클래스(.panel-split)로 쓴 선택자는 적용되지 않는다');
});

test('활성 탭의 면·밑줄은 패널 안에서는 next-pane.css, 밖(떠 있는 노트)에서는 shell.css만 정하고, 탭 줄 전체 밑줄은 없다', () => {
  const others = allCss.filter(([name, text]) => !['renderer/styles/shell.css', 'renderer/styles/next-pane.css'].includes(name) &&
    // 탭 자체(또는 ::before·::after)의 바탕·밑줄 규칙만 본다. 끌어 놓기 삽입선(data-drop-side)은 따로다.
    /work-tab\[data-active=?"?true"?\](::before|::after)?\s*\{[^}]*(box-shadow|background)/.test(text))
    .map(([name]) => name);
  assert.deepEqual(others, []);
  const tabbarLine = allCss.filter(([, text]) => /pane-tabbar\s*\{\s*box-shadow:\s*inset 0 -2px/.test(text)).map(([name]) => name);
  assert.deepEqual(tabbarLine, []);
});

test('터미널 불투명도는 바탕색 알파로만 처리하고 글자에는 opacity를 걸지 않는다', async () => {
  const { terminalOptions, normalizeConfig } = await import(pathToFileURL(path.join(root, 'renderer', 'core', 'terminal-config.mjs')).href);
  const config = normalizeConfig({ scheme: 'gruvbox-dark' });
  const solid = terminalOptions(config, { appTheme: 'dark' });
  assert.equal(solid.allowTransparency, false);
  assert.equal(solid.theme.background, '#282828');
  const see = terminalOptions(config, { appTheme: 'dark', backgroundAlpha: 0.85 });
  assert.equal(see.allowTransparency, true);
  assert.match(see.theme.background, /^rgba\(40,\s*40,\s*40,\s*0\.85\)$/);
  assert.equal(see.theme.foreground, solid.theme.foreground, '글자색은 그대로');
  assert.doesNotMatch(read('renderer/styles/ricing.css'), /xterm-(viewport|screen)[^{]*\{[^}]*opacity/);
});
