// 실행 기록 저장소(main/runs.cjs) 테스트: 실행 구별, 중복·늦은 이벤트, 유휴 알림, 저장·복원, 보존 상한.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRunStore, limits } = require('../main/runs.cjs');

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];

function store(options = {}) {
  let clock = 1000;
  let serial = 0;
  const changes = [];
  const value = createRunStore({
    now: () => clock,
    newId: () => '00000000-0000-4000-8000-' + String(++serial).padStart(12, '0'),
    onChange: (run, change) => changes.push([run.id, change.kind, change.from, change.to]),
    ...options
  });
  return { value, changes, tick: ms => { clock += ms; } };
}

test('같은 폴더에서 다른 패널의 두 실행은 따로 갱신된다', () => {
  const { value } = store();
  const first = value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', cwd: 'C:\\csforge', runId: ids[0] }).run;
  const second = value.report({ kind: 'run-start', paneId: 'p2', agent: 'claude', cwd: 'C:\\csforge', runId: ids[1] }).run;
  assert.notEqual(first.id, second.id);
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  value.report({ kind: 'turn-wait', paneId: 'p2', source: 'hook' });
  assert.equal(value.get(ids[0]).status, 'working');
  assert.equal(value.get(ids[1]).status, 'waiting');
  assert.equal(value.get(ids[0]).hook, true);
});

test('같은 상태의 이벤트가 곧바로 다시 오면 바꾸지 않는다(중복 알림 없음)', () => {
  const { value, changes, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'codex' });
  value.report({ kind: 'turn-done', paneId: 'p1' });
  tick(300);
  const again = value.report({ kind: 'turn-done', paneId: 'p1' });
  assert.equal(again.change.changed, false);
  assert.equal(changes.filter(change => change[3] === 'done').length, 1);
});

test('작업 중 신호 없이 늦게 다시 온 완료는 다음 턴의 결과다(Codex)', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'codex' });
  const first = value.report({ kind: 'turn-done', paneId: 'p1' });
  value.seen(first.run.id);
  tick(30000);
  const next = value.report({ kind: 'turn-done', paneId: 'p1' });
  assert.equal(next.change.changed, true);
  assert.equal(next.run.unseen, true);
});

test('끝난 실행에 늦게 온 이벤트는 버리고 새 실행을 바꾸지 않는다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  value.report({ kind: 'run-end', paneId: 'p1', exitCode: 0 });
  tick(10000);
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[1] });
  assert.equal(value.report({ kind: 'turn-done', runId: ids[0], source: 'hook' }), null);
  assert.equal(value.get(ids[0]).status, 'ended');
  assert.equal(value.get(ids[1]).status, 'running');
});

test('같은 패널에서 새 실행이 시작되면 이전 실행을 끝낸다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  tick(10000);
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'codex', runId: ids[1] });
  assert.equal(value.get(ids[0]).status, 'ended');
  assert.equal(value.get(ids[0]).endReason, 'replaced');
  assert.equal(value.activeForPane('p1').id, ids[1]);
});

test('실행 ID 없이 곧바로 다시 온 시작 신호는 같은 실행으로 본다', () => {
  const { value, tick } = store();
  const first = value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude' }).run;
  tick(200);
  const second = value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude' });
  assert.equal(second.run.id, first.id);
  assert.equal(second.change.changed, false);
});

test('완료 뒤 입력 대기(유휴 알림)는 완료를 덮지 않고, 작업 중의 입력 대기는 반영한다', () => {
  const { value } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude' });
  value.report({ kind: 'turn-start', paneId: 'p1' });
  value.report({ kind: 'turn-wait', paneId: 'p1' });
  assert.equal(value.activeForPane('p1').status, 'waiting');
  value.report({ kind: 'turn-done', paneId: 'p1' });
  const idle = value.report({ kind: 'turn-wait', paneId: 'p1' });
  assert.equal(idle.change.changed, false);
  assert.equal(value.activeForPane('p1').status, 'done');
});

test('턴 시작 시각은 입력 대기 동안 유지되고, 완료·실패는 확인 필요로 남는다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude' });
  value.report({ kind: 'turn-start', paneId: 'p1' });
  const started = value.activeForPane('p1').turnStartedAt;
  tick(3000);
  value.report({ kind: 'turn-wait', paneId: 'p1' });
  assert.equal(value.activeForPane('p1').turnStartedAt, started);
  const failed = value.report({ kind: 'turn-fail', paneId: 'p1', event: 'agy-quota' });
  assert.equal(failed.run.unseen, true);
  assert.equal(failed.change.event, 'agy-quota');
  assert.equal(value.seen(failed.run.id), true);
  assert.equal(value.get(failed.run.id).unseen, false);
  value.report({ kind: 'turn-start', paneId: 'p1' });
  assert.equal(value.activeForPane('p1').unseen, false);
});

