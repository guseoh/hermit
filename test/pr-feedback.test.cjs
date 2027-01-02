// PR 피드백 판별·메시지(pr-feedback.js)와 체크 정규화(changes.cjs) 테스트. GitHub는 호출하지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const prFeedback = require('../pr-feedback.js');

const feedback = (overrides = {}) => ({
  repository: 'owner/repo', number: 7, url: 'https://github.com/owner/repo/pull/7', title: '로그인 수정', head: 'aaa',
  checks: [
    { name: 'test', workflow: 'CI', state: 'FAILURE', failed: true, url: 'https://github.com/owner/repo/actions/runs/1/job/2' },
    { name: 'lint', workflow: 'CI', state: 'SUCCESS', failed: false, url: '' }
  ],
  reviews: [{ id: 'R1', author: 'kim', state: 'CHANGES_REQUESTED', body: '에러 처리를 추가하세요.' }],
  comments: [{ id: 'C1', author: 'lee', body: '좋아요' }],
  reviewComments: [{ id: '11', author: 'bot[bot]', body: '**<sub>![P1](x)</sub> 널 확인**\n\n<!-- id -->', path: 'a.js', line: 3 }],
  ...overrides
});

test('체크 결과를 실패 여부와 함께 정규화한다', async () => {
  const { normalizeCheck } = await import('../renderer/core/pull-model.mjs');
  assert.deepEqual(normalizeCheck({ __typename: 'CheckRun', name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'u' }),
    { name: 'test', workflow: 'CI', state: 'FAILURE', failed: true, url: 'u' });
  assert.equal(normalizeCheck({ __typename: 'CheckRun', name: 't', status: 'IN_PROGRESS', conclusion: null }).failed, false);
  assert.equal(normalizeCheck({ __typename: 'CheckRun', name: 't', status: 'COMPLETED', conclusion: 'SUCCESS' }).failed, false);
  assert.deepEqual(normalizeCheck({ __typename: 'StatusContext', context: 'ci/x', state: 'ERROR', targetUrl: 't' }),
    { name: 'ci/x', workflow: '', state: 'ERROR', failed: true, url: 't' });
});

test('처음 본 PR은 기존 리뷰·코멘트를 본 것으로 치고, 실패한 체크만 조용히 보여 준다', () => {
  const { items, next, quiet } = prFeedback.diffFeedback(feedback(), undefined);
  assert.equal(quiet, true);
  assert.deepEqual(items.failedChecks.map(check => check.name), ['test']);
  assert.equal(items.reviews.length + items.comments.length + items.reviewComments.length, 0);
  assert.deepEqual(next.ids.sort(), ['11', 'C1', 'R1']);
  assert.deepEqual(next.checks, ['aaa:CI/test']);
});

test('이후에는 새 항목만 고르고, 같은 커밋에서 이미 본 실패는 다시 알리지 않는다', () => {
  const seen = prFeedback.diffFeedback(feedback(), undefined).next;
  assert.equal(prFeedback.count(prFeedback.diffFeedback(feedback(), seen).items), 0);

  const later = feedback({ reviews: [...feedback().reviews, { id: 'R2', author: 'kim', state: 'APPROVED', body: '' }] });
  const { items, quiet } = prFeedback.diffFeedback(later, seen);
  assert.equal(quiet, false);
  assert.deepEqual(items.reviews.map(review => review.id), ['R2']);

  const newHead = prFeedback.diffFeedback(feedback({ head: 'bbb' }), seen);
  assert.deepEqual(newHead.items.failedChecks.map(check => check.name), ['test'], '새 커밋에서 다시 실패하면 다시 보여 준다');

  const otherPr = prFeedback.diffFeedback(feedback({ number: 8 }), seen);
  assert.equal(otherPr.quiet, true, '다른 PR이면 처음 본 것으로 다룬다');
});

