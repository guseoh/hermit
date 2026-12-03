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
