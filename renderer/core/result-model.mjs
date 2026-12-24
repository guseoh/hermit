// 결과 탭이 세는 것(재설계 6.8, U15·U16). 숫자는 작업 결과(에이전트의 답이나 검증)만 센다.
// 셸 명령은 종료 코드 0이라도 작업의 성공이 아니므로 '셸 기록'으로 따로 센다.
export function resultCounts({ run = null, verification = null, records = [] } = {}) {
  const shell = records.filter(record => !record.hidden);
  return {
    results: run?.reply || verification?.result ? 1 : 0,
    shell: shell.length,
    failed: shell.filter(record => record.ok === false).length,
    hidden: records.length - shell.length
  };
}

export const resultCountLabel = count => (count ? `작업 결과 ${count}건` : '수집된 작업 결과 없음');

// 결과가 비었을 때의 한 줄. 답을 못 이은 것과 아직 답하지 않은 것을 구분한다.
export function emptyResultText({ agent = false, prompted = false, working = false } = {}) {
  if (!agent) return '수집된 작업 결과가 없습니다.';
  if (working) return '아직 답이 없습니다. 턴이 끝나면 답과 검증이 여기에 보입니다.';
  return prompted ? '이 세션의 답변을 연결하지 못했습니다. 답은 터미널에 있습니다.' : '터미널에 요청을 보내면 답과 검증이 여기에 보입니다.';
}

// 지울 때 빠지는 것: 보관한(고정한) 결과. 무엇이 지워지고 무엇이 남는지 먼저 말해 준다.
export function deletionPlan(records = [], pinnedIds = []) {
  const kept = new Set(pinnedIds);
  const remove = records.filter(record => !kept.has(record.id) && record.pinned !== true);
  return { remove, keep: records.length - remove.length };
}

// 하단 최근 명령 칩: 새 화면은 실패만 올린다. 평범한 성공은 기록에 있다(U09).
export const showsCommandChip = (record, { next = true } = {}) => Boolean(record) && !record.hidden && (!next || record.ok === false);
