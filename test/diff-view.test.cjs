// diff 해석(renderer/git/diff.mjs) 테스트: 줄 번호, 머리 건너뛰기, 좌우 짝짓기.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'git', 'diff.mjs')).href);
const sample = [
  'diff --git a/a.js b/a.js', 'index 1..2 100644', '--- a/a.js', '+++ b/a.js',
  '@@ -1,4 +1,5 @@ function main', ' keep', '-old one', '-old two', '+new one', '+new two', '+new three', ' tail',
  '\\ No newline at end of file', ''
].join('\n');

test('줄 번호를 이어 붙이고 머리와 "No newline" 줄은 건너뛴다', async () => {
  const { parsePatch } = await load();
  const { rows, truncated } = parsePatch(sample);
  assert.equal(truncated, false);
  assert.deepEqual(rows.map(row => [row.type, row.oldNumber, row.newNumber]), [
    ['hunk', '', ''], ['context', 1, 1], ['remove', 2, ''], ['remove', 3, ''], ['add', '', 2], ['add', '', 3], ['add', '', 4], ['context', 4, 5]
  ]);
  assert.equal(rows[0].header, 'function main');
  assert.equal(parsePatch(sample, 3).truncated, true);
});

test('좌우 비교: 삭제·추가를 순서대로 짝짓고 남는 쪽은 비운다', async () => {
  const { parsePatch, sideBySide } = await load();
  const pairs = sideBySide(parsePatch(sample).rows);
  const show = side => side ? side.type + ':' + (side.type === 'add' ? side.newNumber : side.oldNumber) : '-';
  assert.deepEqual(pairs.map(pair => pair.hunk ? 'hunk' : show(pair.left) + '|' + show(pair.right)),
    ['hunk', 'context:1|context:1', 'remove:2|add:2', 'remove:3|add:3', '-|add:4', 'context:4|context:4']);
});

test('G4a 단어 단위 강조: 바뀐 단어만 잡고, 한글·이모지 글자 경계를 깨지 않는다', async () => {
  const { tokenize, wordDiff, splitByRanges } = await load();
  assert.deepEqual(tokenize('한글 단어 😀!').map(token => token.text), ['한글', ' ', '단어', ' ', '😀', '!']);
  const words = wordDiff('const name = 한글문서;', 'const title = 한글문서;');
  assert.deepEqual(words, { old: [[6, 10]], new: [[6, 11]] });
  const korean = wordDiff('사용자가 파일을 연다', '사용자가 폴더를 연다');
  assert.deepEqual(korean, { old: [[5, 8]], new: [[5, 8]] });
  const emoji = wordDiff('ok 😀 done', 'ok 😎 done');
  const marked = splitByRanges('ok 😎 done', 0, emoji.new).filter(part => part.marked).map(part => part.text);
  assert.deepEqual(marked, ['😎'], '서로게이트 쌍을 반으로 나누지 않는다');
  // 이어진 바뀐 단어 사이 공백은 한 덩어리로 잇는다.
  assert.deepEqual(wordDiff('a b c d', 'a x y d'), { old: [[2, 5]], new: [[2, 5]] });
  // 공통 부분이 없거나, 500자·토큰 200개를 넘으면 강조하지 않는다.
  assert.equal(wordDiff('alpha', 'beta'), null);
  assert.equal(wordDiff('x'.repeat(501), 'y' + 'x'.repeat(500)), null);
  assert.equal(wordDiff(Array(101).fill('a').join(' '), Array(101).fill('b').join(' ') + ' a'), null);
  assert.equal(wordDiff('same', 'same'), null);
});

test('G4a 강조 범위로 토큰 조각을 나누고, 짝지은 삭제·추가 줄에만 단다', async () => {
  const { parsePatch, annotateWords, splitByRanges } = await load();
  // 구문 강조 토큰 하나('title;')가 본문 6번째 글자부터 시작할 때, 범위 [6, 11]은 토큰 앞 5글자만 덮는다.
  assert.deepEqual(splitByRanges('title;', 6, [[6, 11]]), [{ text: 'title', marked: true }, { text: ';', marked: false }]);
  assert.deepEqual(splitByRanges('abcdef', 3, [[4, 6]]), [{ text: 'a', marked: false }, { text: 'bc', marked: true }, { text: 'def', marked: false }]);
  assert.deepEqual(splitByRanges('abc', 10, [[0, 2]]), [{ text: 'abc', marked: false }]);
  const { rows } = parsePatch(['@@ -1,3 +1,3 @@', ' keep', '-let a = 1;', '+let a = 2;', '+extra line', ''].join('\n'));
  annotateWords(rows);
  assert.deepEqual(rows.map(row => row.words ?? null), [null, null, [[8, 9]], [[8, 9]], null]);
});
