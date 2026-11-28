// 예약·반복 작업 엔진(main/scheduler.cjs) 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeJob, isDue, createScheduler } = require('../main/scheduler.cjs');

test('예약 작업 정규화: 이름·한 줄 명령·주기 범위를 검증한다', () => {
  const job = normalizeJob({ name: '테스트', command: 'echo ok', cwd: process.cwd(), intervalMinutes: 15 });
  assert.equal(job.intervalMinutes, 15);
  assert.equal(job.enabled, true);
  assert.throws(() => normalizeJob({ name: '', command: 'echo', cwd: process.cwd(), intervalMinutes: 5 }), /작업 이름/);
  assert.throws(() => normalizeJob({ name: 'a', command: 'a\nb', cwd: process.cwd(), intervalMinutes: 5 }), /한 줄/);
  assert.throws(() => normalizeJob({ name: 'a', command: 'echo', cwd: process.cwd(), intervalMinutes: 0 }), /실행 주기/);
});

test('isDue: 활성 작업만 주기가 지났을 때 실행 대상이 된다', () => {
  const now = 10_000_000;
  assert.equal(isDue({ enabled: true, intervalMinutes: 10, lastRunAt: null }, now), true);
  assert.equal(isDue({ enabled: false, intervalMinutes: 10, lastRunAt: null }, now), false);
  assert.equal(isDue({ enabled: true, intervalMinutes: 10, lastRunAt: now - 5 * 60000 }, now), false);
  assert.equal(isDue({ enabled: true, intervalMinutes: 10, lastRunAt: now - 11 * 60000 }, now), true);
});

test('createScheduler: 저장·실행·출력을 디스크에 유지한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-sched-'));
  const file = path.join(dir, 'schedules.json');
  const ran = [];
  const scheduler = createScheduler({
    file,
    shellExe: 'powershell.exe',
    onRun: result => ran.push(result)
  });
  const list = scheduler.upsert({ name: '인사', command: 'Write-Output "hermit-sched-ok"', cwd: dir, intervalMinutes: 30 });
  assert.equal(list.length, 1);
  const res = await scheduler.runNow(list[0].id);
  assert.equal(res.ok, true);
  assert.match(res.output, /hermit-sched-ok/);
  assert.equal(ran.length, 1);
  assert.equal(scheduler.list()[0].lastStatus, 'ok');
  scheduler.remove(list[0].id);
  assert.equal(scheduler.list().length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
