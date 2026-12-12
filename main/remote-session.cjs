// Injected test transport only. The SSH CLI remains read-only.
function createRemoteSession(registration,transport,now=Date.now) {
  const {alias,workspace,baseSha,expiresAt,operations=[]}=registration;
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(alias)||!workspace||!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(baseSha))throw Error('invalid registration');
  const allowed=new Set(operations),issued=new Set();
  function check() {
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
  return {inspect,command};
}
module.exports={createRemoteSession};
