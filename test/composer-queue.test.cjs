const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function load() {
  return import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/composer-queue.mjs')).href);
}

test('detectTrigger & composePayload: /프리셋 및 @멘션 트리거와 첨부 조합', async () => {
  const { detectTrigger, composePayload } = await load();
  assert.deepEqual(detectTrigger('/rev', 4), { kind: 'slash', start: 0, end: 4, query: 'rev' });
  assert.deepEqual(detectTrigger('check @dif', 10), { kind: 'mention', start: 6, end: 10, query: 'dif' });
  assert.equal(detectTrigger('email@domain.com', 16), null);
  assert.equal(composePayload('버그 수정해 줘', [{ path: 'C:\\tmp\\shot.png' }]), '버그 수정해 줘\n\n@C:\\tmp\\shot.png');
});

test('createPromptQueue: working 중 대기열 적재 → waiting/failed 일시정지 → done은 꺼내지 않고 ack 뒤에만 제거', async () => {
  const { createPromptQueue } = await load();
  const q = createPromptQueue();
  const first = q.enqueue('p1', { text: '1단계 구현' });
  const second = q.enqueue('p1', { text: '2단계 테스트' });
  assert.equal(q.list('p1').length, 2);

  // 작업 중이면 전송하지 않음
  assert.deepEqual(q.nextReady('p1', 'working'), { action: 'none' });

  // 권한 대기(waiting) 시 자동 일시정지
  assert.deepEqual(q.nextReady('p1', 'waiting'), { action: 'paused', reason: 'waiting' });
  assert.equal(q.isPaused('p1'), true);
  assert.deepEqual(q.nextReady('p1', 'done'), { action: 'none' }, '일시정지 상태에서는 자동 전송 안 함');

  // 재개 후 done 시 첫 항목을 꺼내지 않고 dispatch만 돌려준다
  q.setPaused('p1', false);
  const disp = q.nextReady('p1', 'done');
  assert.equal(disp.action, 'dispatch');
  assert.equal(disp.item.id, first.id);
  assert.equal(q.list('p1').length, 2, 'ack 전에는 항목이 유지된다');
  assert.equal(q.isSending('p1'), true);

  // 보내는 중에는 같은 패인에 중복 dispatch하지 않는다
  assert.deepEqual(q.nextReady('p1', 'done'), { action: 'none' });

  // 잘못된 ID로 ack하면 맨 앞을 빼지 않는다
  assert.equal(q.ack('p1', second.id), false);
  assert.equal(q.list('p1').length, 2);

  // 맞는 ID로 ack해야 맨 앞이 빠진다
  assert.equal(q.ack('p1', first.id), true);
  assert.equal(q.isSending('p1'), false);
  assert.equal(q.list('p1').length, 1);
  assert.equal(q.list('p1')[0].id, second.id);

  q.clear('p1');
  assert.equal(q.list('p1').length, 0);
});

test('createPromptQueue: 전송 실패(fail) 시 항목을 유지하고 일시정지한다', async () => {
  const { createPromptQueue } = await load();
  const q = createPromptQueue();
  const item = q.enqueue('p1', { text: '보내기 실패 테스트' });
  const disp = q.nextReady('p1', 'done');
  assert.equal(disp.action, 'dispatch');
  assert.equal(disp.item.id, item.id);

  q.fail('p1', item.id, { pause: true });
  assert.equal(q.isSending('p1'), false);
  assert.equal(q.isPaused('p1'), true);
  assert.equal(q.list('p1').length, 1, '실패해도 원문 항목이 그대로 남는다');
  assert.equal(q.list('p1')[0].text, '보내기 실패 테스트');

  // 재개 후 다시 전송 가능
  q.setPaused('p1', false);
  const retry = q.nextReady('p1', 'done');
  assert.equal(retry.action, 'dispatch');
  assert.equal(retry.item.id, item.id);
  assert.equal(q.ack('p1', item.id), true);
  assert.equal(q.list('p1').length, 0);
});

