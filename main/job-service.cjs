// Per-profile approval coordinator. The connection file is private to the local
// profile. Requests that may already have reached a worker are never retried.
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const {randomBytes,randomUUID,timingSafeEqual}=require('node:crypto');
const {spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');

function endpoint(root) {
  const folder=path.join(root,'runs','job-service');
  return {folder,file:path.join(folder,'connection.json'),lock:path.join(folder,'owner')};
}
function read(file) {
  try {return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}
}
function alive(pid) {
  if(!Number.isInteger(pid)||pid<=0)return false;
  try {process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}
}
function pipeFor(folder,epoch) {
  if(!/^[a-f0-9-]{36}$/.test(epoch))throw Error('invalid service identity');
  return process.platform==='win32'?'\\\\.\\pipe\\hermit-jobs-'+epoch:path.join(folder,epoch+'.sock');
}
function frame(socket,accept,fail) {
  let buf='';
  socket.setEncoding('utf8');
  socket.setTimeout(12000,fail);
  socket.on('error',fail);
  socket.on('end',()=>{if(!buf.includes('\n'))fail();});
  socket.on('data',data=>{
    if(buf.includes('\n'))return;
    buf+=data;
    if(buf.length>1024*1024)return fail();
    if(!buf.includes('\n'))return;
    try{accept(JSON.parse(buf.split('\n')[0]));}catch{fail();}
  });
}
async function request(root,op,fields) {
  if(process.env.HERMIT_CAP || process.env.HERMIT_JOBS==='0')throw Error('독립 작업이 꺼져 있습니다.');
  const {folder,file,lock}=endpoint(root);
  let info=read(file);
  if(!alive(info?.pid)){
    if(op!=='submit')throw Error('연결이 끊겼습니다. 기존 기록을 확인하세요.');
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    // Serialize cold starts using an atomic lock. Only stale, identified owners
    // can be retired. The coordinator itself claims the lock.
    const proc=spawn(process.execPath,[__filename,root],{
      detached:true,windowsHide:true,stdio:'ignore',
      env:process.versions.electron?{...process.env,ELECTRON_RUN_AS_NODE:'1'}:process.env
    });
    let error;
    proc.once('error',e=>{error=e;});
    proc.unref();
    for(let i=0;i<150;i++){
      if(error)throw error;
      await delay(40);
      info=read(file);
      if(alive(info?.pid)&&info.pid===read(lock)?.pid)break;
    }
  }
  if(!info||!alive(info.pid)||info.version!==1||info.epoch!==read(lock)?.epoch)
    throw Error('작업 서비스 상태 또는 버전을 확인하세요.');
  const payload=JSON.stringify({version:1,token:info.token,epoch:info.epoch,op,fields,expiresAt:Date.now()+10000})+'\n';
  if(payload.length>1024*1024)throw Error('작업 요청이 너무 큽니다.');
  return new Promise((resolve,reject)=>{
    const socket=net.connect(pipeFor(folder,info.epoch));
    const fail=()=>{socket.destroy();reject(Error('작업 결과 미확인 · '+fields.id+' 기록을 확인하세요.'));};
    frame(socket,response=>{
      socket.destroy();
      if(!response.ok)reject(Error(response.error));
      else if(response.result?.id!==fields.id)fail();
      else resolve(response.result);
    },fail);
    socket.once('connect',()=>socket.write(payload));
  });
}

// idleExit=false: 실행 서비스(main/service) 안에서 돌 때. 서비스가 살아 있는 동안 조정자도 유지한다.
// 소유권을 못 얻으면(다른 조정자가 돌고 있음) null. 얻으면 { epoch, active(), close() }.
function serve(root,{idleExit=true}={}) {
  const {folder,file,lock}=endpoint(root);
  const info={version:1,pid:process.pid,epoch:randomUUID(),token:randomBytes(32).toString('hex')};
  const old=read(lock);
  if(old&&!alive(old.pid)){
    if(!/^[a-f0-9-]{36}$/.test(old.epoch))return null;
    // Claim stale ownership once. Competing cold starts must not retire
    // the new service lock after it was already replaced by another process.
    const retired=path.join(folder,'retired-'+old.epoch);
    try {
      fs.writeFileSync(retired,'',{flag:'wx',mode:0o600});
      if(read(lock)?.epoch!==old.epoch)return null;
      fs.unlinkSync(lock);
    }catch{return null;}
  }
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  try{fs.writeFileSync(lock,JSON.stringify({pid:info.pid,epoch:info.epoch}),{flag:'wx',mode:0o600});}
  catch(e){if(e.code==='EEXIST')return null;throw e;}
  const scheduler=require('./background.cjs').serve(root,info.epoch);
  let idleSince=Date.now(),requests=0;
  const server=net.createServer(socket=>{
    idleSince=Date.now();
    socket.on('error',()=>socket.destroy());
    frame(socket,async msg=>{
      requests++;
      try {
        const received=Buffer.from(String(msg?.token??''));
        if(received.length!==info.token.length||!timingSafeEqual(received,Buffer.from(info.token))||
           msg.version!==1||msg.epoch!==info.epoch||!Number.isSafeInteger(msg.expiresAt)||
           msg.expiresAt<Date.now()||msg.expiresAt>Date.now()+15000||!['submit','approve'].includes(msg.op))
          throw Error('invalid request');
        const result=await scheduler[msg.op](msg.fields);
        socket.end(JSON.stringify({ok:true,result})+'\n');
      }catch(e){socket.end(JSON.stringify({ok:false,error:e.message})+'\n');}
      finally{requests--;idleSince=Date.now();}
    },()=>socket.destroy());
  });
  let busy=false,closed=false;
  server.listen(pipeFor(folder,info.epoch),()=>{
    fs.writeFileSync(file+'.tmp',JSON.stringify(info),{mode:0o600});
    publish();
  });
  // 죽은 조정자의 연결 파일이 남아 있으면 클라이언트가 그것을 읽는 동안 Windows가 교체를 막는다. 잠깐씩 기다려 다시 바꾼다.
  // 끝내 못 바꾸면 소유권을 놓고 오류를 알린다. 쥔 채로 남으면 다음 조정자도 뜨지 못한다.
  function publish(attempt=0){
    if(closed)return;
    try{fs.renameSync(file+'.tmp',file);}
    catch(e){
      if(['EBUSY','EACCES','EPERM'].includes(e.code)&&attempt<60){setTimeout(publish,50,attempt+1);return;}
      close();
      throw e;
    }
  }
  const interval=setInterval(()=>{
    busy=!!scheduler.sweep()||requests>0;
    if(busy){idleSince=Date.now();return;}
    if(!idleExit||Date.now()-idleSince<5000)return;
    close();
  },250);
  function close(){
    if(closed)return;
    closed=true;
    clearInterval(interval);
    server.close(()=>{
      if(read(lock)?.epoch===info.epoch){
        if(read(file)?.epoch===info.epoch)fs.unlinkSync(file);
        fs.unlinkSync(lock);
      }
    });
  }
  // 묻는 순간의 값(주기 검사를 기다리지 않는다). 승인 대기·실행 중인 작업이 있으면 활성.
  return {epoch:info.epoch,active:()=>requests>0||!!scheduler.sweep(),close};
}
if(require.main===module)serve(process.argv[2]);
module.exports={request,serve};