test('시작 신호보다 훅이 먼저 오면 그 패널에 실행을 연다', () => {
  const { value, changes } = store();
  const result = value.report({ kind: 'turn-start', paneId: 'p1', agent: 'claude', runId: ids[2], source: 'hook' });
  assert.equal(result.run.id, ids[2]);
  assert.equal(result.run.status, 'working');
  assert.deepEqual(changes.map(change => change[1]), ['run-start', 'turn-start']);
  const start = value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[2], taskId: 'task-1' });
  assert.equal(start.change.changed, false);
  assert.equal(value.get(ids[2]).taskId, 'task-1');
});

test('실행 실패(CLI 없음)와 패널 종료는 실행을 끝낸다', () => {
  const { value } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'agy', runId: ids[0] });
  value.report({ kind: 'run-missing', paneId: 'p1' });
  assert.equal(value.get(ids[0]).endReason, 'missing');
  value.report({ kind: 'run-start', paneId: 'p2', agent: 'codex', runId: ids[1] });
  value.endPane('p2', 1);
  assert.deepEqual([value.get(ids[1]).status, value.get(ids[1]).exitCode, value.get(ids[1]).endReason], ['ended', 1, 'pane-exited']);
  assert.equal(value.endPane('p2', 0), null);
});

test('잘못된 입력은 버린다', () => {
  const { value } = store();
  assert.equal(value.report({ kind: 'bogus', paneId: 'p1' }), null);
  assert.equal(value.report({ kind: 'turn-done' }), null);
  const run = value.report({ kind: 'run-start', paneId: 'p1', agent: 'unknown-cli', cwd: 'a\nb', session: 'x' }).run;
  assert.equal(run.agent, 'custom');
  assert.equal(run.cwd, null);
  value.report({ kind: 'turn-start', paneId: 'p1', session: 'not-a-uuid' });
  assert.equal(value.activeForPane('p1').session, null);
});

test('다시 켜면 이전 Hermit 터미널 실행은 끝났고, 외부 셸 실행은 상태 미확인이다', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-runs-')), 'runs', 'runs.json');
  const before = store({ file }).value;
  before.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  before.report({ kind: 'turn-start', paneId: 'p1' });
  before.report({ kind: 'run-start', paneId: 'p2', agent: 'codex', runId: ids[1], source: 'shell', shellPid: 4242 });
  before.save();
  const after = store({ file }).value;
  assert.equal(after.load(), 2);
  assert.deepEqual([after.get(ids[0]).status, after.get(ids[0]).endReason, after.get(ids[0]).turnStartedAt], ['ended', 'app-restart', null]);
  assert.deepEqual([after.get(ids[1]).status, after.get(ids[1]).shellPid, after.get(ids[1]).paneId], ['unknown', 4242, null]);
  assert.equal(after.activeForPane('p1'), null, '이전 세션의 패널 ID는 다시 쓰지 않는다');
});

test('깨졌거나 버전이 다른 파일은 무시한다', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-runs-'));
  const file = path.join(directory, 'runs.json');
  fs.writeFileSync(file, '{broken');
  assert.equal(store({ file }).value.load(), 0);
  fs.writeFileSync(file, JSON.stringify({ version: 99, runs: [] }));
  assert.equal(store({ file }).value.load(), 0);
});

test('끝난 실행은 작업별 상한과 작업 없는 실행의 보존 기간까지만 남긴다', () => {
  const { value, tick } = store();
  for (let index = 0; index < limits.perTask + 5; index++) {
    value.report({ kind: 'run-start', paneId: 'p' + index, agent: 'claude', taskId: 'task-1' });
    value.endPane('p' + index, 0);
    tick(10);
  }
  value.report({ kind: 'run-start', paneId: 'shell', agent: 'codex' });
  value.endPane('shell', 0);
  value.report({ kind: 'run-start', paneId: 'live', agent: 'codex' });
  tick(limits.taskless + 1);
  value.prune();
  const left = value.list();
  assert.equal(left.filter(run => run.taskId === 'task-1').length, limits.perTask);
  assert.equal(left.some(run => run.paneId === 'shell'), false, '7일 지난 작업 없는 실행은 지운다');
  assert.equal(left.some(run => run.paneId === 'live'), true, '돌고 있는 실행은 지우지 않는다');
});

