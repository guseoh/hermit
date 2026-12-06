const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load(rel) {
  return import(pathToFileURL(path.join(__dirname, '..', rel)).href);
}

test('result-utils.extractErrorSummary는 긴 로그에서 에러 핵심 줄과 전후 문맥만 발췌한다', async () => {
  const { extractErrorSummary, simpleLineDiff } = await load('renderer/core/result-utils.mjs');
  const lines = Array.from({ length: 80 }, (_, i) => 'info line ' + i);
  lines[45] = 'TypeError: Cannot read properties of undefined';
  lines[46] = '    at renderRow (workspace.js:420:12)';
  const summary = extractErrorSummary(lines.join('\n'), { context: 1, maxLines: 20 });
  assert.ok(summary.includes('TypeError: Cannot read properties of undefined'));
  assert.ok(summary.includes('at renderRow'));
  assert.ok(summary.split('\n').length <= 20);

  const diff = simpleLineDiff('a\nb\nc', 'a\nb2\nc');
  assert.deepEqual(diff, [
    { kind: 'same', text: 'a' },
    { kind: 'del', text: 'b' },
    { kind: 'add', text: 'b2' },
    { kind: 'same', text: 'c' }
  ]);
});

test('terminal-config.effectiveFontSize는 패인 개별 줌과 2분할 자동 축소를 정확히 적용한다', async () => {
  const { effectiveFontSize, normalizeConfig } = await load('renderer/core/terminal-config.mjs');
  const cfg = normalizeConfig({ fontSize: 14, autoCompactSplit: true });
  assert.equal(effectiveFontSize(cfg, { splitCount: 1 }), 14);
  assert.equal(effectiveFontSize(cfg, { splitCount: 2 }), 13);
  assert.equal(effectiveFontSize(cfg, { override: 11, splitCount: 2 }), 11);
  assert.equal(effectiveFontSize(cfg, { override: 5, splitCount: 1 }), 10);
});

test('space-meta.normalizeSpaceMeta는 pinned 속성을 보존하고 잘못된 값을 정리한다', async () => {
  const { normalizeSpaceMeta } = await load('renderer/core/space-meta.mjs');
  assert.deepEqual(normalizeSpaceMeta({ k1: { pinned: true, color: '#60A5FA' }, k2: { pinned: false } }), {
    k1: { color: '#60a5fa', pinned: true }
  });
});

test('output-watcher는 잘못된 정규식을 걸러내고 ANSI를 제거한 출력에서 활성 규칙만 매칭한다', async () => {
  const { normalizeWatchers, matchWatchers } = await load('renderer/core/output-watcher.mjs');
  const rules = normalizeWatchers([
    { id: 'ok', name: '에러', pattern: 'FATAL|EADDRINUSE', enabled: true, notify: true },
    { id: 'off', name: '꺼짐', pattern: 'READY', enabled: false, notify: false },
    { id: 'bad', name: '오류정규식', pattern: '[unclosed', enabled: true, notify: false }
  ]);
  assert.equal(rules.length, 2);
  const hits = matchWatchers(rules, '\x1b[31mFATAL\x1b[0m: port busy READY');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule.id, 'ok');
  assert.equal(hits[0].match, 'FATAL');
});
