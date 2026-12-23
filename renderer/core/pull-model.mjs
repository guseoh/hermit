// PR 하나의 지금 상태와 다음 한 단계(설계 N-6 "검토에서 병합까지"). 순수 함수라 DOM 없이 검사한다.
// 검사 결과 이름은 앱 안에서 pass·fail·pending·none 넷뿐이다. GitHub가 주는 말(SUCCESS 등)도 여기서만 바꾼다.
const WORDS = { pass: 'pass', success: 'pass', fail: 'fail', failure: 'fail', error: 'fail', pending: 'pending', expected: 'pending', none: 'none' };
export const ciOf = pr => WORDS[String(pr?.ciState ?? '').toLowerCase()] ?? null;

const RUNNING = ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'EXPECTED', 'REQUESTED'];
export function rollupChecks(checks) {
  const list = Array.isArray(checks) ? checks : [];
  if (!list.length) return 'none';
  if (list.some(check => check.failed)) return 'fail';
  return list.some(check => RUNNING.includes(String(check.state ?? '').toUpperCase())) ? 'pending' : 'pass';
}

/** 피드백 조회 결과로 작업에 남길 PR 정보. 같은 PR이면 앞서 알던 값을 잃지 않는다. */
export function pullFromFeedback(feedback, previous = null) {
  if (!feedback) return null;
  const kept = previous?.number === feedback.number ? previous : {};
  return {
    ...kept, number: feedback.number, title: feedback.title, repository: feedback.repository, url: feedback.url, head: feedback.head,
    ciState: rollupChecks(feedback.checks), failed: (feedback.checks ?? []).filter(check => check.failed).map(check => check.name),
    reviewDecision: feedback.reviewDecision ?? '', isDraft: feedback.isDraft === true, mergeable: feedback.mergeable ?? '', mergeState: feedback.mergeState ?? '', base: feedback.base ?? ''
  };
}

export const ciTag = pr => ({ pass: ['검사 통과', 'done'], fail: ['검사 실패', 'failed'], pending: ['검사 중', 'working'] }[ciOf(pr)] ?? null);

/** 다음 한 단계. sent: 이 커밋의 고칠 내용을 이미 보냈는가. act가 없으면 'PR 열기'뿐이다. */
export function pullStep(pr, { sent = false } = {}) {
  const name = 'PR #' + pr.number, ci = ciOf(pr);
  const step = (state, text, act = 'pr', label = '열기') => ({ state, text: `${name} ${text}`, act, label });
  if (ci === 'fail') {
    const failed = pr.failed?.length ? `검사 ${pr.failed.length}개 실패` : '검사 실패';
    return sent ? step('failed', `${failed}, 고칠 내용을 붙여넣음`, 'pr-fix', '다시 붙여넣기') : step('failed', failed, 'pr-fix', '고칠 내용 붙여넣기');
  }
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') return step('failed', '충돌이 있음', 'pr-conflict', '충돌 풀게 하기');
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return step('waiting', '수정 요청을 받음', 'pr-fix', sent ? '다시 붙여넣기' : '고칠 내용 붙여넣기');
  if (ci === 'pending') return step('working', '검사 중');
  if (!ci) return step('idle', '검사 결과를 아직 모름');
  const passed = ci === 'pass' ? '검사 통과' : '검사 없음';
  if (pr.isDraft) return step('idle', `${passed}, 아직 초안`);
  if (pr.mergeState === 'BLOCKED') return step('waiting', `${passed}, 승인이나 보호 규칙을 기다림`);
  if (pr.mergeState === 'BEHIND') return step('waiting', `${passed}, 기준 브랜치보다 뒤처짐`, 'pr-conflict', '맞추게 하기');
  return step('done', `${passed}, 병합할 수 있음`, 'pr-merge', '병합');
}

export const mergeMethodNames = { squash: '하나로 뭉쳐 병합', merge: '병합 커밋으로 병합', rebase: '커밋을 옮겨 병합' };
export const conflictPrompt = pr => `PR #${pr.number}의 기준 브랜치 ${pr.base || 'main'}의 최신 내용을 이 브랜치에 병합하고, 충돌이 있으면 양쪽의 뜻을 살려 풀어 주세요. 끝나면 관련 테스트를 돌리고 무엇을 어떻게 풀었는지 알려 주세요. 푸시는 하지 마세요.`;
if (typeof window !== 'undefined') window.hermitPullModel = { pullFromFeedback, ciOf };
