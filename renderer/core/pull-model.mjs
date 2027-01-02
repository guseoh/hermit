// PR 하나의 지금 상태와 다음 한 단계(설계 N-6 "검토에서 병합까지"). 순수 함수라 DOM 없이 검사한다.
// 검사 결과 이름은 앱 안에서 pass·fail·pending·none·unknown이다. GitHub가 주는 말(SUCCESS 등)도 여기서만 바꾼다.
// 처음 보는 말은 통과로 치지 않는다: unknown이면 병합을 권하지 않는다(F1). changes.cjs·git-extra.cjs도 이 파일을 읽는다.
const WORDS = { pass: 'pass', success: 'pass', fail: 'fail', failure: 'fail', error: 'fail', pending: 'pending', expected: 'pending', none: 'none' };
export const ciOf = pr => WORDS[String(pr?.ciState ?? '').toLowerCase()] ?? null;

const RUNNING = ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'EXPECTED', 'REQUESTED'];
const PASSED = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
const FAILED = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'CANCELLED', 'ERROR'];

/** GitHub의 검사 한 건(CheckRun·StatusContext) → { name, workflow, state, failed, url }. 도는 검사의 conclusion은 빈 글자로 온다. */
export function normalizeCheck(entry) {
  const own = entry?.__typename === 'StatusContext' || (!entry?.status && entry?.state);
  const state = String((own ? entry.state : entry?.status === 'COMPLETED' ? entry.conclusion : entry?.status || entry?.conclusion) || 'UNKNOWN').toUpperCase();
  return { name: entry?.name ?? entry?.context ?? '', workflow: entry?.workflowName ?? '', state, failed: FAILED.includes(state), url: (own ? entry.targetUrl : entry?.detailsUrl) ?? '' };
}

export function rollupChecks(checks) {
  if (!Array.isArray(checks)) return 'unknown';
  if (!checks.length) return 'none';
  const states = checks.map(check => (check.failed ? 'FAILURE' : String(check.state ?? '').toUpperCase()));
  if (states.some(state => FAILED.includes(state))) return 'fail';
  if (states.some(state => RUNNING.includes(state))) return 'pending';
  return states.every(state => PASSED.includes(state)) ? 'pass' : 'unknown';
}

/** GraphQL reviewThreads 한 쪽을 의견 목록으로. 번호는 REST와 같은 숫자라 전에 본 표시가 그대로 맞는다. 모양이 다르면 null. */
export function commentsFromThreads(answer) {
  const threads = answer?.data?.repository?.pullRequest?.reviewThreads;
  if (!Array.isArray(threads?.nodes)) return null;
  return {
    next: threads.pageInfo?.hasNextPage ? threads.pageInfo.endCursor : null, partial: threads.nodes.some(thread => thread.comments?.pageInfo?.hasNextPage),
    comments: threads.nodes.flatMap(thread => (thread.comments?.nodes ?? []).map(comment => ({
      id: String(comment.databaseId), author: (comment.author?.login ?? '') + (comment.author?.__typename === 'Bot' ? '[bot]' : ''), body: comment.body ?? '', path: thread.path ?? '',
      line: (thread.isOutdated ? thread.originalLine : thread.line ?? thread.originalLine) ?? null, resolved: thread.isResolved === true, outdated: thread.isOutdated === true,
      at: comment.createdAt, url: comment.url ?? '', replyTo: comment.replyTo?.databaseId ?? null
    })))
  };
}
/** REST 의견 하나. 해결됐는지는 알려 주지 않는다(null). 지금 줄이 비고 처음 줄만 있으면 지난 코드에 달린 것이다. */
export const commentFromRest = comment => ({
  id: String(comment.id), author: comment.user?.login ?? '', body: comment.body ?? '', path: comment.path ?? '', line: comment.line ?? comment.original_line ?? null,
  resolved: null, outdated: comment.line == null && comment.original_line != null, at: comment.created_at, url: comment.html_url ?? '', replyTo: comment.in_reply_to_id ?? null
});

