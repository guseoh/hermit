// 꾸미기 2차 분석이 되돌아가지 않게 지키는 시험.
// 면 세트 5종, styles.css 옛 면 값 걷어내기, 터미널 미리보기, 룩 프리셋, 분할 미니맵, 설정 창·사이드바 결함.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
function block(css, selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, selector + ' 블록이 있어야 한다');
  const map = {};
  for (const m of css.slice(start, css.indexOf('\n}', start)).matchAll(/^\s+(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/gm)) map[m[1]] = m[2];
  return map;
}

test('면 세트 5종: 어둡게·밝게 모두 글자 세 단이 면 네 단 위에서 4.5:1 이상', async () => {
  const tokens = read('renderer/styles/tokens.css');
  const { surfaces } = await load('renderer/core/ricing.mjs');
  assert.deepEqual(surfaces, ['scheme', 'charcoal', 'black', 'slate', 'warm']);
  const dark = block(tokens, ':root');
  const light = { ...dark, ...block(tokens, ':root[data-theme=light]:not([data-sync-chrome=true])') };
  const sets = { 'charcoal 어둡게': dark, 'charcoal 밝게': light };
  for (const id of ['black', 'slate', 'warm']) {
    sets[id + ' 어둡게'] = { ...dark, ...block(tokens, `:root:not([data-theme=light])[data-surface=${id}]:not([data-sync-chrome=true])`) };
    sets[id + ' 밝게'] = { ...light, ...block(tokens, `:root[data-theme=light][data-surface=${id}]:not([data-sync-chrome=true])`) };
  }
  for (const [label, t] of Object.entries(sets)) {
    for (const bg of ['--surface-canvas', '--surface-shell', '--surface-card', '--surface-float']) {
      for (const fg of ['--ink-primary', '--ink-secondary', '--ink-muted']) {
        const c = ratio(t[fg], t[bg]);
        assert.ok(c >= 4.5, `${label} ${fg}(${t[fg]}) on ${bg}(${t[bg]}) = ${c.toFixed(2)}`);
      }
    }
  }
});

