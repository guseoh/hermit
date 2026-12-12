// T03: 작업 큐 권위 기록(main/queue-store.cjs)과 복원 선택(restoreQueue), 예약 전송 취소.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createQueueStore } = require('../main/queue-store.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-queue-'));
const state = (revision, queues = {}, extra = {}) => ({ version: 2, revision, queues, paused: [], holds: [], pending: [], ...extra });
const item = (id, text) => ({ queueItemId: id, text });

test('권위 기록: 버전 순서대로만 쓰고, 교체가 끝난 뒤 다시 읽으면 같은 내용이다', () => {
  const dir = temp();
  const file = path.join(dir, 'runs', 'handoffs-v2.json');
  const store = createQueueStore(file);
  assert.deepEqual(store.load(), { ok: true, state: null });
  assert.equal(store.save(state(1, { a: [item('q1', '같은 문장'), item('q2', '같은 문장')] }), null).ok, true);
  assert.equal(store.save(state(2, { a: [item('q2', '같은 문장')] }), 1).ok, true);
  assert.deepEqual(store.save(state(3), 1), { ok: false, error: 'conflict', revision: 2 }, '예상 버전이 다르면 쓰지 않는다');
  assert.equal(store.save(state(2), 2).error, 'conflict', '버전은 오르기만 한다');
  const reread = createQueueStore(file).load();
  assert.equal(reread.state.revision, 2);
  assert.deepEqual(reread.state.queues.a.map(row => row.queueItemId), ['q2']);
  assert.equal(fs.readdirSync(path.dirname(file)).filter(name => name.endsWith('.tmp')).length, 0, '임시 파일이 남지 않는다');
});

test('권위 기록: 형식 오류·중복 ID·용량 초과는 거절하고 기존 파일을 지킨다', () => {
  const file = path.join(temp(), 'handoffs-v2.json');
  const store = createQueueStore(file);
  store.save(state(1, { a: [item('q1', 'x')] }), null);
  assert.equal(store.save(state(2, { a: [item('q1', 'x'), item('q1', 'y')] }), 1).error, 'invalid');
  assert.equal(store.save(state(2, { a: Array.from({ length: 21 }, (_, i) => item('q' + i, 'x')) }), 1).error, 'invalid');
  assert.equal(store.save({ version: 1 }, 1).error, 'invalid');
  assert.equal(createQueueStore(file).load().state.revision, 1);
});

test('권위 기록: 손상된 파일은 덮어쓰지 않고 옆에 보존한다', () => {
  const dir = temp();
  const file = path.join(dir, 'handoffs-v2.json');
  fs.writeFileSync(file, '{ broken');
  const result = createQueueStore(file, { now: () => 42 }).load();
  assert.equal(result.ok, false);
  assert.equal(result.error, 'corrupt');
  assert.ok(fs.existsSync(path.join(dir, 'handoffs-v2.json.corrupt-42')));
  assert.equal(fs.readFileSync(path.join(dir, 'handoffs-v2.json.corrupt-42'), 'utf8'), '{ broken');
});

test('복원: 권위 기록과 localStorage 사본 중 높은 버전, 재시작 시 보류·발송 중은 멈춤, 손상 시 모두 멈춤', async () => {
  global.window = global.window ?? {};
  global.document = global.document ?? new EventTarget();
  const { restoreQueue, queueV2Key } = await import('../renderer/agents/turns-queue.mjs?restore');
  const local = state(3, { a: [item('q1', 'old')] });
  const storage = { getItem: key => (key === queueV2Key ? JSON.stringify(local) : null) };
  // 강제 종료로 localStorage가 늦은 경우: 메인 기록(5)이 이긴다.
  const durable = { ok: true, state: state(5, { a: [item('q1', 'old'), item('q2', 'new')] }, { pending: ['a'], holds: [['b', { from: 'c', held: [] }]] }) };
  const fromDurable = restoreQueue(storage, durable);
  assert.equal(fromDurable.source, 'durable');
  assert.deepEqual(fromDurable.queues.a.map(row => row.text), ['old', 'new']);
  assert.deepEqual(fromDurable.paused.sort(), ['a', 'c'], '발송 중(a)·인계 원본(c)은 다시 보내지 않고 멈춘다');
  assert.deepEqual(fromDurable.holds, []);
  // 메인 기록이 더 오래되면 사본.
  assert.equal(restoreQueue(storage, { ok: true, state: state(1) }).source, 'local');
  // 손상: 사본을 쓰되 모든 대기열을 멈춘다.
  const recovered = restoreQueue(storage, { ok: false, error: 'corrupt' });
  assert.equal(recovered.recovered, 'corrupt');
  assert.deepEqual(recovered.paused, ['a']);
});

test('인계가 시작되면 완료 뒤 예약된 자동 전송은 붙여 넣지 않고 취소된다(대기열은 원본에 남는다)', async () => {
  const db = new Map();
  global.window = {};
  global.document = new EventTarget();
  Object.defineProperty(global, 'localStorage', { configurable: true, value: { getItem: k => db.get(k), removeItem: k => db.delete(k), setItem: (k, v) => db.set(k, v) } });
  const saved = [];
  window.workbench = {
    queueLoad: () => ({ ok: true, state: null }),
    queueSave: (state, expected) => { saved.push([state.revision, expected]); return { ok: true, revision: state.revision }; }
  };
  await import('../renderer/agents/turns-queue.mjs?scheduled');
  const q = window.hermitAgentTurns;
  assert.ok(q.enqueuePrompt('src', '같은 문장'));
  assert.ok(q.enqueuePrompt('src', '같은 문장'));
  let pasted = 0;
  window.ptyBridge = { pasteToActiveTerminal: async () => { pasted++; return true; } };
  const pane = { running: true, runId: 'run-1', agentState: 'running', tab: {} };
  assert.equal(q.dispatchNext({ id: 'src', name: 'A' }, pane, 30), true);
  assert.equal(q.isScheduled('src'), true);
  assert.ok(q.reserveTransfer('src', 'dst'), '예약만 된 전송은 인계를 막지 않는다');
  assert.equal(q.isScheduled('src'), false);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(pasted, 0, '예약된 타이머가 보류 항목을 소비하지 않는다');
  assert.deepEqual(q.getQueue('src'), ['같은 문장', '같은 문장']);
  assert.equal(q.finishTransfer('dst', null), true, '수신 불명');
  assert.deepEqual(q.getQueue('src'), ['같은 문장', '같은 문장'], '수신 불명이면 원본에 남는다');
  assert.equal(q.isPaused('src'), true);
  assert.deepEqual(q.getQueue('dst'), []);
  // 권위 기록은 매 커밋마다 직전 성공 버전을 예상값으로 보낸다.
  for (let i = 1; i < saved.length; i++) assert.equal(saved[i][1], saved[i - 1][0]);
  // 메인 기록 실패 → 커밋 거절, 메모리 목록도 이전 상태.
  window.workbench.queueSave = () => ({ ok: false, error: 'write-failed' });
  assert.equal(q.enqueuePrompt('src', '세 번째'), false);
  assert.deepEqual(q.getQueue('src'), ['같은 문장', '같은 문장']);
});