test('같은 실패라도 다른 이벤트(agy-error 뒤 agy-quota)는 새 변화로 알린다', () => {
  const { value } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'agy' });
  value.report({ kind: 'turn-fail', paneId: 'p1', event: 'agy-error' });
  const quota = value.report({ kind: 'turn-fail', paneId: 'p1', event: 'agy-quota' });
  assert.equal(quota.change.changed, true);
  assert.equal(quota.change.event, 'agy-quota');
  assert.equal(value.report({ kind: 'turn-fail', paneId: 'p1', event: 'agy-quota' }).change.changed, false);
});

test('U0: turn-idle은 working·waiting에서만 running으로 돌리고 done·failed 뒤에는 무시한다', () => {
  const { value } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude' });
  value.report({ kind: 'turn-start', paneId: 'p1', source: 'hook' });
  const idle = value.report({ kind: 'turn-idle', paneId: 'p1', event: 'claude-notification', source: 'hook' });
  assert.equal(idle.change.changed, true);
  assert.equal(idle.run.status, 'running');
  assert.equal(idle.run.turnStartedAt, null);
  assert.equal(idle.run.unseen, false);

  value.report({ kind: 'turn-done', paneId: 'p1', source: 'hook' });
  assert.equal(value.activeForPane('p1').unseen, true);
  const afterDone = value.report({ kind: 'turn-idle', paneId: 'p1', event: 'claude-notification', source: 'hook' });
  assert.equal(afterDone.change.changed, false);
  assert.equal(afterDone.run.status, 'done');
  assert.equal(afterDone.run.unseen, true);

  value.report({ kind: 'turn-fail', paneId: 'p1', source: 'hook' });
  const afterFail = value.report({ kind: 'turn-idle', paneId: 'p1', event: 'claude-notification', source: 'hook' });
  assert.equal(afterFail.change.changed, false);
  assert.equal(afterFail.run.status, 'failed');
});

test('U0: waiting에 들어갈 때마다 waitSeq가 오르고, 벗어나면 waitKind·waitDetail이 지워진다', () => {
  const { value } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude' });
  value.report({ kind: 'turn-start', paneId: 'p1', source: 'hook' });

  const w1 = value.report({ kind: 'turn-wait', paneId: 'p1', source: 'hook', waitKind: 'permission', waitDetail: 'Allow Bash?' });
  assert.equal(w1.run.waitSeq, 1);
  assert.equal(w1.run.waitKind, 'permission');
  assert.equal(w1.run.waitDetail, 'Allow Bash?');

  const resumed = value.report({ kind: 'turn-start', paneId: 'p1', source: 'input' });
  assert.equal(resumed.run.status, 'working');
  assert.equal(resumed.run.waitSeq, 1);
  assert.equal(resumed.run.waitKind, null);
  assert.equal(resumed.run.waitDetail, null);

  const w2 = value.report({ kind: 'turn-wait', paneId: 'p1', source: 'hook', waitKind: 'other', waitDetail: 'Auth' });
  assert.equal(w2.run.waitSeq, 2);
  assert.equal(w2.run.waitKind, 'other');

  const idled = value.report({ kind: 'turn-idle', paneId: 'p1', source: 'hook' });
  assert.equal(idled.run.status, 'running');
  assert.equal(idled.run.waitKind, null);
  assert.equal(idled.run.waitDetail, null);
});

// ── T02: 실행·턴·대상 식별 ──
test('T02: 턴마다 turnId가 새로 나고, 실행 상태와 별개로 턴 기록이 남는다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  const first = value.get(ids[0]).turn;
  assert.equal(first.turnId, ids[0] + ':t1');
  assert.equal(value.get(ids[0]).turnId, first.turnId, '기존 turnId 필드는 현재 턴');
  tick(100);
  value.report({ kind: 'turn-wait', runId: ids[0], source: 'hook', waitKind: 'permission' });
  assert.equal(value.get(ids[0]).turn.turnId, first.turnId, '입력 대기는 같은 턴');
  tick(100);
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  assert.equal(value.get(ids[0]).turn.turnId, first.turnId, '권한 응답 뒤 작업 재개도 같은 턴');
  tick(100);
  value.report({ kind: 'turn-done', runId: ids[0], source: 'hook', event: 'claude-stop' });
  const done = value.get(ids[0]);
  assert.equal(done.status, 'done');
  assert.equal(done.turn.status, 'done');
  assert.deepEqual(done.turns.map(turn => [turn.turnId, turn.status]), [[ids[0] + ':t1', 'done']]);
  tick(3000);
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  assert.equal(value.get(ids[0]).turn.turnId, ids[0] + ':t2');
  assert.equal(value.get(ids[0]).status, 'working', '실행 상태는 그대로 읽힌다');
});

