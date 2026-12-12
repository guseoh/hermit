// T03: 작업 큐 강제 종료·재시작 복구. 커밋 직후 앱을 강제로 끝내도(localStorage 쓰기 전일 수 있음)
// 메인 권위 기록(userData/runs/handoffs-v2.json)에서 같은 항목 ID·순서로 돌아오고, 인계 보류 중이던 원본은 멈춘 채로 남는다.
module.exports = async ({ evaluate, waitFor, assert, fs, path, profile, restart }) => {
  const A = 'a0000003-0000-4000-8000-00000000000a', B = 'b0000003-0000-4000-8000-00000000000b', C = 'c0000003-0000-4000-8000-00000000000c'; // 고정 작업과 겹치지 않는 ID
  const before = await evaluate(`(() => {
    const q = window.hermitAgentTurns;
    q.enqueuePrompt(${JSON.stringify(A)}, '같은 문장');
    q.enqueuePrompt(${JSON.stringify(A)}, '같은 문장');
    q.enqueuePrompt(${JSON.stringify(C)}, '보류 없는 항목');
    if (!q.reserveTransfer(${JSON.stringify(A)}, ${JSON.stringify(B)})) return null;
    return q.snapshotForTest();
  })()`);
  assert.ok(before, '인계 보류');
  assert.deepEqual(before.holds, [B]);
  const ids = before.queues[A].map(item => item.queueItemId);
  assert.equal(new Set(ids).size, 2, '같은 문장 두 건은 서로 다른 항목');
  const file = path.join(profile, 'runs', 'handoffs-v2.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).revision, before.revision, '응답 전에 디스크에 기록됨');

  await restart(); // 강제 종료(프로세스 종료) 후 같은 프로필로 다시 시작
  await waitFor(() => evaluate('!!window.hermitAgentTurns'), 'queue module after restart', 30000);
  const after = await evaluate('window.hermitAgentTurns.snapshotForTest()');
  assert.deepEqual(after.queues[A].map(item => item.queueItemId), ids, '같은 항목 ID·순서');
  assert.deepEqual(after.queues[C].map(item => item.text), ['보류 없는 항목']);
  assert.deepEqual(after.holds, [], '재시작은 보류를 확정하지 않는다');
  assert.equal(after.queues[B], undefined, '대상으로 옮겨지지 않음(중복 0)');
  assert.ok(after.paused.includes(A), '인계 중이던 원본은 멈춤(미확인 자동 전송 0)');
  assert.equal(after.paused.includes(C), false, '관계없는 대기열은 그대로');
  assert.ok(after.revision > before.revision);
  // 정리: 다음 시나리오에 남기지 않는다.
  await evaluate(`[${JSON.stringify(A)}, ${JSON.stringify(C)}].every(id => window.hermitAgentTurns.clearQueue(id))`);
};
