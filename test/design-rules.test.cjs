// 디자인 규칙을 시험으로 지킨다: 글자와 상태색의 명암비, 토큰 밖에 적은 색·모서리·!important의 상한.
// 상한은 test/fixtures/style-limits.json의 지금 값이다. 늘리기 전에 있는 토큰을 쓸 수 있는지 먼저 보고, 줄였으면 함께 내린다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scan, tokensFor } = require('./lib/style-scan.cjs');
const root = path.join(__dirname, '..');
const limits = require('./fixtures/style-limits.json');

const lum = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255].map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('글자와 상태색은 두 테마의 모든 면 세트에서 4.5:1을 넘는다(뒤에서 덮어쓴 값까지 읽는다)', () => {
  const weak = [];
  for (const theme of ['dark', 'light']) for (const surface of ['v4', 'black', 'slate', 'warm']) {
    const token = tokensFor({ theme, surface, 'hermit-dark': 'true', palette: 'nacre' });
    for (const bg of ['canvas', 'shell', 'card', 'float']) for (const fg of ['--ink-primary', '--ink-secondary', '--ink-muted', '--state-working', '--state-done', '--state-waiting', '--state-failed']) {
      const front = token(fg), back = token('--surface-' + bg);
      for (const [name, value] of [[fg, front], ['--surface-' + bg, back]]) assert.match(value ?? '', /^#[0-9a-f]{6}$/i, `${theme}/${surface} ${name}의 값을 읽지 못했습니다: ${value}`);
      const found = ratio(front, back);
      if (found < 4.5) weak.push(`${theme}/${surface} ${fg}(${front}) 위 ${bg}(${back}) ${found.toFixed(2)}`);
    }
  }
  assert.deepEqual(weak, []);
});

// 상한을 넘은 자리의 파일과 줄. 같은 색이 이미 있던 파일이면 그 색을 쓴 줄을 모두 보인다.
function over(found) {
  const out = [], colors = {}, important = {};
  for (const one of found) {
    if (one.kind === 'color') ((colors[one.file] ??= {})[one.text] ??= []).push(one);
    else if (one.kind === 'important') (important[one.file] ??= []).push(one);
    else if (!limits.radius.includes(one.text)) out.push(`${one.file}:${one.line} 새 모서리 값 ${one.text}. --radius-* 토큰을 쓰세요.`);
  }
  const where = list => list.map(one => one.file + ':' + one.line).join(', ');
  for (const [file, byText] of Object.entries(colors)) for (const [text, list] of Object.entries(byText)) {
    const limit = limits.colors[file]?.[text] ?? 0;
    if (list.length > limit) out.push(`${where(list)} 직접 적은 색 ${text} ${list.length}개(상한 ${limit}). tokens.css의 토큰을 쓰세요.`);
  }
  for (const [file, list] of Object.entries(important)) {
    const limit = limits.important[file] ?? 0;
    if (list.length > limit) out.push(`${where(list)} !important ${list.length}개(상한 ${limit}).`);
  }
  return out;
}
test('직접 적은 색, 모서리 종류, !important는 늘지 않는다', () => assert.deepEqual(over(scan()), []));

test('토큰 밖의 색을 하나 더하면 그 파일과 줄을 알려 준다', () => {
  const file = 'renderer/styles/run-graph.css', added = extra => over(scan(name => fs.readFileSync(path.join(root, name), 'utf8') + (name === file ? extra : '')));
  const line = fs.readFileSync(path.join(root, file), 'utf8').split('\n').length;
  assert.match(added('.x { color: #12ab34; }').join(), new RegExp(`^${file}:${line} 직접 적은 색 #12ab34`));
  assert.match(added('.x { background: color-mix(in srgb, rgb(1 2 3) 10%, transparent); }').join(), /직접 적은 색 rgb\(1 2 3\)/);
  assert.match(added('.x { border-radius: 11px; }').join(), new RegExp(`^${file}:${line} 새 모서리 값 11px`));
  assert.match(added('.x { color: var(--ink-primary) !important; }').join(), /!important 1개\(상한 0\)/);
  assert.deepEqual(added('/* #12ab34 */ .x { color: var(--ink-primary); border-radius: var(--radius-md); }'), []);
});

test("'기다리는 일'을 모으고 줄 세우는 곳은 하나다", () => {
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(dir + '/' + entry.name) : /\.m?js$/.test(entry.name) ? [dir + '/' + entry.name] : []));
  const users = [...walk('renderer'), 'renderer.js', 'panels.js', 'palette.js', 'workbench-tools.js']
    .filter(file => !file.startsWith('renderer/core/') && /\b(?:collectNeedsYouItems|runNeeds|orderNeeds)\(/.test(fs.readFileSync(path.join(root, file), 'utf8')));
  assert.deepEqual(users, ['renderer/views/side-panel.mjs'], '다른 화면은 hermitSidePanel.needEntries()를 쓰세요');
});

test('대화 글자 크기: 문서와 토큰이 같다', () => {
  const token = tokensFor({ theme: 'dark' }), guide = fs.readFileSync(path.join(root, 'docs/STYLEGUIDE.md'), 'utf8');
  assert.ok(guide.includes(`대화 본문은 ${token('--text-chat-size')}에 줄 높이 ${token('--text-chat-lh')}`));
});