const countComments = ({ reviewComments: list, reviewCommentsUnknown: unknown = false, reviewCommentsPartial: partial = false }) => {
  const open = list.filter(comment => comment.resolved !== true);
  return { unknown, partial, open: open.length, outdated: open.filter(comment => comment.outdated).length, resolved: list.length - open.length, unsure: open.some(comment => comment.resolved == null) };
};
/** 코드 의견 한 줄. 의견이 없으면 빈 글이다. 읽지 못한 것과 없는 것을 나눈다. */
export function commentLine(pr) {
  const seen = pr?.comments;
  if (seen?.unknown) return 'PR 의견을 읽지 못함';
  if (!seen || !(seen.open + seen.resolved)) return '';
  return ['코드 의견 ' + seen.open, seen.outdated && '지난 코드 ' + seen.outdated, seen.resolved && '해결됨 ' + seen.resolved, seen.unsure && '해결 여부 모름', seen.partial && '일부만 읽음'].filter(Boolean).join(' · ');
}

/** 피드백 조회 결과로 작업에 남길 PR 정보. 같은 PR이면 앞서 알던 값을 잃지 않는다. */
export function pullFromFeedback(feedback, previous = null) {
  if (!feedback) return null;
  const kept = previous?.number === feedback.number ? previous : {};
  return {
    ...kept, ...(feedback.reviewComments ? { comments: countComments(feedback) } : {}), lookupFailed: false, state: feedback.state ?? '', number: feedback.number, title: feedback.title, repository: feedback.repository, url: feedback.url, head: feedback.head,
    ciState: feedback.checksUnknown ? 'unknown' : rollupChecks(feedback.checks), failed: (feedback.checks ?? []).filter(check => check.failed).map(check => check.name),
    reviewDecision: feedback.reviewDecision ?? '', isDraft: feedback.isDraft === true, mergeable: feedback.mergeable ?? '', mergeState: feedback.mergeState ?? '', base: feedback.base ?? ''
  };
}

export const ciTag = pr => ({ pass: ['검사 통과', 'done'], fail: ['검사 실패', 'failed'], pending: ['검사 중', 'working'] }[ciOf(pr)] ?? null);

/** 다음 한 단계. sent: 이 커밋의 고칠 내용을 이미 보냈는가. act가 없으면 'PR 열기'뿐이다. */
export function pullStep(pr, { sent = false } = {}) {
  const name = 'PR #' + pr.number, ci = ciOf(pr);
  const step = (state, text, act = 'pr', label = '열기') => ({ state, text: `${name} ${text}`, act, label });
  // 끝난 PR은 지난 검사 결과보다 먼저 말한다.
  if (pr.state === 'MERGED') return step('done', '이미 병합됨');
  if (pr.state === 'CLOSED') return step('idle', '닫힘');
  if (pr.lookupFailed) return step('idle', '상태를 확인하지 못함', 'pr-check', '다시 확인');
  if (ci === 'fail') {
    const failed = pr.failed?.length ? `검사 ${pr.failed.length}개 실패` : '검사 실패';
    return sent ? step('failed', `${failed}, 고칠 내용을 붙여넣음`, 'pr-fix', '다시 붙여넣기') : step('failed', failed, 'pr-fix', '고칠 내용 붙여넣기');
  }
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') return step('failed', '충돌이 있음', 'pr-conflict', '충돌 풀게 하기');
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return step('waiting', '수정 요청을 받음', 'pr-fix', sent ? '다시 붙여넣기' : '고칠 내용 붙여넣기');
  if (ci === 'pending') return step('working', '검사 중');
  if (!ci) return step('idle', '검사 결과를 아직 모름', 'pr-check', '다시 확인');
  const passed = ci === 'pass' ? '검사 통과' : '검사 없음';
  if (pr.isDraft) return step('idle', `${passed}, 아직 초안`);
  if (pr.mergeState === 'BLOCKED') return step('waiting', `${passed}, 승인이나 보호 규칙을 기다림`);
  if (pr.mergeState === 'BEHIND') return step('waiting', `${passed}, 기준 브랜치보다 뒤처짐`, 'pr-conflict', '맞추게 하기');
  if (pr.reviewDecision === 'REVIEW_REQUIRED') return step('waiting', `${passed}, 리뷰 승인을 기다림`);
  if (pr.mergeState === 'UNSTABLE') return step('waiting', '통과하지 못한 검사가 있음');
  // 병합할 수 있다는 답을 GitHub에서 받은 때만 권한다. 막 만든 PR은 충돌 여부를 셈하는 동안 UNKNOWN이다.
  if (pr.mergeable !== 'MERGEABLE' || !['CLEAN', 'HAS_HOOKS'].includes(pr.mergeState)) return step('idle', `${passed}, 충돌 확인 중`, 'pr-check', '다시 확인');
  if (ci === 'none') return step('idle', '검사 없음, 저장소가 요구하는 검사도 없음', 'pr-merge', '검사 없이 병합');
  return step('done', `${passed}, 병합할 수 있음`, 'pr-merge', '병합');
}

