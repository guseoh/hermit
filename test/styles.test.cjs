// styles.css 디자인 토큰 점검: 정의되지 않은 변수, 다크 전용 하드코딩 색, 라이트 테마 토큰 누락.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
// JS가 실행 중에 요소에 직접 넣는 변수(분할 비율, 드롭 위치, 사이드바 너비 등).
const runtime = new Set(['--chat-contrast-mix', '--workspaces-custom', '--results-custom', '--panel-ratio',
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
