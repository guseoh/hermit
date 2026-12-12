const test = require('node:test');
const assert = require('node:assert/strict');
const jobs = require('../main/background.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

test('독립 작업은 동일 ID 재실행을 막고 종료 상태를 보존한다', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hermit-jobs-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const spec = {id:randomUUID(), executable:process.execPath,args:['-e','setTimeout(()=>{},250)']};
  const started = await jobs.start(root,spec);
  assert.equal(started.state,'running');
  await assert.rejects(jobs.start(root,spec),/EEXIST/);
  const end = await jobs.wait(root,spec.id,10000);
  assert.equal(end.state,'done');
  assert.equal(jobs.list(root)[0].seq,3);
  assert.throws(()=>jobs.inspect(root,'../'));
  const lost = randomUUID();
  fs.mkdirSync(path.join(root,'runs','background',lost));
  assert.equal(jobs.inspect(root,lost).state,'uncertain');
  const other = await jobs.start(root,{executable:process.execPath,args:['-e','setTimeout(()=>{},10000)']});
  jobs.cancel(root,other.id);
  assert.equal((await jobs.wait(root,other.id,5000)).state,'cancelled');
});