test('보내지 않은 항목에 새 항목을 중복 없이 더한다', () => {
  const first = { failedChecks: [feedback().checks[0]], reviews: [feedback().reviews[0]], comments: [], reviewComments: [] };
  const second = { failedChecks: [feedback().checks[0]], reviews: [{ id: 'R2', author: 'a', state: 'COMMENTED', body: 'x' }], comments: [], reviewComments: [] };
  const merged = prFeedback.mergeItems(first, second);
  assert.equal(merged.failedChecks.length, 1);
  assert.deepEqual(merged.reviews.map(review => review.id), ['R1', 'R2']);
  assert.equal(prFeedback.summary(merged), '실패한 체크 1 · 리뷰 2');
  assert.equal(prFeedback.mergeItems(null, second), second);
});

test('에이전트에게 보낼 메시지에 체크 로그·리뷰·코멘트를 담고, 봇 장식은 걷어 낸다', () => {
  const data = feedback();
  const items = { failedChecks: [data.checks[0]], reviews: data.reviews, comments: data.comments, reviewComments: data.reviewComments };
  const message = prFeedback.composeMessage(data, items, { [data.checks[0].url]: 'Error: expected 1 to be 2' });
  assert.match(message, /^PR #7 \(https:\/\/github\.com\/owner\/repo\/pull\/7\)/);
  assert.match(message, /## 실패한 체크\n- CI \/ test \(FAILURE\)/);
  assert.match(message, /Error: expected 1 to be 2/);
  assert.match(message, /@kim \(수정 요청\):\n  에러 처리를 추가하세요\./);
  assert.match(message, /- a\.js:3 @bot\[bot\]:\n  \*\*널 확인\*\*/);
  assert.doesNotMatch(message, /<sub>|<!--|!\[P1\]/);
  assert.match(message, /## PR 댓글\n- @lee:\n  좋아요/);
});

test('너무 긴 메시지는 자르고 안내를 붙인다', () => {
  const data = feedback({ comments: [{ id: 'C9', author: 'x', body: 'y'.repeat(1990) }] });
  const many = { failedChecks: [], reviews: [], reviewComments: [], comments: Array.from({ length: 30 }, (_, i) => ({ ...data.comments[0], id: 'C' + i })) };
  const message = prFeedback.composeMessage(data, many);
  assert.ok(message.length < 30200);
  assert.match(message, /뒷부분을 생략했습니다/);
});

test('전달한 체크는 같은 PR과 워크플로에서만 갱신하며 리뷰 해결 상태를 보존한다', () => {
  const feedback = { number: 7, repository: 'owner/repo', head: 'next',
    checks: [{ name: 'test', workflow: 'build', state: 'SUCCESS' }] };
  const entry = { number: 7, repository: 'owner/repo', head: 'base',
    checks: [{ name: 'test', workflow: 'build' }, { name: 'test', workflow: 'lint' }], reviews: [{ resolved: false }] };
  const other = { number: 8, repository: 'owner/repo', checks: [] };
  require('../pr-feedback.js').updateFollowups([entry, other], feedback);
  assert.equal(entry.latestHead, 'next');
  assert.deepEqual(entry.checks.map(check => check.latestState), ['SUCCESS', '결과 대기']);
  assert.equal(entry.reviews[0].resolved, false);
  assert.equal(other.latestHead, undefined);
});

// ── 해결됨·지난 코드·읽지 못함
const thread = (id, more = {}, comment = {}) => ({ isResolved: false, isOutdated: false, path: 'a.js', line: 10, originalLine: 42, ...more,
  comments: { pageInfo: { hasNextPage: false }, nodes: [{ databaseId: id, author: { login: 'kim', __typename: 'User' }, body: '의견 ' + id, createdAt: 't', url: 'u' + id, replyTo: null, ...comment }] } });
const page = (nodes, next = null) => ({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: Boolean(next), endCursor: next }, nodes } } } } });
const fail = async () => { throw new Error('gh'); };

