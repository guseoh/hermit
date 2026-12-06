const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/tab-drag.mjs')).href);
}

test('computePanelDropZone: 4방향 분할 + 다른 패널 중앙 병합 + 단일 탭 차단', async () => {
  const { computePanelDropZone, overlayRectForDrop } = await load();
  const rect = { left: 100, top: 60, width: 800, height: 500 };

  assert.deepEqual(computePanelDropZone(rect, { x: 150, y: 310 }, { samePanel: true, sourceTabCount: 2 }), { kind: 'split', direction: 'left' });
  assert.deepEqual(computePanelDropZone(rect, { x: 850, y: 310 }, { samePanel: true, sourceTabCount: 2 }), { kind: 'split', direction: 'right' });
  assert.deepEqual(computePanelDropZone(rect, { x: 500, y: 90 }, { samePanel: true, sourceTabCount: 2 }), { kind: 'split', direction: 'up' });
  assert.deepEqual(computePanelDropZone(rect, { x: 500, y: 530 }, { samePanel: true, sourceTabCount: 2 }), { kind: 'split', direction: 'down' });

  // 다른 패널 중앙 → 병합(데드존 없음)
  assert.deepEqual(computePanelDropZone(rect, { x: 500, y: 310 }, { samePanel: false, sourceTabCount: 1 }), { kind: 'merge' });

  // 같은 패널(탭 2개 이상) 중앙 약간 오른쪽 → 데드존 없이 right 분할
  assert.deepEqual(computePanelDropZone(rect, { x: 560, y: 310 }, { samePanel: true, sourceTabCount: 2 }), { kind: 'split', direction: 'right' });

  // 같은 패널에 탭이 1개뿐이면 자기 분할 불가(blocked)
  assert.deepEqual(computePanelDropZone(rect, { x: 850, y: 310 }, { samePanel: true, sourceTabCount: 1 }), { kind: 'blocked', reason: 'single-tab' });

  const rightBox = overlayRectForDrop(rect, { kind: 'split', direction: 'right' });
  assert.equal(rightBox.left, 500);
  assert.equal(rightBox.width, 400);
  assert.equal(rightBox.label, '오른쪽으로 분할');

  const mergeBox = overlayRectForDrop(rect, { kind: 'merge' });
  assert.equal(mergeBox.kind, 'merge');
  assert.equal(mergeBox.label, '이 패널에 탭 병합');
});
