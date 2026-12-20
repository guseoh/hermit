// 꾸미기 분석 C6(글자 크기 정리)를 지키는 시험: CSS의 글자 크기는 --text-* 일곱 단계만 쓴다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const stylesDir = path.join(root, 'renderer', 'styles');
const files = ['styles.css', ...fs.readdirSync(stylesDir).filter(n => n.endsWith('.css')).map(n => 'renderer/styles/' + n)];

test('글자 크기 토큰 일곱 단계(컴팩트): 18/15/13/12/11/10.5/10px', () => {
  const css = read('styles.css');
  const want = { xl: 18, lg: 15, base: 13, sm: 12, xs: 11, '2xs': 10.5, '3xs': 10 };
  for (const [name, px] of Object.entries(want)) assert.match(css, new RegExp(`--text-${name}: ${px}px;`));
});

test('CSS에 숫자로 직접 쓴 글자 크기가 없다(var()의 대체값은 허용)', () => {
  const found = [];
  for (const file of files) {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/(?<![-\w])font-size\s*:\s*([^;}]+)/g)) {
      if (/^\s*[0-9.]+(px|rem|em|pt)\b/.test(m[1])) found.push(file + ': font-size: ' + m[1].trim());
    }
    for (const m of css.matchAll(/(?<![-\w])font\s*:\s*([^;}]+)/g)) {
      // 단축 표기에서 굵기 다음의 첫 크기. '/' 뒤 줄 높이는 제외한다.
      if (/(^|\s)[0-9.]+px(?=\s*\/|\s)/.test(m[1].replace(/\/\s*[0-9.]+px/g, '/LH'))) found.push(file + ': font: ' + m[1].trim());
    }
  }
  assert.deepEqual(found, [], '토큰(--text-*)을 쓰세요:\n' + found.join('\n'));
});

test('메모 마크다운 제목은 단계가 서로 다르다(h1 > h2 > h3)', () => {
  const css = read('styles.css');
  const size = h => new RegExp(`\\.note-rich \\.rich-markdown ${h} \\{ font-size: var\\(--text-([a-z0-9]+)\\)`).exec(css)?.[1];
  assert.deepEqual([size('h1'), size('h2'), size('h3')], ['xl', 'lg', 'base']);
});
