import { mergeBlocker as pendingMerge } from './pull-model.mjs';

export function reviewFacts(run, pr, merged = false) {
  const review = { APPROVED: '승인', CHANGES_REQUESTED: '수정 요청', REVIEW_REQUIRED: '리뷰 대기' }[pr?.reviewDecision];
  const merge = pr?.state === 'MERGED' || (!pr && merged) ? '병합됨'
    : pr?.head && pr.state ? pendingMerge(pr) || '병합 가능' : '미확인';
  return [run?.reply ? '응답 있음' : '보고 없음', review || '미확인', merge];
}

import { folderKey } from './terminal-model.mjs';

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

// 하단 최근 명령 칩: 실패만 올린다. 평범한 성공은 기록에 있다(U09).
export const showsCommandChip = record => Boolean(record) && !record.hidden && record.ok === false;

// 검사 runId는 검사 자체의 번호다. 에이전트 요청 번호와 비교하지 않는다.
export function returnCheck(run, check, saved, cwd = run?.cwd) {
  const label = check?.label || '검사 미확인';
  if (!saved) return { label, log: '저장된 검사 로그가 없습니다.' };
  if (check?.state === 'running') return { label, log: '검사 중입니다. 끝나면 결과를 확인하세요.' };
  if (saved.worktree && folderKey(saved.worktree) !== folderKey(cwd)) {
    return { label: '검사 대상 불일치', log: '현재 작업 폴더의 검사 로그가 없습니다.' };
  }
  const start = run?.prompt?.at ?? run?.startedAt;
  if (start && !(saved.at >= start)) {
    return { label: '요청 뒤 검사 미확인', log: '이번 요청 이후의 검사 기록이 없습니다.' };
  }
  if (!['passed', 'failed'].includes(check?.state)) {
    return { label, log: check?.detail || label + ' · 현재 코드의 검사 결과를 확인할 수 없습니다.' };
  }
  return { label, log: [saved.command, saved.output || '저장된 검사 로그가 없습니다.'].filter(Boolean).join('\n') };
}

// 현재 요청에 근거가 있는 값만 쓴다. 검사 결과는 checkState가 계산한 표기 그대로다.
export function returnFacts(run, check, item) {
  const files = new Set((run?.files ?? []).map(file => typeof file === 'string' ? file : file?.path).filter(Boolean));
  const decision = !item ? '대기 정보 없음' : item.state === 'failed' ? '실패 원인 확인'
    : item.state !== 'waiting' ? '응답 대기 없음' : ['approval', 'permission'].includes(item.waitKind) ? '승인 요청 1건' : '질문 1건';
  return [files.size ? '변경 기록 ' + files.size + '개 파일' : '변경 기록 없음', check?.label || '검사 미확인', decision];
}
