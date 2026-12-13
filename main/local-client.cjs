const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const jobs=require('./background.cjs');

function createClient(root) {
  if(process.env.HERMIT_CAP)throw Error('제한된 실행입니다.');
  async function request(message) {
    let connection;
    try {
      connection=JSON.parse(await fs.promises.readFile(path.join(root,'status','connection.json'),'utf8'));
    } catch {return {ok:false,error:'offline'};}
    if(connection.version!==1 || !/^hermit-status-\d+-[a-f0-9]{12}$/.test(connection.pipe))
      return {ok:false,error:'unsupported-version'};
    return new Promise(resolve=>{
      const socket=net.connect('\\\\.\\pipe\\'+connection.pipe);
      let data='';
      function finish(result){socket.destroy();resolve(result);}
      socket.setEncoding('utf8');
      socket.setTimeout(5000,()=>finish({ok:false,error:'timeout'}));
      socket.on('error',()=>finish({ok:false,error:'offline'}));
      socket.on('connect',()=>socket.write(JSON.stringify({...message,version:1,token:connection.token})+'\n'));
      socket.on('data',s=>{
        data+=s;
        if(data.length>4*1024*1024)return finish({ok:false,error:'response-limit'});
        if(!data.includes('\n'))return;
        try { finish(JSON.parse(data)); } catch {finish({ok:false,error:'bad-response'});}
      });
      socket.on('end',()=>finish({ok:false,error:'disconnected'}));
    });
  }
  async function* events(signal) {
    let after,epoch;
    while(!signal.aborted) {
      const response=await request(after==null?{op:'runtime'}:{op:'runtime-events',after,epoch});
      if(!response.ok){yield response;return;}
      if(after==null||response.reset||response.events.length)yield response;
      after=response.seq;
      epoch=response.epoch;
      try {await delay(250,undefined,{signal});}catch(e){if(!signal.aborted)throw e;}
    }
  }
  async function claim(entry) {
    const target={op:'runtime-command',owner:randomUUID(),id:entry.id,project:entry.project,
      generation:entry.generation,expectedSeq:entry.seq,expiresAt:Date.now()+15000};
    const result=await request({...target,action:'claim'});
    if(!result.ok)throw Error(result.error);
    let requestId=0;
    let chain=Promise.resolve(), closed=false;
    return (action,data)=>{
      chain=chain.then(async()=>{
        if(closed)return {ok:false,error:'lease-closed'};
        const result=await request({...target,action,data,requestId:++requestId});
        if(!result.ok || action==='release')closed=true;
        return result;
      });
      return chain;
    };
  }
  return {request,events,claim,negotiate:(versions=[1])=>request({op:'runtime-negotiate',versions}),snapshot:()=>request({op:'runtime'}),focus:id=>request({op:'focus',pane:id}),
    jobs:Object.fromEntries(['list','start','schedule','approve','cancel','inspect','readOutput','wait','setControl'].map(k=>[k,jobs[k].bind(null,root)]))};
}
module.exports={createClient};
