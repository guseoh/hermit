// Noninteractive jobs. Existing workers keep ownership across GUI restarts.
// A directory claimed with mkdir is never reused, even after a worker crash.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { runtime } = require('./execution-runtime.cjs');

const active = new Set(['awaiting_approval','starting','running','cancelling']);
const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
const store = root => path.join(root, 'runs', 'background');
function folder(root, id) {
  if (!validId(id)) throw new Error('잘못된 실행 ID입니다.');
  return path.join(store(root), id);
}
function save(dir, record) {
  const file = path.join(dir, 'status.json');
  if(record.seq>0) {
    fs.copyFileSync(file,file+'.previous.tmp');
    fs.renameSync(file+'.previous.tmp',file+'.previous');
  }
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
    let previous;
    try {
      const saved=JSON.parse(fs.readFileSync(path.join(dir,'status.json.previous'),'utf8'));
      if(saved.version===1 && saved.id===id) previous=saved;
    } catch {}
    return {id, state:'uncertain', reason:'기록 확인 필요',previous};
  }
  if(item.state==='awaiting_approval'){
    const owner=path.join(root,'runs','job-service','connection.json');
    try {
      const connection=JSON.parse(fs.readFileSync(owner,'utf8'));
      if(connection.version!==1 || connection.pid!==item.worker || connection.epoch!==item.service)throw Error();
    }catch{
      return {...item,state:'uncertain',reason:'승인 서비스 세대 또는 버전 불일치'};
    }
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
// T24: 독립 작업 제어는 control.json(jobs)이 기준이다. 예전 jobs.disabled 파일도 계속 존중한다.
function checkControl(root) {
  const { createControlStore } = require('./control-store.cjs');
  if (process.env.HERMIT_CAP || process.env.HERMIT_JOBS==='0' || fs.existsSync(path.join(root,'jobs.disabled')) || !createControlStore(root).allowed('jobs'))
    throw Object.assign(Error('독립 실행 제어가 꺼져 있습니다.'),{code:'control-off'});
}
function setControl(root,enabled) {
  if(process.env.HERMIT_CAP)throw Error('제한된 실행입니다.');
  const { createControlStore } = require('./control-store.cjs');
  createControlStore(root).set({jobs:enabled===true},'cli');
  return {enabled:enabled===true};
}
function readOutput(root,id,offset=0) {
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('잘못된 출력 위치입니다.');
  const dir=folder(root,id);
  const file=path.join(dir,'output.json');
  if(!fs.existsSync(file))return {id,available:false};
  const {end,tail}=JSON.parse(fs.readFileSync(file,'utf8'));
  const start=end-tail.length;
  return {id,available:true,start,end,gap:Math.max(0,start-offset),text:tail.slice(Math.max(0,offset-start))};
}
function cancel(root, id) {
  checkControl(root);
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
function prepare(root,{id=randomUUID(), executable,args=[],cwd=process.cwd(),capture=false}) {
  checkControl(root);
  if (!path.isAbsolute(executable) || !fs.statSync(executable).isFile() ||
      !Array.isArray(args) || args.some(a=>typeof a!=='string') || !path.isAbsolute(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error('실행 파일과 작업 폴더의 절대 경로를 확인하세요.');
  }
  const dir = folder(root,id);
  fs.mkdirSync(store(root),{recursive:true,mode:0o700});
  fs.mkdirSync(dir,{mode:0o700});
  return {root,id,executable,args,cwd,capture:capture===true};
}
async function start(root,options) {
  return spawnWorker(prepare(root,options));
}
function spawnWorker(spec) {
  // Electron 실행 파일(실행 서비스·앱)이면 Node 모드로 띄운다. 아니면 작업자가 Electron 앱으로 떠 IPC를 받지 못하고 남는다.
  const child = spawn(process.execPath,[__filename,'worker'],{
    detached:true, windowsHide:true, stdio:['ignore','ignore','ignore','ipc'],
    env:process.versions.electron?{...process.env,ELECTRON_RUN_AS_NODE:'1'}:process.env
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
    child.send(spec,err=>{if(err)reject(err);});
  });
}
function run({root,id,executable,args,cwd,capture,prior}) {
  const dir = folder(root,id);
  const record = {version:1,id,worker:process.pid,program:path.basename(executable),startedAt:Date.now(),seq:prior?.seq??0,state:'starting',...(prior?{approvedAt:prior.approvedAt,service:prior.service}:{})};
  save(dir,record);
  const env = {...process.env};
  for (const key of ['HERMIT_CAP','HERMIT_STATUS_FILE','HERMIT_PANE_ID','ELECTRON_RUN_AS_NODE']) delete env[key];
  checkControl(root);
  const child = spawn(executable,args,{cwd,env,windowsHide:true,shell:false,stdio:capture?['ignore','pipe','pipe']:'ignore'});
  const lease = runtime.reserve('job',id,cwd);
  let end=0,tail='',written=0;
  function flush() {
    if(written===end)return;
    const file=path.join(dir,'output.json');
    try {
      fs.writeFileSync(file+'.tmp',JSON.stringify({end,tail}),{mode:0o600});
      fs.renameSync(file+'.tmp',file);
      written=end;
    } catch {record.outputError=true;}
  }
  if(capture) for(const stream of [child.stdout,child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data',chunk=>{end+=chunk.length;tail=(tail+chunk).slice(-65536);});
  }
  let replied=false;
  const reply = msg => { if (!replied && process.connected) process.send(msg); replied=true; };
  const timer=setInterval(()=>{
    flush();
    if (record.state !== 'running' || !fs.existsSync(path.join(dir,'cancel'))) return;
    lease.cancel();
  },250);
  function cancel() {
    if (record.state!=='running') return;
    record.state='cancelling';
    save(dir,record);
    require('../process-tree.cjs').killProcessTree(child).catch(()=>{if (record.state==='cancelling') { record.state='running';save(dir,record); }});
  }
  child.once('spawn',()=>{
    lease.start(child.pid,{cancel});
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
    flush();
    record.state=record.state==='cancelling' && (signal || code!==0) ? 'cancelled' : code===0?'done':'failed';
    record.exitCode=code;
    lease.finish(record.state);
    save(dir,record);
  });
}
async function schedule(root,options) {
  checkControl(root);
  const spec={...options,id:options.id??randomUUID(),cwd:options.cwd??process.cwd()};
  const service=require('./job-service.cjs');
  return service.request(root,'submit',spec);
}
function approve(root,id,seq) {
  checkControl(root);
  return require('./job-service.cjs').request(root,'approve',{id,seq});
}
function serve(root,service) {
  const held=new Map();
  function submit(options) {
    if(held.size>=64)throw Error('승인 대기열 한도에 도달했습니다.');
    const spec=prepare(root,options);
    const record={version:1,id:spec.id,worker:process.pid,service,program:path.basename(spec.executable),
      startedAt:Date.now(),seq:0,state:'awaiting_approval'};
    save(folder(root,spec.id),record);
    held.set(spec.id,{spec,record});
    return record;
  }
  function review(id,seq) {
    const item=held.get(id);
    if(!item || item.record.seq!==seq || item.record.state!=='awaiting_approval')throw Error('승인 대상이 바뀌었습니다.');
    return item;
  }
  function approveHeld({id,seq}) {
    checkControl(root);
    const {spec,record}=review(id,seq);
    const current=inspect(root,id);
    if(current.seq!==seq || current.state!=='awaiting_approval' || current.service!==service ||
        fs.existsSync(path.join(folder(root,id),'cancel')))throw Error('승인할 수 없는 작업입니다.');
    held.delete(id);
    record.approvedAt=Date.now();
    // A lost acknowledgement can only lead to an inspect, never a second launch.
    record.state='starting';
    save(folder(root,id),record);
    return spawnWorker({...spec,prior:record}).catch(error=>{
      const latest=inspect(root,id);
      if(latest.worker===process.pid && latest.seq===record.seq){
        record.state='uncertain';
        save(folder(root,id),record);
      }
      throw error;
    });
  }
  function sweep() {
    for(const [id,{record}] of held){
      if(!fs.existsSync(path.join(folder(root,id),'cancel')))continue;
      record.state='cancelled';
      save(folder(root,id),record);
      held.delete(id);
    }
    return held.size+runtime.inspect().executions.length;
  }
  return {submit,approve:approveHeld,sweep};
}
module.exports = {start,inspect,list,cancel,wait,readOutput,setControl,schedule,approve,serve};
// 작업 CLI(hermit job …). hermit-cli.cjs(Hermit.exe Node 모드)와 예전 node.exe 경로가 함께 쓴다. 종료 코드는 예전 그대로.
async function cli(root,[op,id,...args]) {
    if (process.env.HERMIT_CAP) throw new Error('제한된 실행에서는 사용할 수 없습니다.');
    if (op==='control' && ['on','off'].includes(id))return setControl(root,id==='on');
    if (op==='output')return readOutput(root,id,Number(args[0]??0));
    if (op==='submit')return schedule(root,{executable:id,args,capture:process.env.HERMIT_JOB_CAPTURE==='1'});
    if (op==='approve')return approve(root,id,Number(args[0]));
    if (op==='start') return start(root,{executable:id,args,capture:process.env.HERMIT_JOB_CAPTURE==='1'});
    if (op==='list') return list(root);
    if (op==='inspect') return inspect(root,id);
    if (op==='cancel') return cancel(root,id);
    if (op==='wait') {
      const seconds=Number(args[0]??120);
      if(!Number.isFinite(seconds)||seconds<0)throw Error('대기 시간을 확인하세요.');
      return wait(root,id,seconds*1000);
    }
    if (op==='result') return inspect(root,id);
    throw new Error('start | submit | approve | list | inspect | wait | result | output | cancel | control');
}
function cliExit(op,value) {
  if (value.timedOut) return 124;
  if (value.state==='uncertain') return 3;
  if (['result','wait'].includes(op) && value.state!=='done') return 2;
  return 0;
}
async function runCli(root,argv,write=line=>console.log(line)) {
  try {
    const value=await cli(root,argv);
    write(JSON.stringify(value));
    return cliExit(argv[0],value);
  } catch(err) {
    write(JSON.stringify({ok:false,code:err.code || 'INVALID_REQUEST',error:err.message}));
    return 1;
  }
}
module.exports.runCli=runCli;
if (require.main === module) {
  if (process.argv[2]==='worker' && process.send) process.once('message', run);
  else runCli(path.join(process.env.APPDATA,'powershell-workbench'),process.argv.slice(2)).then(code=>{process.exitCode=code;});
}
