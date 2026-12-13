const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {createClient}=require('../main/local-client.cjs');

test('one approval service, two clients, disconnect, stale approval and one side effect',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hj-'));
  const a=createClient(root),b=createClient(root);
  const log=path.join(root,'result.txt');
  const options={cwd:root,executable:process.execPath,args:['-e',"require('node:fs').appendFileSync('result.txt','1')"]};
  const ids=[randomUUID(),randomUUID()];
  t.after(async()=>{
    for(const id of ids)try{a.jobs.cancel(id);}catch{}
    for(let i=0;i<35 && fs.existsSync(path.join(root,'runs','job-service','owner'));i++)await delay(200);
    fs.rmSync(root,{recursive:true,force:true});
  });
  const [first,second]=await Promise.all(ids.map(id=>a.jobs.schedule({...options,id})));
  assert.equal(first.service,second.service);
  assert.equal(first.worker,second.worker);
  assert.equal(first.state,'awaiting_approval');
  assert.equal((await b.jobs.wait(first.id,100)).timedOut,true);
  await assert.rejects(b.jobs.approve(first.id,first.seq+1));
  await assert.rejects(b.jobs.schedule({...options,id:first.id}));
  assert.equal(fs.existsSync(log),false);
  b.jobs.cancel(second.id);
  await assert.rejects(b.jobs.approve(second.id,second.seq));
  assert.equal((await a.jobs.wait(second.id,5000)).state,'cancelled');
  const settled=await Promise.allSettled([a.jobs.approve(first.id,first.seq),b.jobs.approve(first.id,first.seq)]);
  assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);
  const result=await b.jobs.wait(first.id,5000);
  assert.equal(result.state,'done');
  assert.ok(result.approvedAt);
  assert.equal(fs.readFileSync(log,'utf8'),'1');
});

test('terminated coordinator leaves approval uncertain and does not replay after restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hj-stop-'));
  const jobs=createClient(root).jobs;
  const options={cwd:root,executable:process.execPath,args:['-e',"require('node:fs').writeFileSync('unexpected','1')"]};
  const conn=path.join(root,'runs','job-service','connection.json');
  const first=await jobs.schedule(options);
  const info=JSON.parse(fs.readFileSync(conn,'utf8'));
  assert.equal(info.pid,first.worker);
  assert.equal(info.epoch,first.service);
  assert.ok(info.pid>0 && info.pid!==process.pid);
  process.kill(info.pid,'SIGKILL');
  for(let i=0;i<100&&jobs.inspect(first.id).state!=='uncertain';i++)await delay(50);
  assert.equal(jobs.inspect(first.id).state,'uncertain');
  await assert.rejects(jobs.approve(first.id,first.seq));
  const next=await jobs.schedule(options);
  t.after(async()=>{
    jobs.cancel(next.id);
    for(let i=0;i<40&&fs.existsSync(conn);i++)await delay(200);
    fs.rmSync(root,{force:true,recursive:true});
  });
  assert.notEqual(next.service,first.service);
  await assert.rejects(jobs.approve(first.id,first.seq));
  await assert.rejects(jobs.schedule({...options,id:first.id}));
  assert.equal(fs.existsSync(path.join(root,'unexpected')),false);
});
