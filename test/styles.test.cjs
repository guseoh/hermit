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

test('쓰는 CSS 변수는 모두 정의되어 있다', () => {
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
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

test('styles.css의 클래스·ID 선택자는 모두 앱 코드 어딘가에서 쓰인다(죽은 CSS가 다시 쌓이지 않게)', () => {
  const root = path.join(__dirname, '..');
  const skip = new Set(['node_modules', '.git', 'dist', 'test', 'docs', 'tauri-bench', 'output', 'vendor-src', 'profile', 'assets']);
  const sources = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs|cjs|html)$/.test(entry.name)) sources.push(fs.readFileSync(full, 'utf8'));
    }
  })(root);
  const code = sources.join('\n');
  // 코드가 이름을 이어 붙여 만드는 클래스(collapsed-<패널>, tok-<종류>)와 xterm이 만드는 클래스(스크롤바 포함).
  const generated = /^(collapsed-|tok-|xterm-|invisible$|slider$)/;
  const names = new Set();
  for (const block of css.replace(/\/\*[\s\S]*?\*\//g, '').split('}')) {
    for (const match of block.split('{')[0].matchAll(/[.#](-?[_a-zA-Z][\w-]*)/g)) names.add(match[1]);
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
  function readTokens(sel) {
    const map = {};
    for (const m of block(sel).matchAll(/^\s+(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/gm)) map[m[1]] = m[2];
    return map;
  }
  for (const [label, sel] of [['dark', ':root'], ['light', ':root[data-theme="light"]']]) {
    const t = readTokens(sel);
    for (const bg of ['--background', '--card', '--sidebar', '--popover']) {
      for (const fg of ['--foreground', '--muted-foreground', '--faint-foreground']) {
        const c = ratio(t[fg], t[bg]);
        assert.ok(c >= 4.5, `${label} ${fg}(${t[fg]}) on ${bg}(${t[bg]}) contrast ${c.toFixed(2)} < 4.5`);
      }
    }
  }
});

test('5B SHD-0002: 보호된 푸터 토큰과 execution-map 인라인 스타일 제거를 유지한다', () => {
  const dark = block(':root');
  assert.match(dark, /--status-h:\s*24px;/);
  assert.match(dark, /--card:\s*#151516;/);
  assert.match(dark, /--border-strong:\s*#5a5a60;/);
  const execMap = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'views', 'execution-map.mjs'), 'utf8');
  assert.equal(execMap.includes('style.cssText'), false, 'execution-map.mjs에 style.cssText 금지');
  assert.equal(execMap.includes('#46bda8'), false, 'execution-map.mjs에 하드코딩 hex 금지');
});
