// T05: 알림 사건 ID·포커스 정책·오류별 복구 동작(renderer/core/notices.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'notices.mjs')).href);

test('사건 ID: 같은 문구라도 대상이 다르면 다른 사건, 준 eventKey가 우선', async () => {
  const { noticeKey, targetKey } = await load();
  const a = noticeKey({ text: '같은 오류', target: { taskId: 'A' } });
  const b = noticeKey({ text: '같은 오류', target: { taskId: 'B' } });
  assert.notEqual(a, b);
  assert.equal(a, noticeKey({ text: '같은 오류', target: { taskId: 'A', paneId: 'p9' } }), '작업이 있으면 터미널보다 작업');
  assert.equal(noticeKey({ text: '같은 오류', target: { paneId: 'p1' } }), 'pane:p1:같은 오류');
  assert.equal(noticeKey({ eventKey: 'run-1/t1/done', text: 'x', target: { taskId: 'A' } }), 'run-1/t1/done');
  assert.equal(noticeKey({ text: '대상 없음' }), null, '대상이 없으면 부른 쪽 규칙(문구)으로 모은다');
  assert.equal(targetKey(null), '');
  assert.ok(noticeKey({ eventKey: 'k'.repeat(400) }).length <= 256);
});

test('포커스 정책: 창을 안 보면 Windows 알림, 대상을 보고 있으면 이력만, 그 밖엔 토스트', async () => {
  const { noticePolicy } = await load();
  assert.deepEqual(noticePolicy({ focused: false }), { native: true, toast: false });
  assert.deepEqual(noticePolicy({ focused: true, hidden: true }), { native: true, toast: false });
  assert.deepEqual(noticePolicy({ focused: true, looking: true }), { native: false, toast: false });
  assert.deepEqual(noticePolicy({ focused: true, looking: true, kind: 'error' }), { native: false, toast: false }, '보고 있는 칸의 머리에 까닭과 단추가 있다');
  assert.deepEqual(noticePolicy({ focused: true, listed: true, kind: 'error' }), { native: false, toast: false }, '왼쪽 목록에 이미 보인다');
  assert.deepEqual(noticePolicy({ focused: true, kind: 'error' }), { native: false, toast: true }, '둘 다 가려지면 반드시 뜬다');
  assert.deepEqual(noticePolicy({ focused: false, listed: true, looking: true, kind: 'error' }), { native: true, toast: false }, '창이 뒤에 있으면 줄이지 않는다');
  assert.deepEqual(noticePolicy({ focused: true, looking: false }), { native: false, toast: true });
  assert.deepEqual(noticePolicy({ focused: false, enabled: false }), { native: false, toast: false }, '알림을 끄면 이력만');
  assert.deepEqual(noticePolicy({ focused: false, enabled: false, kind: 'error' }), { native: false, toast: true });
});

test('복구 동작: 오류 종류별 순서, 붙일 수 없는 동작은 뺀다', async () => {
  const { buildActions, recoveryActions } = await load();
  const fn = () => {};
  assert.deepEqual(buildActions('launch', { open: fn, settings: fn, retry: fn }).map(a => a.label), ['작업 열기', 'CLI 경로 설정', '다시 시작']);
  assert.deepEqual(buildActions('handoff', { source: fn, 'retry-handoff': null, detail: fn }).map(a => a.id), ['source', 'detail']);
  assert.deepEqual(buildActions('unknown-kind', { detail: fn }).map(a => a.id), ['detail']);
  for (const list of Object.values(recoveryActions)) assert.ok(list.length >= 1);
});
