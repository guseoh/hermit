// U2: 왼쪽 패널 순수 로직(상태 칩 4개 개수, 프로젝트 요약 스케줄러, 활동 스파크라인, 최근 활동 링).
// DOM 없이 node --test로 검증한다.

export const stateChipDefs = Object.freeze([
  Object.freeze({ id: 'working', icon: 'working', label: '작업 중', states: Object.freeze(['working', 'running', 'progress']) }),
  Object.freeze({ id: 'waiting', icon: 'waiting', label: '입력 대기', states: Object.freeze(['waiting']) }),
  Object.freeze({ id: 'failed', icon: 'failed', label: '실패', states: Object.freeze(['failed']) }),
  Object.freeze({ id: 'done', icon: 'done', label: '완료', states: Object.freeze(['done']) })
]);

// 상태 칩 4개(작업 중·입력 대기·실패·완료) 개수를 센다.
export function stateChipCounts(items) {
  const counts = { working: 0, waiting: 0, failed: 0, done: 0 };
  for (const item of items ?? []) {
    const st = item?.state;
    if (st === 'working' || st === 'running' || st === 'progress') counts.working++;
    else if (st === 'waiting') counts.waiting++;
    else if (st === 'failed') counts.failed++;
    else if (st === 'done') counts.done++;
  }
  return counts;
}

if (typeof window !== 'undefined') {
  window.hermitSidebarModel = {
    stateChipDefs,
    stateChipCounts
  };
}