test('턴 기록: 실행마다 최근 60개를 남긴다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  for (let i = 0; i < 62; i++) { tick(3000); value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' }); tick(3000); value.report({ kind: 'turn-done', runId: ids[0], source: 'hook' }); }
  assert.deepEqual([value.get(ids[0]).turns.length, value.get(ids[0]).turnCount], [60, 62]);
});

test('T02: 끝 신호만 오는 턴(Codex)도 턴 ID를 받고, 늦게 다시 온 완료는 다음 턴이다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'codex', runId: ids[0] });
  value.report({ kind: 'turn-done', runId: ids[0], source: 'hook', event: 'codex-turn' });
  assert.deepEqual(value.get(ids[0]).turns.map(turn => [turn.index, turn.source, turn.status]), [[1, 'implicit', 'done']]);
  tick(500);
  value.report({ kind: 'turn-done', runId: ids[0], source: 'hook', event: 'codex-turn' });
  assert.equal(value.get(ids[0]).turns.length, 1, '2초 안의 같은 완료는 중복');
  tick(3000);
  value.report({ kind: 'turn-start', paneId: 'p1', source: 'input' });
  value.report({ kind: 'turn-done', runId: ids[0], source: 'hook', event: 'codex-turn' });
  assert.deepEqual(value.get(ids[0]).turns.map(turn => [turn.index, turn.source]), [[1, 'implicit'], [2, 'input']]);
});

test('T02: 실행이 끝나면 열린 턴도 닫히고, 같은 패인의 새 실행은 턴 번호를 새로 센다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  tick(100);
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[1] });
  const old = value.get(ids[0]);
  assert.equal(old.status, 'ended');
  assert.equal(old.turn.status, 'cancelled');
  assert.equal(old.turn.reason, 'run-replaced');
  value.report({ kind: 'turn-start', runId: ids[1], source: 'hook' });
  assert.equal(value.get(ids[1]).turn.turnId, ids[1] + ':t1');
  // 이전 실행의 늦은 완료 훅은 새 실행·이전 턴 어느 쪽도 바꾸지 않는다.
  tick(100);
  assert.equal(value.report({ kind: 'turn-done', runId: ids[0], source: 'hook' }), null);
  assert.equal(value.get(ids[1]).status, 'working');
  assert.equal(value.get(ids[0]).turn.status, 'cancelled');
  // CLI 없음으로 끝나면 열린 턴은 실패.
  value.report({ kind: 'run-missing', runId: ids[1] });
  assert.equal(value.get(ids[1]).turn.status, 'failed');
});

test('T02: 같은 작업을 다시 실행해도 이전 실행·턴과 섞이지 않는다', () => {
  const { value, tick } = store();
  value.report({ kind: 'run-start', paneId: 'p1', taskId: 'task-a', agent: 'claude', runId: ids[0] });
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  value.report({ kind: 'run-end', runId: ids[0], exitCode: 0 });
  tick(100);
  value.report({ kind: 'run-start', paneId: 'p2', taskId: 'task-a', agent: 'claude', runId: ids[1] });
  value.report({ kind: 'turn-done', paneId: 'p1', source: 'hook' });
  assert.equal(value.get(ids[1]).status, 'running', '다른 패인의 늦은 훅은 새 실행에 붙지 않는다');
  value.report({ kind: 'turn-start', runId: ids[1], turnId: ids[0] + ':t1', source: 'hook' });
  assert.equal(value.get(ids[1]).turn.turnId, ids[1] + ':t1');
  assert.equal(value.report({ kind: 'turn-done', runId: ids[1], turnId: ids[0] + ':t1', source: 'hook' }), null, '다른 실행의 턴 ID로 온 완료는 버린다');
});

test('T02: 실행 ID 없이 먼저 온 훅의 임시 실행을 뒤에 온 실제 시작 신호에 잇는다', () => {
  const changes = [];
  const { value, tick } = store({ onChange: (run, change) => changes.push({ id: run.id, previousId: run.previousId, kind: change.kind, relinked: change.relinked }) });
  value.report({ kind: 'turn-start', paneId: 'p1', agent: 'claude', source: 'hook' });
  const provisional = value.activeForPane('p1');
  assert.equal(provisional.provisional, true);
  tick(800);
  const linked = value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[2] });
  assert.equal(linked.run.id, ids[2]);
  assert.equal(linked.run.previousId, provisional.id);
  assert.equal(linked.run.status, 'working', '훅 상태를 잃지 않는다');
  assert.equal(linked.change.relinked, provisional.id);
  assert.equal(value.get(provisional.id), null, '임시 ID는 남지 않는다');
  assert.equal(value.list().filter(run => run.paneId === 'p1').length, 1);
  value.report({ kind: 'turn-done', runId: ids[2], source: 'hook' });
  assert.equal(value.get(ids[2]).turns.length, 1);
  // 30초가 지난 임시 실행은 잇지 않고 새 실행으로 바꾼다.
  value.report({ kind: 'turn-start', paneId: 'p9', agent: 'claude', source: 'hook' });
  tick(31000);
  value.report({ kind: 'run-start', paneId: 'p9', agent: 'claude', runId: ids[1] });
  assert.equal(value.get(ids[1]).previousId, undefined);
  assert.ok(changes.some(change => change.relinked === provisional.id));
});