test('면 세트 설정: 기본은 스킴 따르기, 예전 syncChrome(false)은 차콜로, update의 옛 이름도 옮긴다', async () => {
  const { normalizeRicing, defaults } = await load('renderer/core/ricing.mjs');
  assert.equal(defaults.surface, 'scheme');
  assert.equal('syncChrome' in defaults, false);
  assert.equal(normalizeRicing({}).surface, 'scheme');
  assert.equal(normalizeRicing({ syncChrome: true }).surface, 'scheme');
  assert.equal(normalizeRicing({ syncChrome: false }).surface, 'charcoal');
  assert.equal(normalizeRicing({ syncChrome: false, surface: 'slate' }).surface, 'slate', '면 세트가 있으면 그것이 먼저');
  assert.equal(normalizeRicing({ surface: 'neon' }).surface, 'scheme');
  const ricing = read('renderer/core/ricing.mjs');
  assert.match(ricing, /const synced = shouldSyncChrome\(config\.surface, appTheme, scheme\);/);
  assert.match(ricing, /root\.dataset\.surface = config\.surface;/);
  assert.match(ricing, /Object\.hasOwn\(patch, 'syncChrome'\) && !Object\.hasOwn\(patch, 'surface'\)/);
  // 창 단추 줄 색은 면 세트를 따른다(박아 둔 차콜 값 대신).
  assert.match(ricing, /titleBarColor: pick\('--surface-shell'/);
  assert.match(read('renderer/views/settings-hub.mjs'), /segmented\('면 세트'/);
  assert.doesNotMatch(read('renderer/views/settings-hub.mjs'), /row\('스킴 ↔ 앱 크롬 동기화'/);
});

test('styles.css에 옛 면·글자·선 값이 없다: tokens.css가 어둡게·밝게 모두 옛 이름을 잇는다', () => {
  const css = read('styles.css');
  const names = ['background', 'foreground', 'card', 'sidebar', 'canvas', 'editor-surface', 'popover', 'secondary', 'muted',
    'muted-foreground', 'faint-foreground', 'accent', 'border', 'border-strong'];
  for (const name of names) assert.doesNotMatch(css, new RegExp(`^\\s+--${name}\\s*:`, 'm'), '--' + name);
  const tokens = read('renderer/styles/tokens.css');
  const lightMap = tokens.slice(tokens.indexOf(':root[data-theme=light]:not([data-sync-chrome=true]) {\n  --background'));
  for (const name of names) assert.match(lightMap.slice(0, lightMap.indexOf('\n}')), new RegExp(`--${name}: var\\(--`), '밝게 ' + name);
  assert.doesNotMatch(tokens, /--shell-(header|context|footer)-h/, '쓰지 않는 옛 높이 토큰');
});

test('터미널 미리보기: 소라는 색 세트 강조색 truecolor, 값이 없으면 청록·자홍, 줄 수는 프롬프트 모양을 따른다', async () => {
  const { promptText, previewText, previewRows, truecolor } = await load('renderer/core/terminal-preview.mjs');
  assert.equal(truecolor('#b69cff'), '38;2;182;156;255');
  assert.equal(truecolor('nope'), null);
  const sora = promptText({ promptTheme: 'sora', accent: ['#b69cff', '#f0a6ca'] });
  assert.match(sora, /\x1b\[38;2;182;156;255m~\\work\\hermit/);
  assert.match(sora, /\x1b\[38;2;240;166;202m\ue0a0 main/);
  assert.match(promptText({ promptTheme: 'sora' }), /\x1b\[36m~/, '강조색이 없으면 청록');
  assert.match(promptText({ promptTheme: 'sora', succeeded: false }), /\x1b\[31m❯ /, '실패하면 화살표만 빨강');
  assert.match(promptText({ promptTheme: 'profile' }), /^PS C:\\Users\\me\\work\\hermit> $/);
  for (const theme of ['sora', 'hermit', 'powerline', 'compact', 'profile']) {
    assert.equal(previewText({ promptTheme: theme }).split('\r\n').length, previewRows(theme), theme);
  }
  const hub = read('renderer/views/settings-hub.mjs');
  assert.match(hub, /new Terminal\(\{ \.\.\.options, cols: 64, rows, disableStdin: true/);
  assert.match(hub, /for \(const name of \['hermit-ricing-change', 'hermit-terminal-config-change', 'hermit-theme-change'\]\)/);
});

test('룩 프리셋: 여섯 가지, 값이 모두 유효하고, 프리셋에 없는 설정은 그대로 두며, 지금 룩을 알아본다', async () => {
  const { lookPresets, applyLookPreset, matchLookPreset } = await load('renderer/core/look-presets.mjs');
  const { palettes, surfaces, promptThemes, bannerPresets, statusbarStyles, borderStyles, canvasTextures } = await load('renderer/core/ricing.mjs');
  const { schemes } = await load('renderer/core/terminal-schemes.mjs');
  assert.equal(lookPresets.length, 9);
  assert.equal(new Set(lookPresets.map(p => p.id)).size, 9);
  for (const preset of lookPresets) {
    assert.ok(palettes.includes(preset.ricing.palette), preset.id);
    assert.ok(surfaces.includes(preset.ricing.surface), preset.id);
    assert.ok(promptThemes.includes(preset.ricing.promptTheme), preset.id);
    assert.ok(bannerPresets.includes(preset.ricing.bannerPreset), preset.id);
    assert.ok(statusbarStyles.includes(preset.ricing.statusbarStyle), preset.id);
    if (preset.ricing.borderStyle) assert.ok(borderStyles.includes(preset.ricing.borderStyle), preset.id);
    if (preset.ricing.canvasTexture) assert.ok(canvasTextures.includes(preset.ricing.canvasTexture), preset.id);
    assert.ok(preset.terminal.scheme === 'auto' || schemes[preset.terminal.scheme], preset.id + ' 스킴');
    const next = applyLookPreset(preset.id, { ricing: { uiDensity: 'compact', uiZoom: 110 }, terminal: { fontSize: 16 } });
    assert.equal(next.ricing.uiDensity, 'compact', '밀도는 그대로');
    assert.equal(next.ricing.uiZoom, 110);
    assert.equal(next.terminal.fontSize, 16, '글꼴 크기는 그대로');
    for (const [k, v] of Object.entries(preset.ricing)) assert.equal(next.ricing[k], v, preset.id + ' ' + k);
    assert.equal(next.terminal.scheme, preset.terminal.scheme);
    assert.equal(matchLookPreset(next), preset.id);
  }
  assert.throws(() => applyLookPreset('nope'), /모르는 룩 프리셋/);
  // 색 세트만 바꾸면 스킴을 건드리지 않는다(짝은 프리셋에서만).
  assert.doesNotMatch(read('renderer/core/ricing.mjs'), /hermitTerminalConfig\.update\(/);
});

test('분할 미니맵: 패널 2개 이상에서만, 칸 비율·강조·상태를 계산하고 너무 작으면 띄우지 않는다', async () => {
  const { minimapCells, minimapState } = await load('renderer/core/split-minimap.mjs');
  assert.equal(minimapCells([{ left: 0, top: 0, width: 800, height: 600 }]), null, '패널 하나면 없음');
  const rects = [{ left: 250, top: 0, width: 400, height: 600 }, { left: 650, top: 0, width: 400, height: 300 }, { left: 650, top: 300, width: 400, height: 300 }];
  const layout = minimapCells(rects, { width: 160, height: 120, gap: 2, targetIndex: 2, focusIndex: 0, states: ['working', 'done', 'nope'] });
  assert.equal(layout.cells.length, 3);
  const [a, b, c] = layout.cells;
  assert.ok(Math.abs(a.width - b.width) <= 1, '좌우 반씩');
  assert.ok(c.y > b.y, '오른쪽 아래 칸은 위 칸보다 아래');
  assert.deepEqual([a.focused, c.target, a.state, b.state, c.state], [true, true, 'working', 'done', 'none']);
  assert.equal(minimapCells(Array.from({ length: 40 }, (_, i) => ({ left: i * 10, top: 0, width: 10, height: 600 }))), null, '칸이 너무 좁으면 없음');
  assert.equal(minimapState('approval'), 'waiting');
  assert.equal(minimapState('confirm'), 'waiting');
  assert.equal(minimapState('auth'), 'waiting');
  assert.equal(minimapState('running'), 'working');
  assert.equal(minimapState('exited'), 'idle');
  assert.match(read('renderer/entries/shell.mjs'), /import '\.\.\/views\/split-minimap\.mjs';/);
  const css = read('renderer/styles/ricing.css');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\n  :root\[data-motion=on\] \.split-minimap-cell\[data-state=working\]::after/, '움직임은 설정·OS를 따른다');
});

test('설정 창: 실행 서비스는 작업공간 탭에, 아래 단추는 왼쪽에 모이고, 섞인 영어·디밍이 없다', () => {
  const hub = read('renderer/views/settings-hub.mjs');
  assert.match(hub, /const serviceFieldset = form\.elements\['execution-service'\]\?\.closest\('fieldset'\);/);
  assert.match(hub, /const recordFieldset = form\.elements\['keep-requests'\]\?\.closest\('fieldset'\);/);
  assert.match(hub, /add\('workspace', buildWorkspacePane\(recordFieldset, serviceFieldset\)\);/);
  assert.match(hub, /pane\.append\(\.\.\.fieldsets\.filter\(Boolean\)\.map\(/);
  assert.doesNotMatch(hub, /Pane Gaps|디밍|\['', ?'Custom'\]/);
  const css = read('renderer/styles/ricing.css');
  assert.match(css, /\.settings-backup-btn \{\n  font-size: var\(--text-xs\);\n\}/, '첫 단추는 margin-right: auto가 없다');
  assert.match(css, /\.settings-backup-btn \+ \.settings-backup-btn \{\n  margin-right: auto;/);
});

test('좁은 패널: 상태 칩은 줄고 ⋯ 메뉴는 늘 보인다', () => {
  const css = read('renderer/styles/workspace.css');
  assert.match(css, /\.pane-tabbar > \.pane-tab-actions \{\n  flex: 0 1 auto;\n  min-width: 0;\n  overflow: hidden;\n\}/);
  assert.match(css, /\.pane-tabbar > \.pane-bar-actions \{ flex: none; \}/);
});

test('사이드바: git 아닌 폴더에 뜻 없는 \'—\' 줄이 없고, 숨긴 트리 단추·중복 폴더 추가 단추가 없다', () => {
  const head = read('renderer/views/sidebar-project-head.mjs');
  assert.doesNotMatch(head, /textContent = '—'/);
  assert.match(head, /if \(row2\.childElementCount \|\| row2\.textContent\.trim\(\) \|\| row2\.dataset\.pending\) btn\.append\(row2\);/);
  const html = read('index.html');
  assert.doesNotMatch(html, /toggle-space-view|id="add-workspace"/);
  assert.match(html, /id="nav-add-space"/);
  const ws = require('./workspace-source.cjs').source();
  assert.match(ws, /^async function addProjectFolder\(\) \{/m);
  assert.match(ws, /^function toggleSidebarView\(\) \{/m);
  assert.doesNotMatch(ws + read('palette.js') + read('renderer/views/welcome-tui.mjs'), /byId\('add-workspace'\)|click\('add-workspace'\)/);
  assert.match(read('palette.js'), /사이드바: 트리 보기 ↔ 우선순위 보기/, '우선순위 보기는 명령 팔레트로 닿는다');
});

test('터미널 둘레: 여백 칸(.pane-screen)도 xterm 바탕색이라 테가 보이지 않는다', () => {
  const config = read('renderer/core/terminal-config.mjs');
  assert.match(config, /pane\.section\.style\.background = next\.theme\.background;\n[^\n]*\n    pane\.host\.style\.background = next\.theme\.background;/);
});

test('변경 보기: 350px 어림값을 넘어도 커밋 상자가 밀리면 좁은 모드로 바꾼다', () => {
  const ws = require('./workspace-source.cjs').source();
  assert.match(ws, /if \(view\.clientHeight - reserved < 350\) \{ setCompact\(true\); return; \}/);
  assert.match(ws, /setCompact\(commitBox\.getBoundingClientRect\(\)\.bottom > view\.getBoundingClientRect\(\)\.bottom \+ 0\.5\);/);
});

test('B8: 스킴 따르기는 스킴 밝기가 앱 테마와 같을 때만 면을 스킴에서 뽑는다', async () => {
  const { shouldSyncChrome } = await import('../renderer/core/ricing.mjs');
  const { resolveScheme } = await import('../renderer/core/terminal-schemes.mjs');
  assert.equal(shouldSyncChrome('scheme', 'light', resolveScheme('hermit-dark', 'light')), false, '밝게 + 어두운 스킴: 앱 본체는 밝은 면');
  assert.equal(shouldSyncChrome('scheme', 'dark', resolveScheme('hermit-dark', 'dark')), false, 'hermit-dark는 v4 면 토큰 그대로');
  assert.equal(shouldSyncChrome('scheme', 'light', resolveScheme('auto', 'light')), true, '앱 테마 따르기면 밝은 스킴 면');
  assert.equal(shouldSyncChrome('scheme', 'dark', resolveScheme('tokyo-night', 'dark')), true);
  assert.equal(shouldSyncChrome('scheme', 'light', resolveScheme('tokyo-night', 'light')), false);
  assert.equal(shouldSyncChrome('charcoal', 'dark', resolveScheme('tokyo-night', 'dark')), false);
});