test('queueOwnerForPane: 작업 세션 패인은 turns-queue만, 일반 패인은 composer만 전송한다', async () => {
  const { queueOwnerForPane } = await load();
  assert.equal(queueOwnerForPane({ id: 'p1', tab: { task: { id: 'task-1' } } }), 'turns-queue');
  assert.equal(queueOwnerForPane({ id: 'p2', tab: { task: null } }), 'composer');
  assert.equal(queueOwnerForPane({ id: 'p3' }), 'composer');
});

test('대기열은 상태 신호(OSC 7501)만으로 안 완료·유휴에는 다음 요청을 보내지 않는다', async () => {
  const { sendingState } = await import('../renderer/core/composer-queue.mjs');
  assert.equal(sendingState('done', null), 'done');
  assert.equal(sendingState('done', { evidence: 'hook', hook: true }), 'done');
  // 훅이나 입력이 알려 주는 실행: 그 알림이 올 때까지 기다린다.
  assert.equal(sendingState('done', { evidence: 'osc', hook: true }), 'working');
  assert.equal(sendingState('waiting', { evidence: 'osc', hook: false, turn: { source: 'input' } }), 'working');
  // 아무 알림도 없는 실행: 신호가 없을 때처럼 화면으로 본다.
  assert.equal(sendingState('done', { evidence: 'osc', hook: false, turn: { source: 'osc' } }, null), 'idle');
  assert.equal(sendingState('done', { evidence: 'osc', hook: false, turn: { source: 'osc' } }, 'working'), 'working');
});

test('고치는 동안 옛 글이 나가지 않고, 순서는 그대로다', async () => {
  const q = (await load()).createPromptQueue();
  const [a, b, c] = ['하나', '둘', '셋'].map(text => q.enqueue('p', { text }));
  assert.equal(q.hold('p', b.id), true);
  assert.equal(q.nextReady('p', 'done').item.id, a.id, '앞의 것은 나간다');
  q.ack('p', a.id);
  assert.equal(q.nextReady('p', 'done').action, 'none', '고치는 것 앞에서 멈춘다. 뒤의 것이 앞지르지 않는다');
  assert.equal(q.replace('p', b.id, { text: '둘 고침' }).text, '둘 고침');
  assert.equal(q.replace('p', b.id, { text: '   ' }), null, '빈 글로 바꾸지 않는다');
  q.hold('p', null);
  assert.deepEqual(q.list('p').map(item => item.text), ['둘 고침', '셋']);
  const next = q.nextReady('p', 'done');
  assert.equal(next.item.text, '둘 고침');
  // 이미 보내는 중이면 고치지도 꺼내지도 못한다.
  assert.deepEqual([q.hold('p', b.id), q.replace('p', b.id, { text: 'x' }), q.take('p', b.id), q.isSending('p', b.id), q.isSending('p', c.id)], [false, null, null, true, false]);
});

test('꺼낸 글은 보내지 못하면 제자리로 돌아온다', async () => {
  const q = (await load()).createPromptQueue();
  const [a, b] = ['하나', '둘', '셋'].map(text => q.enqueue('p', { text, attachments: ['a.js'] }));
  const taken = q.take('p', b.id);
  assert.deepEqual([taken.item.text, taken.index, q.list('p').length], ['둘', 1, 2]);
  q.putBack('p', taken);
  assert.deepEqual(q.list('p').map(item => [item.text, item.attachments.length]), [['하나', 1], ['둘', 1], ['셋', 1]]);
  q.putBack('p', taken);
  assert.equal(q.list('p').length, 3, '두 번 돌려놓지 않는다');
  // 그사이 줄이 줄었으면 끝에 둔다. 지운 것을 고치던 표시도 남지 않는다.
  const last = q.take('p', q.list('p')[2].id); q.hold('p', a.id); q.remove('p', a.id); q.remove('p', b.id); q.putBack('p', last);
  assert.equal(q.nextReady('p', 'idle').item.text, '셋');
  assert.equal(q.take('p', '없음'), null);
});
