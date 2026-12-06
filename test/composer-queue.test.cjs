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

test('createPromptQueue: working 중 대기열 적재 → waiting/failed 일시정지 → done 자동 전송', async () => {
  const { createPromptQueue } = await load();
  const q = createPromptQueue();
  const first = q.enqueue('p1', { text: '1단계 구현' });
  q.enqueue('p1', { text: '2단계 테스트' });
  assert.equal(q.list('p1').length, 2);

  // 작업 중이면 전송하지 않음
  assert.deepEqual(q.nextReady('p1', 'working'), { action: 'none' });

  // 권한 대기(waiting) 시 자동 일시정지
  assert.deepEqual(q.nextReady('p1', 'waiting'), { action: 'paused', reason: 'waiting' });
  assert.equal(q.isPaused('p1'), true);
  assert.deepEqual(q.nextReady('p1', 'done'), { action: 'none' }, '일시정지 상태에서는 자동 전송 안 함');

  // 재개 후 done 시 첫 항목 자동 꺼냄
  q.setPaused('p1', false);
  const disp = q.nextReady('p1', 'done');
  assert.equal(disp.action, 'dispatch');
  assert.equal(disp.item.id, first.id);
  assert.equal(q.list('p1').length, 1);

  q.clear('p1');
  assert.equal(q.list('p1').length, 0);
});
