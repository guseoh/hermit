const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load(rel) {
  return import(pathToFileURL(path.join(__dirname, '..', rel)).href);
}

test('prefix-keys는 Ctrl+B 기본 설정과 2연타 패스스루 바이트를 반환한다', async () => {
  const { normalizePrefixConfig, passThroughByte, matchPrefixEvent } = await load('renderer/core/prefix-keys.mjs');
  const def = normalizePrefixConfig(null);
  assert.equal(def.enabled, true);
  assert.equal(def.key, 'Ctrl+B');
  assert.equal(passThroughByte('Ctrl+B'), '\x02');
  assert.equal(passThroughByte('Ctrl+A'), '\x01');
  assert.equal(matchPrefixEvent({ ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, code: 'KeyB' }, 'Ctrl+B'), true);
  assert.equal(matchPrefixEvent({ ctrlKey: true, altKey: false, shiftKey: true, metaKey: false, code: 'KeyB' }, 'Ctrl+B'), false);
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
