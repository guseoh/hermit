const test = require('node:test');
const assert = require('node:assert/strict');
const jobs = require('../main/background.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

test('동시 실행 1·2·4개에서 대기와 종료 기록은 일치한다', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hermit-load-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  for (const n of [1,2,4]) {
    const started = Date.now();
    const ids = await Promise.all(Array.from({length:n},async()=>{
      const info = await jobs.start(root,{executable:process.execPath,args:['-e','setTimeout(()=>{},1000)']});
      const end = await jobs.wait(root,info.id,30000);
      assert.equal(end.state,'done');
      assert.equal(end.seq,3);
      return end.id;
    }));
    assert.equal(new Set(ids).size,n);
    t.diagnostic(n+' concurrent jobs, '+(Date.now()-started)+' ms');
  }
  assert.equal(jobs.list(root).length,7);
});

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

test('bounded output, persistent disable and recovery without replay', async t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hermit-output-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const spec={executable:process.execPath,capture:true,args:['-e',"process.stdout.write('x'.repeat(80000))"]};
  const {id}=await jobs.start(root,spec);
  await jobs.wait(root,id,10000);
  const output=jobs.readOutput(root,id);
  assert.equal(output.gap,80000-65536);
  assert.equal(jobs.readOutput(root,id,79990).text.length,10);
  jobs.setControl(root,false);
  await assert.rejects(jobs.start(root,spec));
  fs.writeFileSync(path.join(root,'runs','background',id,'status.json'),'{');
  const recovered=jobs.inspect(root,id);
  assert.equal(recovered.state,'uncertain');
  assert.equal(recovered.previous.seq,2);
  jobs.setControl(root,true);
  await assert.rejects(jobs.start(root,{...spec,id}),/EEXIST/);
});