test('T02: run-update 값은 기존 소비자가 읽는 필드를 모두 유지한다', () => {
  const seen = [];
  const { value } = store({ onChange: run => seen.push(run) });
  value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', taskId: 'task-a', runId: ids[0] });
  value.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  const run = seen.at(-1);
  for (const key of ['id', 'executionId', 'source', 'paneId', 'taskId', 'agent', 'status', 'startedAt', 'turnStartedAt', 'turnId', 'seq', 'hook', 'unseen', 'waitSeq']) assert.ok(key in run, key);
  assert.equal(run.executionId, run.id);
  assert.equal(run.turnId, run.turn.turnId);
});

// ── 상태 신호(OSC 7501). 터미널에 찍히는 글이라 누구나 흉내 낼 수 있다: 화면에만 쓰고, 훅이 말한 것을 바꾸지 않는다. ──
function signalled(options = {}) {
  const timers = [];
  const made = store({ setTimer: (fn, ms) => { const timer = { fn, ms, live: true }; timers.push(timer); return timer; }, clearTimer: timer => { timer.live = false; }, ...options });
  const app = { claude: 'claude-code', codex: 'codex', agy: 'antigravity' };
  return { ...made, timers,
    start: (agent = 'claude', paneId = 'p1') => made.value.report({ kind: 'run-start', paneId, agent }).run,
    say: (state, kind = null, agent = 'claude', paneId = 'p1') => made.value.signal(paneId, { state, kind, app: app[agent] ?? agent }),
    hook: (kind, extra = {}) => made.value.report({ kind, paneId: 'p1', source: 'hook', event: 'claude-hook', ...extra }),
    fire: () => { for (const timer of timers.splice(0)) if (timer.live) timer.fn(); },
    run: () => made.value.activeForPane('p1') };
}

test('신호: 상태마다 실행에 반영하고 근거를 남긴다', () => {
  const s = signalled();
  s.start();
  assert.equal(s.run().evidence, null);
  s.say('working');
  assert.deepEqual([s.run().status, s.run().evidence, s.run().turnCount], ['working', 'osc', 1]);
  for (const kind of ['permission', 'question', 'auth']) { s.say('blocked', kind); assert.deepEqual([s.run().status, s.run().waitKind], ['waiting', kind]); }
  assert.equal(s.run().waitSeq, 3, '까닭이 바뀌면 다른 기다림이다');
  s.say('working');
  assert.equal(s.run().turnCount, 1, '답한 뒤에는 같은 턴이 이어진다');
  s.say('done');
  assert.deepEqual([s.run().status, s.run().unseen], ['done', true]);
  s.say('working'); s.say('error');
  assert.equal(s.run().status, 'failed');
  s.say('working'); s.say('idle');
  assert.equal(s.run().status, 'running');
  assert.equal(s.run().hook, false, '신호를 훅으로 치지 않는다');
});

test('신호 규칙 1: 실행을 새로 열지 않고, 30초 안에 시작된 실행에만 반영한다', () => {
  const s = signalled();
  assert.equal(s.say('working'), null);
  assert.equal(s.value.list().length, 0);
  s.tick(20000);
  s.start();
  assert.equal(s.run().status, 'working');

  const late = signalled();
  late.say('working');
  late.tick(30001);
  late.start();
  assert.equal(late.run().status, 'running');

  // 시작하기 전에 온 완료는 이 실행의 결과가 아니다.
  const before = signalled();
  before.say('done');
  before.start();
  assert.equal(before.run().status, 'running');

  // 앞 실행이 이미 받은 신호를 다음 실행에 옮기지 않는다.
  const next = signalled();
  next.start();
  next.say('working');
  next.value.report({ kind: 'run-end', paneId: 'p1', exitCode: 0 });
  next.start();
  assert.equal(next.run().status, 'running');
});

