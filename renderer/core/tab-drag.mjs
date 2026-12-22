// 작업 영역 탭/사이드바 터미널 드래그 분할·병합 5분할 드롭존 순수 기하 계산.
// DOM 없이 node --test로 검증하고, 렌더러에서는 window.hermitTabDrag로 노출한다.
export const dropLabels = Object.freeze({
  left: '왼쪽으로 분할',
  right: '오른쪽으로 분할',
  up: '위로 분할',
  down: '아래로 분할',
  merge: '이 패널에 탭 병합'
});

const EDGE_X = 0.32;
const EDGE_Y = 0.28;

export function computePanelDropZone(bodyRect, point, { samePanel = false, sourceTabCount = 2 } = {}) {
  if (!bodyRect || bodyRect.width <= 0 || bodyRect.height <= 0 || !point) return null;
  if (samePanel && sourceTabCount <= 1) return { kind: 'blocked', reason: 'single-tab' };

  const nx = Math.max(0, Math.min(1, (point.x - bodyRect.left) / bodyRect.width));
  const ny = Math.max(0, Math.min(1, (point.y - bodyRect.top) / bodyRect.height));

  /** @type {Array<[string, number]>} */
  const distances = [
    ['left', nx / EDGE_X],
    ['right', (1 - nx) / EDGE_X],
    ['up', ny / EDGE_Y],
    ['down', (1 - ny) / EDGE_Y]
  ];
  distances.sort((a, b) => a[1] - b[1]);

  const [closestDir, closestNorm] = distances[0];
  if (closestNorm <= 1) {
    return { kind: 'split', direction: closestDir };
  }
  if (!samePanel) {
    return { kind: 'merge' };
  }
  // 같은 패널(탭 2개 이상)의 중앙에 놓아도 데드존 없이 가장 가까운 방향으로 분할한다.
  return { kind: 'split', direction: closestDir };
}

export function overlayRectForDrop(bodyRect, drop) {
  if (!bodyRect || !drop || drop.kind === 'blocked') return null;
  if (drop.kind === 'merge') {
    return {
      left: bodyRect.left + 4,
      top: bodyRect.top + 4,
      width: Math.max(0, bodyRect.width - 8),
      height: Math.max(0, bodyRect.height - 8),
      label: dropLabels.merge,
      kind: 'merge'
    };
  }
  const dir = drop.direction;
  if (dir === 'left') {
    return { left: bodyRect.left, top: bodyRect.top, width: bodyRect.width / 2, height: bodyRect.height, label: dropLabels.left, kind: 'split', direction: dir };
  }
  if (dir === 'right') {
    return { left: bodyRect.left + bodyRect.width / 2, top: bodyRect.top, width: bodyRect.width / 2, height: bodyRect.height, label: dropLabels.right, kind: 'split', direction: dir };
  }
  if (dir === 'up') {
    return { left: bodyRect.left, top: bodyRect.top, width: bodyRect.width, height: bodyRect.height / 2, label: dropLabels.up, kind: 'split', direction: dir };
  }
  if (dir === 'down') {
    return { left: bodyRect.left, top: bodyRect.top + bodyRect.height / 2, width: bodyRect.width, height: bodyRect.height / 2, label: dropLabels.down, kind: 'split', direction: dir };
  }
  return null;
}

if (typeof window !== 'undefined') {
  window.hermitTabDrag = { computePanelDropZone, overlayRectForDrop, dropLabels };
}
