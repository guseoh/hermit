// Phase 4 전달 확인(renderer/agents/deliveries.mjs)과 동적 위임 글(renderer/agents/delegate.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = name => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'agents', name)).href);

test('전달 → 확인됨(전달 뒤 시작한 턴) → 실행됨, 전달 전의 턴·다른 터미널은 세지 않는다', async () => {
  const { createDelivery, advance, describe, forTask, trim } = await load('deliveries.mjs');
  const at = 1_000_000;
  const sent = createDelivery({ id: 'd1', kind: 'handoff', label: 'Codex', toTaskId: 'T2', toPaneId: 'p2', fromTaskId: 'T1', at });
  assert.equal(sent.state, 'sent');
  assert.equal(advance(sent, { paneId: 'p9', status: 'working', turnStartedAt: at + 5000 }, 'T9'), sent, '다른 터미널');
  assert.equal(advance(sent, { paneId: 'p2', status: 'working', turnStartedAt: at - 60000 }, 'T2'), sent, '전달 전에 시작한 턴');
  assert.equal(advance(sent, { paneId: 'p2', status: 'done', turnStartedAt: null }, 'T2'), sent, '확인 전의 끝남은 세지 않는다');
  const accepted = advance(sent, { paneId: 'p2', status: 'working', turnStartedAt: at + 3000 }, 'T2');
  assert.deepEqual([accepted.state, accepted.acceptedAt], ['accepted', at + 3000]);
  assert.equal(advance(accepted, { paneId: 'p2', status: 'waiting', turnStartedAt: at + 3000 }, 'T2'), accepted, '입력 대기는 그대로');
  const done = advance(accepted, { paneId: 'px', status: 'done', turnStartedAt: null }, 'T2', at + 9000);
  assert.deepEqual([done.state, done.doneAt], ['done', at + 9000], '재시작 뒤처럼 터미널 ID가 달라도 작업 ID로 맞춘다');
  assert.equal(advance(done, { paneId: 'p2', status: 'working', turnStartedAt: at + 20000 }, 'T2'), done, '끝난 전달은 그대로');
  const failed = advance(accepted, { paneId: 'p2', status: 'failed' }, 'T2', at + 9000);
  assert.equal(failed.state, 'failed');
  assert.equal(describe(done, at + 9000 + 120000), '인계 · Codex · 실행됨 · 2분 전');
  const other = createDelivery({ id: 'd2', kind: 'return', toTaskId: 'T1', fromTaskId: 'T3', at: at + 1 });
  assert.deepEqual(forTask([sent, other], 'T1').map(item => item.id), ['d2', 'd1'], '받은 것·보낸 것, 최근 것이 앞');
  assert.deepEqual(trim([1, 2, 3, 4], 2), [3, 4]);
});

test('위임 첫 요청은 계약 칸과 끝낼 때 인계 형식을 담고, 결과 반환은 답의 인계 칸을 옮긴다', async () => {
  const { delegatePrompt, returnMessage } = await load('delegate.mjs');
  const { buildContract } = await load('handoff-contract.mjs');
  const prompt = delegatePrompt({ goal: '변경을 리뷰', files: '', constraints: '코드는 고치지 말 것', verify: 'npm test' }, { name: '구현', provider: 'Codex', cwd: 'C:\\repo' });
  assert.match(prompt, /^# 위임받은 작업/);
  assert.match(prompt, /## 목표\n변경을 리뷰/);
  assert.doesNotMatch(prompt, /## 대상 파일/, '빈 칸은 생략');
  assert.match(prompt, /## 제약\n코드는 고치지 말 것/);
  assert.match(prompt, /### 검증 결과/, '끝낼 때 인계 형식 요청');
  const contract = buildContract({ answer: '리뷰했습니다.\n## 목표\n변경 리뷰\n## 검증 결과\nnpm test 통과\n## 주의\nworkspace.js 1600줄 근처', files: ['a.js'] });
  const message = returnMessage(contract, { name: '구현 · 위임 Claude', provider: 'Claude Code' });
  assert.match(message, /^# 위임 결과: 구현 · 위임 Claude\(Claude Code\)/);
  assert.match(message, /## 검증 결과\nnpm test 통과/);
  assert.match(message, /## 바꾼 파일\n- a\.js/);
  const loose = returnMessage(buildContract({ answer: '형식 없이 쓴 답' }), { name: 'x' });
  assert.match(loose, /## 진행 요약\n형식 없이 쓴 답/);
});

test('T02: 임시 실행이 실제 실행 ID로 이어지면 전달 확인도 같은 실행으로 따라간다', async () => {
  const { createDelivery, advance } = await load('deliveries.mjs');
  const at = 2_000_000;
  const sent = { ...createDelivery({ id: 'd9', kind: 'handoff', toTaskId: 'T2', toPaneId: 'p2', at }), executionId: 'temp-run' };
  const relinked = advance(sent, { id: 'real-run', previousId: 'temp-run', paneId: 'p2', status: 'working', turnStartedAt: at + 50, turnId: 'real-run:t1' }, 'T2', at + 60);
  assert.equal(relinked.executionId, 'real-run');
  assert.equal(relinked.state, 'accepted');
  assert.equal(relinked.turnId, 'real-run:t1');
  const other = advance(sent, { id: 'other-run', previousId: 'something-else', paneId: 'p2', status: 'working', turnStartedAt: at + 50 }, 'T2', at + 60);
  assert.equal(other, sent, '다른 실행은 따라가지 않는다');
});

test('상태 신호(OSC 7501)만으로는 전달을 확인하거나 끝내지 않는다', async () => {
  const { createDelivery, advance } = await load('deliveries.mjs');
  const at = 1_000_000;
  const sent = createDelivery({ id: 'd1', kind: 'handoff', toTaskId: 'T2', toPaneId: 'p2', at });
  const run = { paneId: 'p2', status: 'working', turnStartedAt: at + 100, evidence: 'osc' };
  assert.equal(advance(sent, run, 'T2'), sent);
  const accepted = advance(sent, { ...run, evidence: 'hook' }, 'T2');
  assert.equal(accepted.state, 'accepted');
  assert.equal(advance(accepted, { ...run, status: 'done' }, 'T2'), accepted);
  assert.equal(advance(accepted, { ...run, status: 'done', evidence: 'hook' }, 'T2').state, 'done');
});
