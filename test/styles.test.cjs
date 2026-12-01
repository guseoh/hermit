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
