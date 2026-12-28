// styles.css 디자인 토큰 점검: 정의되지 않은 변수, 다크 전용 하드코딩 색, 라이트 테마 토큰 누락.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
// JS가 실행 중에 요소에 직접 넣는 변수(분할 비율, 드롭 위치, 사이드바 너비 등).
const runtime = new Set(['--tab-accent', '--workspaces-custom', '--results-custom', '--panel-ratio',
  '--split-first', '--split-second', '--drop-top', '--drop-left', '--drop-width', '--drop-height', '--depth']);

function block(selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, selector + ' 블록이 있어야 한다');
  return css.slice(start, css.indexOf('\n}', start));
}

// 토큰은 renderer/styles(tokens.css·shell.css 등)로 옮겨 가는 중이라, 정의는 모든 스타일 파일에서 찾는다.
const stylesDir = path.join(__dirname, '..', 'renderer', 'styles');
const allCss = [css, ...fs.readdirSync(stylesDir).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(stylesDir, f), 'utf8'))].join('\n');

// xterm은 글자를 잴 때마다 textContent를 쓴 뒤 offsetWidth를 읽는다.
// 이 세 곳에서 범용 자식 선택자를 쓰면 터미널 밖의 스타일까지 매번 다시 계산했다.
test('TUI·미디어·커밋 도구의 :has 규칙은 대상 클래스를 좁힌다', () => {
  const broad = allCss.split('\n').filter(line =>
    /(?:\.hermit-tui|\.file-view-tools|\.commit-split).*:has\(.*>\s*(?:button\b|:not\()/.test(line));
  assert.deepEqual(broad, []);
});

test('쓰는 CSS 변수는 모두 정의되어 있다', () => {
  const defined = new Set([...allCss.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
  const missing = [...new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(m => m[1]))]
    .filter(name => !defined.has(name) && !runtime.has(name));
  assert.deepEqual(missing, []);
});

test('라이트 테마 블록은 하나이고 다크 토큰 중 색 토큰을 모두 다시 정한다', () => {
  assert.equal(css.split(':root[data-theme="light"] {').length - 1, 1);
  const dark = block(':root');
  const light = block(':root[data-theme="light"]');
  const names = text => new Set([...text.matchAll(/^\s+(--[\w-]+)\s*:\s*([^;]+);/gm)]
    .filter(m => /#|rgb\(/.test(m[2])).map(m => m[1]));
  const lightNames = new Set([...light.matchAll(/^\s+(--[\w-]+)\s*:/gm)].map(m => m[1]));
  const skip = new Set(['--claude']); // 브랜드 색은 테마와 무관하다
  const missing = [...names(dark)].filter(name => !lightNames.has(name) && !skip.has(name));
  assert.deepEqual(missing, []);
});

test('토큰 블록 밖에 다크 전용 흰색 반투명 색을 직접 쓰지 않는다', () => {
  const outside = css.replace(block(':root'), '').replace(block(':root[data-theme="light"]'), '');
  assert.deepEqual(outside.match(/rgb\(255 255 255 \/[^)]*\)/g) ?? [], []);
});

test('스타일 파일의 클래스·ID 선택자는 모두 앱 코드 어딘가에서 쓰인다(죽은 CSS가 다시 쌓이지 않게)', () => {
  const root = path.join(__dirname, '..');
  // .claude에는 옛 작업 폴더(worktree)가 있을 수 있다. 거기 남은 이름을 쓰는 것으로 세지 않는다.
  const skip = new Set(['node_modules', '.git', '.claude', 'dist', 'test', 'docs', 'tauri-bench', 'output', 'vendor', 'profile', 'assets']);
  const sources = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs|cjs|html)$/.test(entry.name)) sources.push(fs.readFileSync(full, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    }
  })(root);
  const code = sources.join('\n');
  // 코드가 이름을 이어 붙여 만드는 클래스와, 편집기·터미널·PDF 라이브러리가 만드는 클래스.
  const generated = /^(collapsed-|tok-|cg-lane-|status-svg-|xterm|ProseMirror|tiptap|endOfContent$|textLayer$|invisible$|slider$|is-editor-empty$)/;
  const names = new Set();
  for (const block of allCss.replace(/\/\*[\s\S]*?\*\//g, '').split('}')) {
    for (const head of block.split('{').slice(0, -1)) for (const match of head.matchAll(/[.#](-?[_a-zA-Z][\w-]*)/g)) names.add(match[1]);
  }
  const unused = [...names].filter(name => !generated.test(name) && !code.includes(name));
  assert.deepEqual(unused, []);
});

test('5A: 자기참조 CSS 토큰(--x: var(--x))이 없고, 다크·라이트 핵심 글자 대비가 4.5:1 이상이다', () => {
  const selfRefs = [...css.matchAll(/(--[\w-]+)\s*:\s*var\(\1\)/g)].map(m => m[1]);
  assert.deepEqual(selfRefs, [], '자기참조 CSS 토큰 금지');

  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function lum([r, g, b]) {
    const lin = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }
  function ratio(a, b) {
    const l1 = lum(hexToRgb(a)), l2 = lum(hexToRgb(b));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  // 면·글자 색의 원본은 renderer/styles/tokens.css다(꾸미기 2차 분석에서 styles.css 옛 값을 걷어냈다).
  // 어둡게(:root)와 밝게 블록의 v4 토큰으로 본다. 면 세트 4종은 test/ui-ricing-round2.test.cjs가 본다.
  const tokensCss = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles', 'tokens.css'), 'utf8');
  const tokenMap = selector => {
    const start = tokensCss.indexOf(selector + ' {');
    assert.ok(start >= 0, selector);
    const map = {};
    for (const m of tokensCss.slice(start, tokensCss.indexOf('\n}', start)).matchAll(/^\s+(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/gm)) map[m[1]] = m[2];
    return map;
  };
  const darkT = tokenMap(':root');
  for (const [label, t] of [['dark', darkT], ['light', { ...darkT, ...tokenMap(':root[data-theme=light]:not([data-sync-chrome=true])') }]]) {
    for (const bg of ['--surface-canvas', '--surface-shell', '--surface-card', '--surface-float']) {
      for (const fg of ['--ink-primary', '--ink-secondary', '--ink-muted']) {
        const c = ratio(t[fg], t[bg]);
        assert.ok(c >= 4.5, `${label} ${fg}(${t[fg]}) on ${bg}(${t[bg]}) contrast ${c.toFixed(2)} < 4.5`);
      }
    }
  }
});

test('5B SHD-0002: 보호된 푸터 토큰과 execution-map 인라인 스타일 제거를 유지한다', () => {
  const dark = block(':root');
  assert.match(allCss, /--status-h: 30px;/);
  assert.equal(allCss.match(/--status-h\s*:/g).length, 1, '하단 줄 높이는 next-shell.css 한 곳에서만 정한다');
  // 옛 면 값(--card #151516, --border-strong #5a5a60)은 tokens.css의 매핑에 늘 덮여 쓰이지 않았다. 이제 styles.css에 두지 않는다.
  assert.doesNotMatch(dark, /^\s+--(card|border-strong|background|sidebar|popover)\s*:/m);
  const execMap = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'views', 'execution-map.mjs'), 'utf8');
  assert.equal(execMap.includes('style.cssText'), false, 'execution-map.mjs에 style.cssText 금지');
  assert.equal(execMap.includes('#46bda8'), false, 'execution-map.mjs에 하드코딩 hex 금지');
});