test('코드 의견을 묶음째 읽어 해결됨과 지난 코드를 안다. 번호는 지금까지와 같다', async () => {
  const { readReviewComments } = require('../changes.cjs');
  const asked = [], pages = [page([thread(11), thread(12, { isResolved: true })], 'c1'), page([thread(13, { isOutdated: true, line: null }, { author: { login: 'rabbit', __typename: 'Bot' }, replyTo: { databaseId: 11 } })])];
  const read = await readReviewComments({ graphql: async after => { asked.push(after); return pages[asked.length - 1]; }, rest: fail });
  assert.deepEqual(asked, [null, 'c1']);
  assert.deepEqual([read.unknown, read.partial], [false, false]);
  assert.deepEqual(read.comments.map(c => [c.id, c.author, c.line, c.resolved, c.outdated, c.replyTo]),
    [['11', 'kim', 10, false, false, null], ['12', 'kim', 10, true, false, null], ['13', 'rabbit[bot]', 42, false, true, 11]]);
});

test('묶음을 못 읽으면 예전 방법으로 읽고 해결 여부는 모름으로 둔다. 둘 다 안 되면 없다고 하지 않는다', async () => {
  const { readReviewComments } = require('../changes.cjs');
  const rest = async () => [{ id: 11, user: { login: 'kim' }, body: 'x', path: 'a.js', line: null, original_line: 42, created_at: 't', html_url: 'u' }, { id: 12, user: null, body: '파일 전체', path: 'b.js', line: null, original_line: null, subject_type: 'file' }];
  const old = await readReviewComments({ graphql: fail, rest });
  assert.deepEqual(old.comments.map(c => [c.id, c.line, c.resolved, c.outdated]), [['11', 42, null, true], ['12', null, null, false]]);
  // 답은 왔지만 PR이 비어 있어도 '의견 없음'이 아니다.
  assert.equal((await readReviewComments({ graphql: async () => ({ data: { repository: { pullRequest: null } } }), rest })).comments.length, 2);
  assert.deepEqual(await readReviewComments({ graphql: fail, rest: fail }), { comments: [], unknown: true, partial: false });
  // 끝없이 넘기지 않는다. 다 읽지 못했으면 그렇게 말한다.
  let calls = 0;
  const many = await readReviewComments({ graphql: async () => page([thread(++calls)], 'c' + calls), rest: fail });
  assert.deepEqual([many.partial, many.comments.length, calls], [true, 5, 5]);
  const long = thread(1); long.comments.pageInfo.hasNextPage = true;
  assert.equal((await readReviewComments({ graphql: async () => page([long]), rest: fail })).partial, true);
});

const note = (id, more = {}) => ({ id, author: 'kim', body: '의견 ' + id, path: 'a.js', line: 42, resolved: false, outdated: false, ...more });

test('해결된 의견은 새 의견으로 세지 않고, 모르는 것은 센다', () => {
  const seen = prFeedback.diffFeedback(feedback(), undefined).next;
  const now = feedback({ reviewComments: [note('11'), note('12', { resolved: true }), note('13', { resolved: null }), note('14', { outdated: true })] });
  const { items, next } = prFeedback.diffFeedback(now, seen);
  assert.deepEqual(items.reviewComments.map(c => c.id), ['13', '14']);
  assert.deepEqual(prFeedback.openComments(now).map(c => c.id), ['11', '13', '14']);
  assert.ok(next.ids.includes('12'));
});

test('의견을 읽지 못한 번에는 본 것을 잊지 않는다. 다음에 읽혀도 옛 의견을 새것이라 하지 않는다', () => {
  const seen = prFeedback.diffFeedback(feedback(), undefined).next, unread = feedback({ reviewComments: [], reviewCommentsUnknown: true });
  const missed = prFeedback.diffFeedback(unread, seen).next;
  assert.ok(missed.ids.includes('11'));
  assert.equal(prFeedback.count(prFeedback.diffFeedback(feedback(), missed).items), 0);
  // 처음 본 PR에서 못 읽었으면, 처음 읽힌 번의 의견을 이미 있던 것으로 친다. 그 다음부터가 새 의견이다.
  let first = prFeedback.diffFeedback(unread, undefined).next;
  first = prFeedback.diffFeedback(unread, JSON.parse(JSON.stringify(first))).next;
  const read = prFeedback.diffFeedback(feedback(), first);
  assert.equal(prFeedback.count(read.items), 0);
  assert.deepEqual(prFeedback.diffFeedback(feedback({ reviewComments: [note('11'), note('12')] }), read.next).items.reviewComments.map(c => c.id), ['12']);
});