test('신호 규칙 2: 다른 프로그램이 보냈거나 이름이 없으면 버린다', () => {
  const s = signalled();
  s.start('claude');
  s.say('working', null, 'codex');
  s.say('working', null, 'vim');
  s.value.signal('p1', { state: 'working', kind: null, app: null });
  assert.deepEqual([s.run().status, s.run().evidence], ['running', null]);
});

test('신호 규칙 4: 신호와 훅이 같은 완료를 알리면 한 번만 센다', () => {
  const s = signalled();
  s.start('codex');
  s.say('working', null, 'codex');
  s.say('done', null, 'codex');
  s.value.seen(s.run().id);
  s.tick(5000);
  const confirmed = s.hook('turn-done', { event: 'codex-turn' });
  assert.deepEqual([confirmed.change.changed, confirmed.change.confirmed], [false, true]);
  assert.deepEqual([s.run().turnCount, s.run().turns.length, s.run().evidence, s.run().unseen], [1, 1, 'hook', false]);
  s.tick(5000);
  assert.equal(s.hook('turn-done', { event: 'codex-turn' }).change.changed, true, '그 뒤의 완료는 다음 턴이다');

  // 훅이 먼저 와도 같다. (Codex는 다르다: 도는 중에 온 끝 훅은 제목 짓는 보조 대화의 것이다. 아래 시험)
  const reverse = signalled();
  reverse.start();
  reverse.say('working');
  reverse.hook('turn-done', { event: 'claude-stop' });
  reverse.tick(5000);
  reverse.say('done');
  assert.deepEqual([reverse.run().turnCount, reverse.run().evidence], [1, 'hook']);
  assert.equal(reverse.changes.filter(change => change[1] === 'turn-done').length, 1);
});

test('신호 규칙 4: 신호가 끝낸 턴의 결과를 훅이 바로잡아도 같은 턴이다', () => {
  const s = signalled();
  s.start();
  s.say('working'); s.say('done');
  s.tick(300);
  const failed = s.hook('turn-fail');
  assert.deepEqual([failed.change.changed, s.run().status, s.run().turnCount, s.run().turns.at(-1).status], [true, 'failed', 1, 'failed']);

  const idle = signalled();
  idle.start();
  idle.say('working'); idle.say('idle');
  idle.tick(300);
  assert.equal(idle.hook('turn-done').change.changed, true);
  assert.deepEqual([idle.run().status, idle.run().turnCount, idle.run().turns.map(turn => turn.status)], ['done', 1, ['done']]);
});

test('신호 규칙 5: 훅이 방금 끝냈다고 한 턴을 작업 중으로 되살리지 않는다', () => {
  const s = signalled();
  s.start();
  s.hook('turn-start'); s.tick(5000); s.hook('turn-done');
  s.tick(500);
  s.say('working');
  assert.equal(s.run().status, 'done');
  s.say('done');
  s.tick(1600);
  s.fire();
  assert.equal(s.run().status, 'done', '그사이 완료로 바뀌었으면 되살리지 않는다');

  // 2초 뒤에도 작업 중이라고 하면 새 턴이다(완료 직후 바로 이어진 요청).
  const again = signalled();
  again.start();
  again.hook('turn-start'); again.tick(5000); again.hook('turn-done');
  again.tick(500);
  again.say('working');
  assert.equal(again.timers[0].ms, 1500);
  again.tick(1500);
  again.fire();
  assert.deepEqual([again.run().status, again.run().turnCount], ['working', 2]);
});

test('신호는 훅이 알린 결과를 바꾸지 않는다', () => {
  const s = signalled();
  s.start('agy');
  s.hook('turn-start'); s.hook('turn-fail', { event: 'agy-quota' });
  s.tick(5000);
  for (const state of ['done', 'idle', 'error']) s.say(state, null, 'agy');
  assert.deepEqual([s.run().status, s.run().evidence, s.run().turnCount], ['failed', 'hook', 1]);
  s.say('blocked', null, 'agy');
  assert.equal(s.run().status, 'failed', '까닭 없는 기다림은 유휴 알림일 수 있다');
});

test('신호 규칙 6: 신호가 온 실행의 상태는 화면 추정으로 바꾸지 않는다', () => {
  const s = signalled();
  s.start();
  s.say('working');
  assert.equal(s.value.report({ kind: 'turn-idle', paneId: 'p1', source: 'screen' }).change.changed, false);
  assert.equal(s.run().status, 'working');
  const plain = signalled();
  plain.start();
  plain.hook('turn-start');
  assert.equal(plain.value.report({ kind: 'turn-idle', paneId: 'p1', source: 'screen' }).change.changed, true, '신호가 없으면 지금과 같다');
});

