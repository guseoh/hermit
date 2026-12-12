// T02 공통 식별자 규칙(설계 3.1). 단계형·DAG가 같은 형식의 시도 ID를 쓴다.
//   attemptId = workflowId/stepId 또는 nodeId/attempt  — 재시도는 attempt만 오른다. 과거 시도 ID는 바뀌지 않는다.
const part = value => String(value ?? '').replace(/\//g, '_');

export function attemptId(workflowId, unitId, attempt) {
  if (!workflowId || !unitId || !Number.isInteger(attempt) || attempt < 1) return null;
  return [part(workflowId), part(unitId), attempt].join('/');
}

export function parseAttemptId(value) {
  const match = /^([^/]+)\/([^/]+)\/(\d+)$/.exec(String(value ?? ''));
  return match ? { workflowId: match[1], unitId: match[2], attempt: Number(match[3]) } : null;
}
