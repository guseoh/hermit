const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load(rel) {
  return import(pathToFileURL(path.join(__dirname, '..', rel)).href);
}

test('prefix-keys는 기본값 끔(enabled: false)과 2연타 패스스루 바이트를 반환한다', async () => {
  const { normalizePrefixConfig, passThroughByte, matchPrefixEvent } = await load('renderer/core/prefix-keys.mjs');
  const def = normalizePrefixConfig(null);
  assert.equal(def.enabled, false);
  assert.equal(def.key, 'Ctrl+B');
  assert.equal(passThroughByte('Ctrl+B'), '\x02');
  assert.equal(passThroughByte('Ctrl+A'), '\x01');
  assert.equal(matchPrefixEvent({ ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, code: 'KeyB' }, 'Ctrl+B'), true);
  assert.equal(matchPrefixEvent({ ctrlKey: true, altKey: false, shiftKey: true, metaKey: false, code: 'KeyB' }, 'Ctrl+B'), false);
});

test('migratePrefixConfig: 기존 기본값(true, Ctrl+B)은 한 번만 끄고 안내하며, 사용자 지정·재활성화는 보존한다', async () => {
  const { migratePrefixConfig } = await load('renderer/core/prefix-keys.mjs');

  // 1) 신규 사용자(저장 없음): 기본값 false, 안내 없음
  const fresh = migratePrefixConfig(null, false);
  assert.equal(fresh.config.enabled, false);
  assert.equal(fresh.migrated, true);
  assert.equal(fresh.notify, false);

  // 2) 기존 기본값(true, Ctrl+B) 저장 사용자: 끄고 안내 1회
  const legacyDefault = migratePrefixConfig({ enabled: true, key: 'Ctrl+B', timeoutMs: 1800 }, false);
  assert.equal(legacyDefault.config.enabled, false);
  assert.equal(legacyDefault.migrated, true);
  assert.equal(legacyDefault.notify, true);

  // 3) 이미 이전된 뒤 사용자가 다시 켠 경우: 그대로 유지
  const reEnabled = migratePrefixConfig({ enabled: true, key: 'Ctrl+B', timeoutMs: 1800 }, true);
  assert.equal(reEnabled.config.enabled, true);
  assert.equal(reEnabled.migrated, false);
  assert.equal(reEnabled.notify, false);

  // 4) 다른 리더 키(Alt+Space)를 직접 지정했던 사용자: 끄지 않음
  const custom = migratePrefixConfig({ enabled: true, key: 'Alt+Space', timeoutMs: 1800 }, false);
  assert.equal(custom.config.enabled, true);
  assert.equal(custom.config.key, 'Alt+Space');
  assert.equal(custom.migrated, true);
  assert.equal(custom.notify, false);
});

test('findNeighborPane은 2x2 분할 그리드에서 상하좌우 인접 패인을 정확히 찾는다', async () => {
  const { findNeighborPane } = await load('renderer/core/prefix-keys.mjs');
  const rects = [
    { left: 0, top: 0, width: 500, height: 300 },     // 0: top-left
    { left: 500, top: 0, width: 500, height: 300 },   // 1: top-right
    { left: 0, top: 300, width: 500, height: 300 },   // 2: bottom-left
    { left: 500, top: 300, width: 500, height: 300 }  // 3: bottom-right
  ];
  assert.equal(findNeighborPane(rects, 0, 'right'), 1);
  assert.equal(findNeighborPane(rects, 0, 'down'), 2);
  assert.equal(findNeighborPane(rects, 0, 'left'), -1);
  assert.equal(findNeighborPane(rects, 3, 'left'), 2);
  assert.equal(findNeighborPane(rects, 3, 'up'), 1);
});

test('접두 키 안내: 꺼져 있으면 빼고, 켜면 지금 키로 보여 준다(2026-12-20 점검)', async () => {
  const { prefixHintTitle, defaults } = await load('renderer/core/prefix-keys.mjs');
  assert.equal(prefixHintTitle('명령 결과', 'o', defaults), '명령 결과');
  assert.equal(prefixHintTitle('명령 결과', 'o', { enabled: true, key: 'Ctrl+B' }), '명령 결과 (Ctrl+B o)');
  assert.equal(prefixHintTitle('검색', 'g', { enabled: true, key: 'Alt+Space' }, 'Ctrl+Shift+P'), '검색 (Ctrl+Shift+P / Alt+Space g)');
  assert.equal(prefixHintTitle('검색', 'g', { enabled: false, key: 'Ctrl+B' }, 'Ctrl+Shift+P'), '검색 (Ctrl+Shift+P)');
});

test('정적 안내에 Ctrl+B를 박아 두지 않는다: 접두 키 설정을 따르는 data-prefix-seq로 쓴다', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /title="[^"]*\(Ctrl\+B o\)"/);
  assert.match(html, /data-prefix-seq="g"/);
  const rail = fs.readFileSync(path.join(__dirname, '..', 'renderer/views/dock-rail.mjs'), 'utf8');
  assert.doesNotMatch(rail, /shortcut: 'Ctrl\+B/);
});