test('신호 규칙 7: 훅이 확인하기 전에는 신호의 승인 요청에 답할 수 없다', async () => {
  const { canSendApproval } = await import('../renderer/core/approval-rules.mjs');
  const keys = { allow: '1', deny: '3' };
  const s = signalled();
  s.start();
  s.say('working'); s.say('blocked', 'permission');
  assert.deepEqual(canSendApproval({ run: s.run(), expectedWaitSeq: 1, keys }), { ok: false, reason: 'signal-only' });
  // 훅이 까닭 없이 '기다림'만 알리면 신호의 '승인'을 훅의 말로 올리지 않는다.
  const vague = s.hook('turn-wait');
  assert.deepEqual([vague.change.confirmed, vague.run.waitKind], [true, null]);

  const ok = signalled();
  ok.start();
  ok.say('working'); ok.say('blocked', 'permission');
  ok.hook('turn-wait', { waitKind: 'permission', waitDetail: 'npm test' });
  assert.deepEqual([ok.run().waitSeq, ok.run().waitDetail, ok.run().waits.length], [1, 'npm test', 1]);
  assert.deepEqual(canSendApproval({ run: ok.run(), expectedWaitSeq: 1, keys }), { ok: true });
});

test('신호 clear: 상태는 두고 근거만 지운다', () => {
  const s = signalled();
  s.start();
  s.say('working');
  s.value.signal('p1', { state: 'clear', kind: null, app: null }); // 실제 CLI는 clear에 이름을 붙이지 않는다
  assert.deepEqual([s.run().status, s.run().evidence, s.run().signal], ['working', null, 'clear']);
  s.hook('turn-start');
  s.tick(10); s.hook('turn-done');
  assert.equal(s.run().signal, null);
});

test('신호로 안 승인 대기는 근거가 지워져도 답할 수 있게 되지 않는다', async () => {
  const { canSendApproval } = await import('../renderer/core/approval-rules.mjs');
  const s = signalled();
  s.start();
  s.say('working'); s.say('blocked', 'permission'); s.say('clear'); s.say('blocked', 'permission');
  assert.equal(canSendApproval({ run: s.run(), expectedWaitSeq: s.run().waitSeq, keys: { allow: '1', deny: '3' } }).ok, false);
  const cleared = signalled();
  cleared.start();
  cleared.say('working'); cleared.say('blocked', 'permission'); cleared.say('clear');
  assert.equal(canSendApproval({ run: cleared.run(), expectedWaitSeq: 1, keys: { allow: '1', deny: '3' } }).ok, false);
});

test('신호로 안 기다림은 신호나 훅이 푼다(질문 창에서 친 Enter로 작업 중이 되지 않는다)', () => {
  const s = signalled();
  s.start('codex');
  s.say('working', null, 'codex'); s.say('blocked', 'question', 'codex');
  assert.equal(s.value.report({ kind: 'turn-start', paneId: 'p1' }).change.changed, false);
  assert.equal(s.value.report({ kind: 'turn-start', paneId: 'p1', source: 'input' }).change.changed, false);
  assert.equal(s.run().status, 'waiting');
  s.say('working', null, 'codex');
  assert.equal(s.run().status, 'working');
});

test('다시 켠 창이 살아 있는 터미널에 붙으면 끊긴 실행을 이어 간다. 정말 끝난 실행은 되살리지 않는다', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-runs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'runs.json');
  const before = store({ file }).value;
  before.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  before.report({ kind: 'turn-start', runId: ids[0], source: 'hook' });
  before.report({ kind: 'run-start', paneId: 'p2', agent: 'codex', runId: ids[1] });
  before.report({ kind: 'run-end', runId: ids[1], exitCode: 0 });
  before.save();
  const { value, changes } = store({ file });
  value.load();
  assert.equal(value.get(ids[0]).endReason, 'app-restart');
  const back = value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] });
  assert.deepEqual([back.run.status, back.run.endedAt, back.run.endReason, back.run.paneId], ['running', null, null, 'p1']);
  assert.deepEqual(changes, [[ids[0], 'run-start', 'ended', 'running']]);
  assert.equal(value.report({ kind: 'turn-done', runId: ids[0], paneId: 'p1', source: 'hook' }).run.status, 'done', '훅이 다시 들어온다');
  assert.equal(value.report({ kind: 'run-start', paneId: 'p2', agent: 'codex', runId: ids[1] }), null, '스스로 끝난 실행');
  value.report({ kind: 'run-end', runId: ids[0], exitCode: 0 });
  assert.equal(value.report({ kind: 'run-start', paneId: 'p1', agent: 'claude', runId: ids[0] }), null, '이어 간 뒤 끝난 실행');
});