test('보내지 않은 의견이 그사이 해결되면 뺀다. 읽지 못했으면 그대로 둔다', () => {
  const pending = { failedChecks: [], reviews: [], comments: [], reviewComments: [note('12'), note('13'), note('14')] };
  const now = feedback({ reviewComments: [note('12', { resolved: true }), note('13', { outdated: true })] });
  assert.deepEqual(prFeedback.settleItems(pending, now).reviewComments.map(c => [c.id, c.outdated]), [['13', true], ['14', false]]);
  assert.equal(prFeedback.settleItems(pending, feedback({ reviewComments: [], reviewCommentsUnknown: true })).reviewComments.length, 3);
  assert.equal(prFeedback.settleItems(null, now), null);
});

test('보내는 글: 지난 코드는 당시 줄이라고 적고, 읽지 못한 것과 모르는 것을 밝힌다', () => {
  const only = reviewComments => ({ failedChecks: [], reviews: feedback().reviews, comments: [], reviewComments });
  const write = (items, more) => prFeedback.composeMessage(feedback(more), only(items));
  assert.match(write([note('14', { outdated: true })]), /- a\.js \(지난 코드에 달린 의견 · 당시 42행\) @kim:\n {2}의견 14/);
  assert.match(write([note('15', { outdated: true, line: null })]), /- a\.js \(지난 코드에 달린 의견\) @kim/);
  assert.match(write([note('13')]), /- a\.js:42 @kim/);
  assert.doesNotMatch(write([note('13')]), /읽지 못|해결된/);
  assert.match(write([note('13', { resolved: null })]), /이미 해결된 의견이 섞여 있을 수 있습니다/);
  assert.match(write([], { reviewCommentsUnknown: true }), /코드 의견은 읽지 못했습니다/);
  assert.match(write([note('13')], { reviewCommentsPartial: true }), /코드 의견은 일부만 읽었습니다/);
});

test('PR 정보에 의견의 수를 남긴다. 읽지 못했으면 0이 아니다', async () => {
  const { pullFromFeedback, commentLine } = await import('../renderer/core/pull-model.mjs');
  const line = more => commentLine(pullFromFeedback(feedback(more)));
  assert.equal(line({ reviewComments: [note('1'), note('2', { resolved: true }), note('3', { outdated: true }), note('4', { resolved: true, outdated: true })] }), '코드 의견 2 · 지난 코드 1 · 해결됨 2');
  assert.equal(line({ reviewComments: [note('2', { resolved: true })] }), '코드 의견 0 · 해결됨 1');
  assert.equal(line({ reviewComments: [note('1', { resolved: null })] }), '코드 의견 1 · 해결 여부 모름');
  assert.equal(line({ reviewComments: [note('1')], reviewCommentsPartial: true }), '코드 의견 1 · 일부만 읽음');
  assert.equal(line({ reviewComments: [], reviewCommentsUnknown: true }), 'PR 의견을 읽지 못함');
  assert.equal(line({ reviewComments: [] }), '');
  // 의견을 묻지 않는 조회(병합 직전)는 앞서 알던 수를 지운 것도, 0도 아니다.
  const kept = pullFromFeedback(feedback({ reviewComments: undefined }), pullFromFeedback(feedback()));
  assert.equal(commentLine(kept), '코드 의견 1 · 해결 여부 모름');
  assert.equal(commentLine({ number: 7 }), '');
});
