// Explicitly opted-in, noninteractive processes. The GUI only observes them.
// A directory claimed with mkdir is never reused, even after a worker crash.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { runtime } = require('./execution-runtime.cjs');

const active = new Set(['starting','running','cancelling']);
const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
const store = root => path.join(root, 'runs', 'background');
function folder(root, id) {
  if (!validId(id)) throw new Error('잘못된 실행 ID입니다.');
  return path.join(store(root), id);
}
function save(dir, record) {
  const file = path.join(dir, 'status.json');
  record.seq++;
  record.updatedAt = Date.now();
  fs.writeFileSync(file + '.tmp', JSON.stringify(record), {mode:0o600});
  // Windows readers can briefly prevent replacement of the previous snapshot.
  // Only the detached worker waits, never the GUI process.
  for (let attempt=0; ; attempt++) {
    try { fs.renameSync(file + '.tmp', file); break; }
    catch (err) {
      if (!['EBUSY','EACCES','EPERM'].includes(err.code) || attempt >= 8) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10 * (attempt+1));
    }
  }
}
function inspect(root, id, retry=true) {
  const dir = folder(root, id);
  if (!fs.existsSync(dir)) throw new Error('실행을 찾을 수 없습니다.');
  let item;
  try {
    item = JSON.parse(fs.readFileSync(path.join(dir,'status.json'),'utf8'));
    if (item.version !== 1 || item.id !== id) throw new Error();
  } catch {
    return {id, state:'uncertain', reason:'기록 확인 필요'};
  }
  if (active.has(item.state) && item.worker > 0) {
    try { process.kill(item.worker, 0); }
    catch {
      // The worker may have committed the final snapshot between read and probe.
      if (retry) return inspect(root,id,false);
      return {...item, state:'uncertain', reason:'작업 서비스 연결 끊김'};
    }
  }
  return item;
}
function list(root) {
  const dir = store(root);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(validId).map(id => inspect(root, id))
    .sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function cancel(root, id) {
  const item = inspect(root, id);
  if (active.has(item.state)) fs.writeFileSync(path.join(folder(root,id),'cancel'),'1');
  return item;
}
async function wait(root,id,ms=120000) {
  const deadline = Date.now()+ms;
  for (;;) {
    const item = inspect(root,id);
    if (!active.has(item.state)) return item;
    if (Date.now() >= deadline) return {...item, timedOut:true};
    await new Promise(resolve => setTimeout(resolve,200));
  }
}
async function start(root,{id=randomUUID(), executable,args=[],cwd=process.cwd()}) {
  if (!path.isAbsolute(executable) || !fs.statSync(executable).isFile() ||
      !Array.isArray(args) || args.some(a=>typeof a!=='string') || !path.isAbsolute(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error('실행 파일과 작업 폴더의 절대 경로를 확인하세요.');
  }
  const dir = folder(root,id);
  fs.mkdirSync(store(root),{recursive:true,mode:0o700});
  fs.mkdirSync(dir,{mode:0o700});
  const child = spawn(process.execPath,[__filename,'worker'],{
    detached:true, windowsHide:true, stdio:['ignore','ignore','ignore','ipc']
  });
  return new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('exit',()=>reject(new Error('서비스가 시작되지 않았습니다. 실행 기록을 확인하세요.')));
    child.once('message',msg=>{
      child.disconnect();
      child.unref();
      if (msg.error) reject(new Error(msg.error));
      else resolve(msg);
    });
    child.send({root,id,executable,args,cwd},err=>{if(err)reject(err);});
  });
}
function run({root,id,executable,args,cwd}) {
  const dir = folder(root,id);
  const record = {version:1,id,worker:process.pid,program:path.basename(executable),startedAt:Date.now(),seq:0,state:'starting'};
  const lease = runtime.reserve('job',id);
  save(dir,record);
  const env = {...process.env};
  for (const key of ['HERMIT_CAP','HERMIT_STATUS_FILE','HERMIT_PANE_ID','ELECTRON_RUN_AS_NODE']) delete env[key];
  const child = spawn(executable,args,{cwd,env,windowsHide:true,shell:false,stdio:'ignore'});
  let replied=false;
  const reply = msg => { if (!replied && process.connected) process.send(msg); replied=true; };
  const timer=setInterval(()=>{
    if (record.state !== 'running' || !fs.existsSync(path.join(dir,'cancel'))) return;
    record.state='cancelling';
    save(dir,record);
    if (!child.kill()) {record.state='running';save(dir,record);}
  },250);
  child.once('spawn',()=>{
    lease.start(child.pid);
    record.state='running';
    record.pid=child.pid;
    save(dir,record);
    reply(record);
  });
  child.once('error',err=>{
    if (replied) return;
    record.state='failed';
    save(dir,record);
    reply({error:err.message});
  });
  child.once('close',(code,signal)=>{
    clearInterval(timer);
    record.state=record.state==='cancelling' && signal ? 'cancelled' : code===0?'done':'failed';
    record.exitCode=code;
    lease.finish(record.state);
    save(dir,record);
  });
}
module.exports = {start,inspect,list,cancel,wait};
if (require.main === module) {
  if (process.argv[2]==='worker' && process.send) process.once('message', run);
  else (async()=>{
    const [op,id,...args] = process.argv.slice(2);
    const root=path.join(process.env.APPDATA,'powershell-workbench');
    if (process.env.HERMIT_CAP) throw new Error('제한된 실행에서는 사용할 수 없습니다.');
    if (op==='start') return start(root,{executable:id,args});
    if (op==='list') return list(root);
    if (op==='inspect') return inspect(root,id);
    if (op==='cancel') return cancel(root,id);
    if (op==='wait') return wait(root,id, Math.max(0,Number(args[0] ?? 120))*1000);
    if (op==='result') return inspect(root,id);
    throw new Error('start | list | inspect | wait | cancel');
  })().then(value=>{
    console.log(JSON.stringify(value));
    if (value.timedOut) process.exitCode=124;
    else if (value.state==='uncertain') process.exitCode=3;
    else if (['result','wait'].includes(process.argv[2]) && value.state!=='done') process.exitCode=2;
  },err=>{
    console.log(JSON.stringify({ok:false,code:err.code || 'INVALID_REQUEST',error:err.message}));
    process.exitCode=1;
  });
}
