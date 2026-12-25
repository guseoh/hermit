// 꾸미기 분석 PR 2(강조색·색 세트·상태줄 스킨·꾸미기 화면)를 지키는 시험.
// 모든 색 세트 × 다크/라이트에서 강조선이 면 위 4.5:1, 채운 단추 글자가 4.5:1 이상인지, '스킴 따르기'가 모든 스킴에서 4.5:1을 맞추는지 본다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
// 릴리스 CI(Windows)는 CRLF로 체크아웃한다. 여러 줄 선택자를 찾으므로 줄 끝을 LF로 맞춘다.
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const tokens = read('renderer/styles/tokens.css');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);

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
// 선택자 목록 첫 줄로 시작하는 규칙의 --이름: #hex 값을 읽는다.
function rule(firstSelector) {
  const start = tokens.indexOf(firstSelector);
  assert.ok(start >= 0, firstSelector + ' 규칙이 있어야 한다');
  const body = tokens.slice(tokens.indexOf('{', start) + 1, tokens.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)].map(m => [m[1], m[2]]));
}
const darkSurfaces = ['#0e0e10', '#141416', '#1b1b1e', '#222226'];
const lightSurfaces = ['#ffffff', '#f5f5f7', '#ececef'];

test('색 세트 6종(스킴 따르기 제외) × 다크/라이트: 강조선 4.5:1, 채운 단추 글자 4.5:1', async () => {
  const { palettes } = await load('renderer/core/ricing.mjs');
  assert.deepEqual(palettes, ['nacre', 'graphite', 'ocean', 'forest', 'sunset', 'rose', 'scheme']);
  const darkBase = rule(':root,\n[data-palette=nacre]');
  const lightBase = rule(':root[data-theme=light],\n:root[data-theme=light] [data-palette=nacre]');
  for (const id of palettes.filter(p => p !== 'scheme')) {
    const dark = id === 'nacre' ? darkBase : { ...darkBase, ...rule(`:root[data-palette=${id}],`) };
    const light = id === 'nacre' ? lightBase : { ...lightBase, ...rule(`:root[data-theme=light][data-palette=${id}],`) };
    for (const [theme, set, surfaces] of [['dark', dark, darkSurfaces], ['light', light, lightSurfaces]]) {
      for (const bg of surfaces) {
        assert.ok(ratio(set['--accent-1'], bg) >= 4.5, `${id}/${theme}: 강조선 ${set['--accent-1']} on ${bg} = ${ratio(set['--accent-1'], bg).toFixed(2)}`);
      }
      assert.ok(ratio(set['--accent-ink'], set['--accent-1']) >= 4.5, `${id}/${theme}: 단추 글자 ${set['--accent-ink']} on ${set['--accent-1']}`);
    }
  }
});

