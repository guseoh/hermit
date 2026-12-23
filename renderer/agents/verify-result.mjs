// D2 완료와 검증 구분(고도화 §7 D2). "작업 완료"(에이전트가 일을 마쳤다)와 "검사 통과/실패/건너뜀(프로필 없음)"(실행 프로필로 확인했다)을 나눈다.
// 단계형 파이프라인(run.steps)과 리드 계획 DAG(run.nodes) 모두에 쓴다. 완료 카드의 이유 줄, 보드 필터, 인계의 '검증'이 같은 판정을 쓴다.
// 순수 함수라 node --test로 직접 시험한다(test/verify-result.test.cjs).

import { STATE_NAMES } from '../core/state-names.mjs';

export const CHECK_LABELS = Object.freeze({
  passed: '검사 통과', failed: '검사 실패', skipped: '검사 건너뜀(프로필 없음)', unknown: '검사 판정 불가',
  running: '검사 중', pending: '검사 전', none: '검사 없음'
});
export const WORK_LABELS = Object.freeze({
  done: '작업 완료', failed: '작업 실패', running: STATE_NAMES.working, waiting: STATE_NAMES.input, aborted: '중단됨', interrupted: '끊김', pending: '시작 전'
});
// 보드 필터 칩(orchestration.mjs)
export const CHECK_FILTERS = Object.freeze([['check-failed', '검사 실패', ['failed', 'unknown']], ['check-skipped', '검사 건너뜀', ['skipped']], ['check-passed', '검사 통과', ['passed']]]);

// 실행 프로필 결과 글자 → 검사 종류
export function checkKind(verdict) {
  const value = String(verdict ?? '').trim();
  if (value === '통과') return 'passed';
  if (value === '실패') return 'failed';
  if (value === '건너뜀' || value === '건너뜀(프로필 없음)') return 'skipped';
  if (value === '판정 불가') return 'unknown';
  return null;
}

// 파이프라인 검증 단계 하나
export function stepCheck(step) {
  if (!step || step.kind !== 'verify') return null;
  const base = { id: step.id, title: step.title, profile: step.profileName || '', stale: step.evidence?.stale === true };
  const verdict = checkKind(step.evidence?.verdict);
  switch (step.status) {
    case 'completed': return { ...base, kind: verdict === 'skipped' ? 'skipped' : 'passed' };
    case 'skipped': return { ...base, kind: 'skipped' };
    case 'failed': return { ...base, kind: verdict === 'unknown' || (!verdict && !step.command) ? 'unknown' : 'failed' };
    case 'running': return { ...base, kind: 'running' };
    default: return { ...base, kind: 'pending' };
  }
}

// DAG 노드 하나(node.verify가 없으면 검사하지 않는 노드)
export function nodeCheck(node) {
  if (!node?.verify) return null;
  const vr = node.verifyResult;
  const shaChanged = Boolean(vr?.headSha && node.headSha && vr.headSha !== node.headSha);
  const treeChanged = Boolean(vr?.treeHash && node.treeHash && vr.treeHash !== node.treeHash);
  const stale = vr?.stale === true || shaChanged || treeChanged;
  const base = { id: node.id, title: node.title || node.id, profile: node.verify.profile || vr?.profile || '', stale };
  const verdict = vr?.simulated ? 'unknown' : checkKind(vr?.verdict);
  if (verdict) return { ...base, kind: verdict };
  if (node.status === 'verifying') return { ...base, kind: 'running' };
  return { ...base, kind: 'pending' };
}

// 여러 검사를 하나로: 실패 > 판정 불가 > 검사 중 > 검사 전 > (모두 건너뜀이면) 건너뜀 > 통과. 없으면 none.
export function aggregateChecks(checks) {
  const list = (checks ?? []).filter(Boolean);
  if (!list.length) return 'none';
  for (const kind of ['failed', 'unknown', 'running', 'pending']) if (list.some(item => item.kind === kind)) return kind;
  if (list.every(item => item.kind === 'skipped')) return 'skipped';
  return 'passed';
}

const isDag = run => Array.isArray(run?.nodes) && !Array.isArray(run?.steps);

// 작업 결과: 검사 때문에 실패한 실행은 '작업 완료'로 본다(에이전트 일은 끝났고 검사가 졌다).
function workOf(run) {
  const status = run?.status ?? '';
  if (status === 'completed') return 'done';
  if (status === 'aborted') return 'aborted';
  if (status === 'interrupted') return 'interrupted';
  if (['awaiting_gate', 'awaiting_choice', 'blocked'].includes(status)) return 'waiting';
  if (status === 'pending') return 'pending';
  if (status === 'failed') {
    if (isDag(run)) {
      const failed = (run.nodes ?? []).filter(node => node.status === 'failed');
      const byCheck = failed.filter(node => ['failed', 'unknown'].includes(checkKind(node.verifyResult?.verdict)));
      return failed.length && failed.length === byCheck.length ? 'done' : 'failed';
    }
    const step = run.steps?.[run.currentIndex];
    return step?.kind === 'verify' ? 'done' : 'failed';
  }
  return 'running';
}

// 실행 하나의 판정: { work, check, workLabel, checkLabel, label, stale, checks }
export function verifyResult(run) {
  if (!run) return null;
  const checks = isDag(run) ? (run.nodes ?? []).map(nodeCheck).filter(Boolean) : (run.steps ?? []).map(stepCheck).filter(Boolean);
  const check = aggregateChecks(checks);
  const work = workOf(run);
  const stale = checks.some(item => item.stale);
  const workLabel = WORK_LABELS[work] ?? work;
  const checkLabel = CHECK_LABELS[check] + (stale && check === 'passed' ? ' · 이후 파일이 바뀜' : '');
  return { work, check, workLabel, checkLabel, label: workLabel + ' · ' + checkLabel, stale, checks };
}

export function matchesCheckFilter(result, filter) {
  const entry = CHECK_FILTERS.find(([id]) => id === filter);
  return !!entry && !!result && entry[2].includes(result.check);
}

// 늦게 도착한 이전 시도의 결과: 지금 상태는 바꾸지 않고 이력(lateResults, 최근 10개)에만 붙인다.
export function noteLateResult(target, { attempt = 0, attemptId = null, verdict = '', at = Date.now(), kind = 'verify' } = {}) {
  if (!target || typeof target !== 'object') return null;
  const entry = { attempt: Number.isInteger(attempt) ? attempt : 0, ...(typeof attemptId === 'string' ? { attemptId } : {}), kind: String(kind).slice(0, 20), verdict: String(verdict ?? '').slice(0, 20), at: Number.isFinite(at) ? at : 0, late: true };
  target.lateResults = [...(Array.isArray(target.lateResults) ? target.lateResults : []), entry].slice(-10);
  return entry;
}
export function normalizeLateResults(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(-10).filter(item => item && typeof item === 'object').map(item => ({
    attempt: Number.isInteger(item.attempt) ? item.attempt : 0, ...(typeof item.attemptId === 'string' && item.attemptId.length <= 200 ? { attemptId: item.attemptId } : {}), kind: String(item.kind ?? 'verify').slice(0, 20),
    verdict: String(item.verdict ?? '').slice(0, 20), at: Number.isFinite(item.at) ? item.at : 0, late: true
  }));
}

if (typeof window !== 'undefined') window.hermitVerifyResult = { verifyResult, checkKind, stepCheck, nodeCheck, CHECK_LABELS, WORK_LABELS, CHECK_FILTERS, matchesCheckFilter };
