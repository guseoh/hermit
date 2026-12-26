const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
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
  // 바쁜 PC에서는 작업 프로세스가 뜨는 데만 5초를 넘긴다. 작업자가 살아 있는 동안 기다리고, 죽으면 wait가 바로 'uncertain'으로 끝난다.
  const result=await b.jobs.wait(first.id);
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

// 죽은 조정자가 남긴 connection.json을 다른 프로세스가 읽고 있으면 Windows는 그 파일을 바꾸지 못하게 막는다.
function leaveStale(root) {
  const folder=path.join(root,'runs','job-service'),file=path.join(folder,'connection.json');
  const pid=spawnSync(process.execPath,['-e','']).pid;
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(file,JSON.stringify({version:1,pid,epoch:randomUUID(),token:'0'.repeat(64)}));
  return {file,lock:path.join(folder,'owner'),reader:fs.openSync(file,'r')};
}
async function until(check,what) {
  for(let i=0;i<400;i++){if(check())return;await delay(50);}
  assert.fail(what);
}
async function clean(root,jobs,id,lock) {
  try{jobs.cancel(id);}catch{}
  for(let i=0;i<60&&fs.existsSync(lock);i++)await delay(200);
  fs.rmSync(root,{force:true,recursive:true});
}

test('restarted coordinator survives a reader holding the old connection file',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hj-held-'));
  const jobs=createClient(root).jobs,id=randomUUID();
  const {lock,reader}=leaveStale(root);
  t.after(()=>clean(root,jobs,id,lock));
  const pending=jobs.schedule({id,cwd:root,executable:process.execPath,args:['-e','']});
  pending.catch(()=>{});
  try{await until(()=>fs.existsSync(lock),'coordinator did not start');await delay(300);}
  finally{fs.closeSync(reader);}
  assert.equal((await pending).state,'awaiting_approval');
});

test('coordinator that cannot publish its connection gives up ownership so the next one can start',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hj-stuck-'));
  const jobs=createClient(root).jobs,id=randomUUID();
  const {file,lock,reader}=leaveStale(root);
  // 실행 서비스처럼 오류를 기록만 하고 계속 도는 프로세스 안에서 띄운다.
  const host=spawn(process.execPath,['-e',`process.on('uncaughtException',e=>console.log(e.code));
    require(process.argv[1]).serve(process.argv[2],{idleExit:false});setInterval(()=>{},1000);`,
    require.resolve('../main/job-service.cjs'),root],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  t.after(async()=>{host.kill();await clean(root,jobs,id,lock);});
  let logged='';
  host.stdout.on('data',data=>{logged+=data;});
  try{
    await until(()=>fs.existsSync(lock),'coordinator did not start');
    // 읽는 쪽이 교체를 막지 않는 운영체제에서는 볼 것이 없다.
    await until(()=>logged||JSON.parse(fs.readFileSync(file,'utf8')).pid===host.pid,'publish neither failed nor finished');
    if(!logged)return t.skip('이 운영체제는 읽는 중인 파일도 바꾼다');
    await until(()=>!fs.existsSync(lock),'ownership was not released');
  }finally{fs.closeSync(reader);}
  assert.match(logged,/EPERM|EACCES|EBUSY/);
  assert.equal(host.exitCode,null);
  assert.equal((await jobs.schedule({id,cwd:root,executable:process.execPath,args:['-e','']})).state,'awaiting_approval');
});
