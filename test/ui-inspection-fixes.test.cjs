// 2026-12-20 실행 점검에서 찾은 버그의 회귀 시험(정적 검사). 실제 동작은 점검 문서의 CDP 재현으로 확인했다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('스크래치 전환이 작업 영역에 붙은 탭(분할 패널)을 숨기지 않는다', () => {
  const src = read('renderer.js');
  assert.match(src, /if \(scratchCurrent && scratchCurrent !== tab && !scratchCurrent\.workArea\) scratchCurrent\.host\.hidden = true;/);
  assert.doesNotMatch(src, /if \(scratchCurrent && scratchCurrent !== tab\) scratchCurrent\.host\.hidden = true;/);
});

test('이미 현재 탭이어도 showWorkAreaTab은 숨김을 푼다', () => {
  assert.match(read('panels.js'), /if \(area\.current === tab\) \{ if \(tab\) tab\.host\.hidden = false; renderWorkArea\(area\); return; \}/);
});

test('밝게의 상태색은 크롬 동기화와 상관없이 적용된다', () => {
  const css = read('renderer/styles/tokens.css');
  const block = css.match(/:root\[data-theme=light\] \{\s*--state-working: #1d6fe2;[\s\S]*?\}/);
  assert.ok(block, ':root[data-theme=light] 블록에 밝은 상태색이 있다');
  for (const v of ['--state-done: #15803d', '--state-waiting: #9f4a07', '--state-failed: #b91c1c']) assert.ok(block[0].includes(v), v);
  const notSync = css.match(/:root\[data-theme=light\]:not\(\[data-sync-chrome=true\]\) \{[\s\S]*?\n\}/);
  assert.ok(notSync && !/--state-(working|done|waiting|failed):/.test(notSync[0]), '동기화 제외 블록에는 상태색을 두지 않는다');
});

test('실행 보기 안쪽 여백과 h3·그래프 음수 여백이 같다(2px 가로 스크롤 방지)', () => {
  const css = read('renderer/styles/dock.css');
  assert.match(css, /#progress-view \{\s*padding: 8px 12px 16px;/);
  assert.match(css, /#progress-view h3 \{[^}]*margin: 12px -12px 4px;/);
  assert.match(css, /#progress-view \.progress-graph \{[^}]*margin-inline: -12px;/);
});
