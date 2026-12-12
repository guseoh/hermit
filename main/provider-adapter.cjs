// Providers own transport and credentials. This layer never executes a tool itself.
const { runtime } = require('./execution-runtime.cjs');

async function* ordered(stream,after=0) {
  const pending=new Map();
  let expected=after+1, numbered=after>0?true:undefined;
  for await (const event of stream) {
    numbered ??= event.seq!=null;
    if(numbered!==(event.seq!=null))throw Error('공급자 순번 누락');
    if(!numbered){yield event;continue;}
    if(!Number.isSafeInteger(event.seq)||event.seq<1||event.seq-expected>=64)throw Error('공급자 순번 오류');
    if(event.seq<expected || pending.has(event.seq))continue;
    pending.set(event.seq,event);
    while(pending.has(expected)){
      const next=pending.get(expected);
      pending.delete(expected++);
      yield next;
    }
  }
  if(pending.size)throw Error('공급자 응답 누락');
}

function createAdapter(provider, registry = runtime) {
  const capabilities = Object.freeze(Object.fromEntries(
    ['stream','cancel','approval','usage','resume'].map(k => [k, provider.capabilities?.[k] === true])
  ));
  async function execute({id, input, session, signal, onEvent, approve, retry=false}) {
    if (process.env.HERMIT_PROVIDER_ADAPTER === '0') throw new Error('공급자 어댑터가 꺼져 있습니다.');
    if (!id || !capabilities.stream || (session && !capabilities.resume) ||
        (signal && !capabilities.cancel)) throw new Error('지원하지 않는 실행 옵션입니다.');
    signal?.throwIfAborted();
    const lease = registry.reserve('provider', id);
    let seq = 0, cursor=0, reconnect=false, handling=false;
    try {
      const controller=new AbortController();
      if(capabilities.cancel)signal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      lease.start(null,capabilities.cancel?{cancel:()=>controller.abort()}:{});
      let observed=false;
      for(let attempt=1;;attempt++) {
        try {
          const stream=reconnect ? provider.reconnect({id,session,after:cursor,signal})
            : provider.open({input,session,signal,id,attempt});
          for await (const event of ordered(stream,cursor)) {
            observed=true;
            handling=true;
            if(event.type==='limit')throw Object.assign(Error('공급자 한도 소진'),{code:'LIMIT'});
            signal?.throwIfAborted();
            if (event.type === 'tool') {
              const allowed = capabilities.approval && (await approve?.(event.request)) === true;
              await event.respond(allowed && !signal?.aborted);
              signal?.throwIfAborted();
            } else if (event.type === 'text' || (event.type === 'usage' && capabilities.usage)) {
              await onEvent?.({id,seq:++seq,type:event.type,value:event.value});
            } else throw new Error('지원하지 않는 공급자 이벤트입니다.');
            cursor=event.seq??0;
            handling=false;
          }
          break;
        } catch(error) {
          if (!handling && cursor>0 && !reconnect && capabilities.resume && !signal?.aborted &&
              error.code==='STREAM_DISCONNECTED' && typeof provider.reconnect==='function') {
            reconnect=true;
            continue;
          }
          // Only an explicitly refused request is safe to retry.
          if(!retry || observed || attempt!==1 || error.code!=='NOT_ACCEPTED' || signal?.aborted)throw error;
        }
      }
      signal?.throwIfAborted();
      lease.finish('done');
      return {id, seq, state:'done'};
    } catch (err) {
      lease.finish(signal?.aborted ? 'cancelled' : 'failed');
      throw err;
    }
  }
  return {capabilities, execute};
}
// Only the host can register a transport. IPC clients select a registered name,
// never an executable, module, endpoint or credential.
function createProviderRegistry(registry=runtime) {
  const providers=new Map();
  const identifier=/^[a-z][a-z0-9-]{0,47}$/;
  function register(name,kind,transport) {
    if(!identifier.test(name)||['claude','codex','agy'].includes(name)||providers.has(name)||
       !['api','cli'].includes(kind)||typeof transport?.open!=='function')throw Error('공급자 등록 실패');
    const adapter=createAdapter(transport,registry);
    providers.set(name,{name,kind,...adapter});
    return ()=>providers.delete(name);
  }
  return {register,get:name=>providers.get(name),
    list:()=>[...providers.values()].map(({name,kind,capabilities})=>({name,kind,capabilities}))};
}
module.exports = {createAdapter,createProviderRegistry,providers:createProviderRegistry()};