test('근거는 저장하고, 옛 기록은 빈 값으로 읽는다', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-signal-')), 'runs.json');
  const s = signalled({ file });
  s.start();
  s.say('working'); s.say('done');
  s.value.save();
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(stored.version, 2);
  assert.equal(stored.runs[0].evidence, 'osc');
  assert.equal('signal' in stored.runs[0], false);
  delete stored.runs[0].evidence;
  fs.writeFileSync(file, JSON.stringify(stored));
  const again = createRunStore({ file });
  again.load(); again.load();
  assert.equal(again.list()[0].evidence, null);
  again.dispose(); s.value.dispose();
});

test('Codex: 턴이 도는 중에 온 끝 훅(제목 짓는 보조 대화)은 완료로 치지 않는다', () => {
  const s = signalled(), main = '01a2aa3b-0759-7bc0-aed1-6eeb2589e556', side = '01a2aa3b-3f8e-70e1-8664-25c595409511';
  const end = session => s.value.report({ kind: 'turn-done', paneId: 'p1', source: 'hook', event: 'codex-turn', session });
  s.start('codex');
  s.say('working', null, 'codex');
  assert.equal(end(side).change.changed, false);
  assert.deepEqual([s.run().status, s.run().session ?? null], ['working', null], '보조 대화의 번호도 적지 않는다');
  s.say('blocked', 'permission', 'codex');
  assert.equal(end(side).change.changed, false);
  assert.equal(s.run().status, 'waiting');
  s.say('working', null, 'codex'); s.say('done', null, 'codex');
  assert.equal(end(main).change.confirmed, true);
  assert.deepEqual([s.run().status, s.run().evidence, s.run().session, s.run().turnCount], ['done', 'hook', main, 1]);
});

test('Codex: 신호가 없거나 지워졌으면 끝 훅을 그대로 믿는다', () => {
  for (const cleared of [false, true]) {
    const s = signalled();
    s.start('codex');
    if (cleared) { s.say('working', null, 'codex'); s.value.signal('p1', { state: 'clear', kind: null, app: null }); }
    else s.value.report({ kind: 'turn-start', paneId: 'p1', source: 'input' });
    s.value.report({ kind: 'turn-done', paneId: 'p1', source: 'hook', event: 'codex-turn' });
    assert.equal(s.run().status, 'done');
  }
});

test('시작할 때 잠깐 온 기다림 신호는 턴으로 세지 않는다', () => {
  const s = signalled();
  s.start('agy');
  s.say('blocked', 'auth', 'agy');
  assert.deepEqual([s.run().status, s.run().waitKind, s.run().turnCount ?? 0], ['waiting', 'auth', 0], '기다림은 보인다');
  s.say('idle', null, 'agy');
  assert.deepEqual([s.run().status, s.run().turnCount ?? 0, (s.run().turns ?? []).length], ['running', 0, 0]);
  s.say('working', null, 'agy'); s.say('done', null, 'agy');
  assert.deepEqual(s.run().turns.map(turn => [turn.index, turn.status]), [[1, 'done']]);
});

test('Claude의 고르기 질문은 승인이 아니다: 훅이 승인이라고 해도 질문으로 적는다', () => {
  const at = 1_000_000, tool = (id, name, done = false) => ({ id, name, target: '', command: name === 'Bash' ? 'npm test' : null, startedAt: at + 1000, done });
  const wait = s => s.hook('turn-wait', { waitKind: 'permission', waitDetail: 'Claude needs your permission', event: 'claude-notification' });
  const note = (s, ...tools) => s.value.note('p1', { prompt: null, reply: null, tools });
  const begin = () => { const s = signalled(); s.start(); s.hook('turn-start', { event: 'claude-prompt' }); return s; };
  // 도구 기록이 훅보다 먼저 온 때와 늦게 온 때
  for (const early of [true, false]) {
    const s = begin();
    if (early) note(s, tool('q1', 'AskUserQuestion'));
    wait(s);
    if (!early) note(s, tool('q1', 'AskUserQuestion'));
    assert.deepEqual([s.run().waitKind, s.run().waitDetail, s.run().waits.at(-1).kind], ['question', null, 'question'], early ? '먼저' : '늦게');
    // 답한 뒤 명령 승인: 도구 기록이 아직 옛것이어도 승인으로 적는다.
    s.value.report({ kind: 'turn-start', paneId: 'p1', source: 'input' });
    wait(s);
    assert.equal(s.run().waitKind, 'permission');
    note(s, tool('q1', 'AskUserQuestion', true), tool('b1', 'Bash'));
    assert.equal(s.run().waitKind, 'permission');
  }
});
