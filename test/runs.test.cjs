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