/** 검사에 실패한 PR의 이름표(저장소·번호·커밋). 검사 중이거나 조회하지 못했거나 커밋을 모르면 ''다. */
export const failedPullKey = pr => (pr?.head && pr.number && !['MERGED', 'CLOSED'].includes(pr.state) && !pr.lookupFailed && ciOf(pr) === 'fail' ? `pr:${pr.repository ?? ''}#${pr.number}:${pr.head}` : '');
/** 왼쪽 '기다리는 일'에 넣을 실패한 PR. pulls: [{ pr, task, hidden, sent }]. 같은 커밋은 하나이고, 치운 것(hidden이 그 이름표)은 새 커밋에서만 돌아온다. */
export function pullNeeds(pulls = []) {
  const hidden = new Set(pulls.map(item => item.hidden).filter(Boolean)), out = new Map();
  for (const { pr, task, sent = false } of pulls) {
    const key = failedPullKey(pr);
    if (!key || hidden.has(key) || out.has(key)) continue;
    const step = pullStep(pr, { sent });
    out.set(key, { key, kind: 'failed', badge: '검사 실패', priority: 2, at: 0, title: 'PR #' + pr.number, summary: step.text.replace(`PR #${pr.number} `, ''), next: pr.title ?? '',
      item: null, dagRun: null, dagNode: null, pull: { pr, task, step }, dismiss: true });
  }
  return [...out.values()];
}

/** 충돌 여부를 GitHub가 아직 셈하고 있는가(잠시 뒤 다시 물으면 답이 온다). */
export const mergeUnsettled = pr => !pr?.mergeable || pr.mergeable === 'UNKNOWN' || !pr.mergeState || pr.mergeState === 'UNKNOWN';
/** 병합을 막는 까닭. 없으면 ''. 병합 직전에 GitHub에서 새로 읽은 값으로 묻는다. */
export function mergeBlocker(pr, expectedHead = pr?.head) {
  if (!pr?.head || pr.head !== expectedHead) return '검토한 뒤에 새 커밋이 올라왔습니다. 바뀐 내용을 다시 확인하세요.';
  const step = pullStep(pr);
  if (!['OPEN', 'MERGED', 'CLOSED'].includes(pr.state)) return `PR #${pr.number}의 상태를 확인하지 못했습니다.`;
  return step.act === 'pr-merge' ? '' : step.text;
}
/** 주기 조회를 할 까닭이 있는가(F8): PR 탭을 보고 있거나, 검사가 도는 PR이 있다. */
export const needsPullWatch = ({ tabOpen = false, pulls = [] } = {}) => tabOpen || pulls.some(pr => ciOf(pr) === 'pending');

export const mergeMethodNames = { squash: '하나로 뭉쳐 병합', merge: '병합 커밋으로 병합', rebase: '커밋을 옮겨 병합' };
export const conflictPrompt = pr => `PR #${pr.number}의 기준 브랜치 ${pr.base || 'main'}의 최신 내용을 이 브랜치에 병합하고, 충돌이 있으면 양쪽의 뜻을 살려 풀어 주세요. 끝나면 관련 테스트를 돌리고 무엇을 어떻게 풀었는지 알려 주세요. 푸시는 하지 마세요.`;
if (typeof window !== 'undefined') window.hermitPullModel = { pullFromFeedback, ciOf, failedPullKey, mergeUnsettled, needsPullWatch };
