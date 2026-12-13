// T22-c: 독립 작업 승인 조정자를 실행 서비스 안에서 돌린다(idleExit=false). 클라이언트(request)는 바뀌지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const jobService = require('../main/job-service.cjs');
const { createClient } = require('../main/local-client.cjs');

test('서비스 안의 조정자: 요청이 같은 프로세스로 가고, 유휴 종료하지 않으며, 둘째 조정자는 소유권을 못 얻는다', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hjs-'));
  const hosted = jobService.serve(root, { idleExit: false });
  t.after(() => { hosted?.close(); setTimeout(() => fs.rmSync(root, { recursive: true, force: true }), 300); });
  assert.ok(hosted && /^[a-f0-9-]{36}$/.test(hosted.epoch));
  assert.equal(jobService.serve(root, { idleExit: false }), null, '둘째 조정자는 없음');
  for (let i = 0; i < 50 && !fs.existsSync(path.join(root, 'runs', 'job-service', 'connection.json')); i++) await delay(20);
  const client = createClient(root);
  const id = randomUUID();
  const record = await client.jobs.schedule({ id, cwd: root, executable: process.execPath, args: ['-e', "require('node:fs').writeFileSync('ok.txt','1')"] });
  assert.equal(record.state, 'awaiting_approval');
  assert.equal(record.service, hosted.epoch, '서비스 안의 조정자가 받았다');
  assert.equal(record.worker, process.pid);
  await delay(6000);
  assert.equal(hosted.active(), true, '승인 대기가 있으면 활성');
  assert.ok(fs.existsSync(path.join(root, 'runs', 'job-service', 'owner')), '5초가 지나도 유휴 종료하지 않음');
  await client.jobs.approve(id, record.seq);
  assert.equal((await client.jobs.wait(id, 10000)).state, 'done');
  assert.equal(fs.readFileSync(path.join(root, 'ok.txt'), 'utf8'), '1');
  hosted.close();
  await delay(300);
  assert.equal(fs.existsSync(path.join(root, 'runs', 'job-service', 'owner')), false, '닫으면 소유권을 놓는다');
});
