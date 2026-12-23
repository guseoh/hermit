// 검토 패널 작업 머리줄(renderer/views/review-header.mjs): 검증 한 줄과 작업에 연결한 노트 목록.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'views', 'review-header.mjs')).href);

test('최근 검증: 프로필·결과·시각, 기록이 없으면 검증 기록 없음', async () => {
  const { verificationLine } = await load();
  const now = Date.UTC(2026, 11, 4, 12);
  assert.equal(verificationLine(null), '검증 기록 없음');
  assert.equal(verificationLine({ profile: 'npm test', result: '실패', at: now - 5 * 60000 }, now), '검증 · npm test · 실패 · 5분 전');
  assert.equal(verificationLine({ profile: 'npm test', result: '통과', at: now - 3 * 3600000 }, now), '검증 · npm test · 통과 · 3시간 전');
  assert.equal(verificationLine({ profile: 'lint', result: '통과' }, now), '검증 · lint · 통과', '예전 기록에는 시각이 없다');
});

test('노트 연결: 같은 파일은 한 번(대소문자 무시), 최근 것이 앞', async () => {
  const { addNoteRef } = await load();
  let refs = addNoteRef(undefined, 'C:\\notes\\a.md', 'a', 1);
  refs = addNoteRef(refs, 'C:\\notes\\b.md', '', 2);
  refs = addNoteRef(refs, 'c:\\NOTES\\A.md', 'a', 3);
  assert.deepEqual(refs.map(ref => [ref.name, ref.at]), [['a', 3], ['b.md', 2]]);
});

test('검증 근거: worktree·HEAD·작업 트리·명령·결과, 코드가 바뀌면 이전 코드로 표시, 실패는 출력 끝부분과 함께 보낸다', async () => {
  const { verificationLine, verificationEvidence, verificationFailureMessage } = await load();
  const now = Date.UTC(2026, 11, 5, 12);
  const record = { profile: 'npm test', result: '실패', at: now, runId: 'ab12cd34', worktree: 'C:\repo-wt', branch: 'task',
    head: '0123456789abcdef0123456789abcdef01234567', tree: 'fedcba9876543210fedcba9876543210fedcba98', command: 'npm test', duration: 12400, output: 'x'.repeat(5000) + 'END' };
  assert.equal(verificationLine(record, now, true), '검증 · npm test · 실패 · 방금 · 이전 코드 — 다시 실행 필요');
  const { checkState } = await import(require('node:url').pathToFileURL(require('node:path').join(__dirname, '../renderer/core/check-report.mjs')).href);
  const pass = { ...record, result: '통과', tree: 'a'.repeat(40), counts: { total: 3, failed: 0, skipped: 1, ran: 2 } };
  assert.equal(verificationLine(pass, now, checkState(pass, { current: pass.tree })), '검증 · npm test · 통과 · 방금 · 시험 2건 · 건너뜀 1건');
  assert.equal(verificationLine(pass, now, checkState(pass, { current: 'b'.repeat(40) })), '검증 · npm test · 코드 변경됨 · 방금 · 지난 결과 통과');
  assert.equal(verificationLine(null, now, checkState(null, { registered: true })), '검증 · 검사 대기');
  const evidence = verificationEvidence(record);
  for (const part of ['실행 ab12cd34', 'worktree C:\repo-wt', '브랜치 task', 'HEAD 01234567', '작업 트리 fedcba98', '명령 npm test', '결과 실패 (12초)']) assert.ok(evidence.includes(part), part);
  assert.equal(verificationEvidence({ profile: 'old', result: '통과' }), '결과 통과', '예전 기록은 있는 것만');
  const message = verificationFailureMessage(record, 100);
  assert.ok(message.startsWith('검증이 실패했습니다.'));
  assert.ok(message.includes('END') && message.includes('…'), '긴 출력은 끝부분만');
  assert.ok(message.length < 800);
});