test('강조색과 상태색은 다른 축: 강조선 토큰이 작업 중 파랑을 쓰지 않는다', () => {
  assert.match(tokens, /--pane-border-active:\s*var\(--accent-line\)/);
  assert.match(tokens, /--accent-line:\s*var\(--accent-1\)/);
  assert.doesNotMatch(read('styles.css'), /--pane-border-active:\s*#/, 'styles.css의 옛 파랑 강조선 정의가 남으면 안 된다');
  // 작업 중 표시(진행 막대, 채팅 작업 아이콘)는 상태 파랑을 쓴다.
  assert.match(read('renderer/styles/composer-dock.css'), /\.pane-osc-progress-fill \{[^}]*background: var\(--state-working\)/);
  assert.match(read('renderer/styles/chat-tab.css'), /data-state="working"\] \.chat-work-state-ico \{ color: var\(--state-working\)/);
  // 선택·포커스는 강조색을 쓴다.
  assert.match(read('renderer/styles/primitives.css'), /:focus-visible \{\s*outline: 2px solid var\(--accent-line\)/);
  assert.match(read('renderer/styles/next-pane.css'), /\.workspace-split \.workspace-panel\[data-focused=true\] > \.pane-head \{ border-bottom-color: var\(--accent-line\); \}/);
  // v2 결정: 강조색은 포커스 표시에만. 채팅 전송 단추는 확정 색(--primary)을 쓴다.
  assert.match(read('renderer/styles/workspace.css'), /\.composer-send-btn \{[^}]*background: var\(--primary\)/);
});

test("'스킴 따르기'는 모든 터미널 스킴에서 바탕 위 4.5:1과 단추 글자 4.5:1을 맞춘다", async () => {
  const { deriveSchemeAccent, contrastRatio } = await load('renderer/core/ricing.mjs');
  const { schemes } = await load('renderer/core/terminal-schemes.mjs');
  for (const [id, scheme] of Object.entries(schemes)) {
    const accent = deriveSchemeAccent(scheme.colors, scheme.dark);
    assert.ok(contrastRatio(accent['--accent-1'], scheme.colors.background) >= 4.5, `${id}: ${accent['--accent-1']} on ${scheme.colors.background}`);
    assert.ok(contrastRatio(accent['--accent-ink'], accent['--accent-1']) >= 4.5, `${id}: 단추 글자`);
  }
  // 커서가 무채색이면 파랑 계열을 고른다(tokyo-night 같은 스킴).
  assert.equal(deriveSchemeAccent({ background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff' })['--accent-1'], '#7aa2f7');
});

test('색 세트 설정: 기본은 진주, 모르는 값은 기본으로', async () => {
  const { normalizeRicing, defaults } = await load('renderer/core/ricing.mjs');
  assert.equal(defaults.palette, 'nacre');
  assert.equal(normalizeRicing({}).palette, 'nacre');
  assert.equal(normalizeRicing({ palette: 'ocean' }).palette, 'ocean');
  assert.equal(normalizeRicing({ palette: 'scheme' }).palette, 'scheme');
  assert.equal(normalizeRicing({ palette: 'neon' }).palette, 'nacre');
  // 동기화가 강조선을 덮지 않는다(스킴 색에서 뽑던 옛 활성 테두리는 색 세트로 옮겼다).
  const { deriveChromeTokens } = await load('renderer/core/ricing.mjs');
  assert.equal(Object.hasOwn(deriveChromeTokens({ background: '#1a1b26', foreground: '#c0caf5' }, true), '--pane-border-active'), false);
});

test('상태줄 스킨은 배지 하나가 아니라 상태줄 항목 전체를 바꾼다', () => {
  const css = read('renderer/styles/ricing.css');
  for (const style of ['pipe', 'powerline', 'bracket', 'capsule']) {
    const rules = [...css.matchAll(new RegExp(`:root\\[data-statusbar-style="${style}"\\] ([^{]+)\\{`, 'g'))].map(m => m[1]);
    assert.ok(rules.some(sel => /\.usage-agent/.test(sel) && /\.git-chip-btn/.test(sel)), `${style}: 사용량·git 칩까지 바꾸는 규칙이 있어야 한다`);
  }
});

test('꾸미기 화면: 색 세트 카드가 라디오 묶음으로 맨 위에 있다', () => {
  const hub = read('renderer/views/settings-hub.mjs');
  assert.match(hub, /'ricing-palettes'/);
  // index.html에서 settings-hub.mjs가 ricing.mjs보다 먼저 와서, 엔진을 직접 불러오지 않으면 꾸미기 카드가 통째로 빠진다.
  assert.match(hub, /^import '\.\.\/core\/ricing\.mjs';$/m);
  assert.match(hub, /setAttribute\('role', 'radiogroup'\)/);
  assert.match(hub, /setR\(\{ palette: id \}\)/);
  const palettes = hub.indexOf('pane.append(lookCard, paletteCard)'), details = hub.indexOf("pane.append(onPage('layout', ricingCard))");
  assert.ok(palettes > 0 && palettes < details, '색 세트 카드가 세부 항목보다 먼저 와야 한다');
});
