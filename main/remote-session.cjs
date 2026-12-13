// Injected test transport only. The SSH CLI remains read-only.
function createRemoteSession(registration,transport,now=Date.now) {
  const {alias,workspace,baseSha,expiresAt,operations=[]}=registration;
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(alias)||!workspace||!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(baseSha))throw Error('invalid registration');
  const allowed=new Set(operations),issued=new Set();
  function check() {
    if(process.env.HERMIT_REMOTE==='0')throw Error('disabled');
    if(!Number.isSafeInteger(expiresAt)||expiresAt<=now())throw Error('expired');
  }
  async function inspect(id) {
    check();
    const info=await transport.inspect(alias,id);
    check();
    if(info.id!==id||info.alias!==alias||info.workspace!==workspace||info.baseSha!==baseSha)throw Error('checkout mismatch');
    return info;
  }
  async function command({id,op,confirmed,files=[]}) {
    if(!['start','cancel'].includes(op)||!allowed.has(op)||typeof id!=='string'||!id)throw Error('denied');
    if(!Array.isArray(files)||files.some(f=>typeof f!=='string'||!/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(f)||f.split('/').some(p=>p==='..'||p==='.')))throw Error('invalid scope');
    const scope={alias,workspace,baseSha,id,op,files:[...files]};
    if(JSON.stringify(scope)!==JSON.stringify(confirmed))throw Error('confirmation required');
    const info=await inspect(id);
    const key=op+'/'+id;
    if(issued.has(key)||info.state!==(op==='start'?'absent':'running'))return info;
    issued.add(key);
    try {await transport.send({...scope,expiresAt,expected:info.seq});}
    catch { /* Ambiguous delivery. Only read by the original remote identity. */ }
    return inspect(id);
  }
  async function* events(id,after=0,signal) {
    if(!Number.isSafeInteger(after)||after<0||!allowed.has('events')||typeof transport.events!=='function')throw Error('denied');
    let retried=false;
    while(!signal?.aborted){
      await inspect(id);
      try {
        for await(const event of transport.events({alias,workspace,id,after,signal})){
          if(signal?.aborted)return;
          check();
          if(event.id!==id||event.alias!==alias||event.workspace!==workspace||event.baseSha!==baseSha||
            !Number.isSafeInteger(event.seq))throw Error('checkout mismatch');
          if(event.seq<=after)continue;
          if(event.seq!==after+1)yield {id,type:'gap',from:after+1,to:event.seq-1};
          after=event.seq;
          yield event;
        }
        return;
      }catch(error){
        if(retried||error.code!=='STREAM_DISCONNECTED')throw error;
        retried=true;
      }
    }
  }
  return {inspect,command,events};
}
module.exports={createRemoteSession};
