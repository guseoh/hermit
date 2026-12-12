// Providers own transport and credentials. This layer never executes a tool itself.
const { runtime } = require('./execution-runtime.cjs');

async function* ordered(stream) {
  const pending=new Map();
  let expected=1, numbered;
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
    let seq = 0;
    try {
      const controller=new AbortController();
      if(capabilities.cancel)signal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      lease.start(null,capabilities.cancel?{cancel:()=>controller.abort()}:{});
      let observed=false;
      for(let attempt=1;;attempt++) {
        try {
          const stream=provider.open({input,session,signal,id,attempt});
          for await (const event of ordered(stream)) {
            observed=true;
            if(event.type==='limit')throw Object.assign(Error('공급자 한도 소진'),{code:'LIMIT'});
            signal?.throwIfAborted();
            if (event.type === 'tool') {
              const allowed = capabilities.approval && (await approve?.(event.request)) === true;
              await event.respond(allowed && !signal?.aborted);
              signal?.throwIfAborted();
            } else if (event.type === 'text' || (event.type === 'usage' && capabilities.usage)) {
              await onEvent?.({id,seq:++seq,type:event.type,value:event.value});
            } else throw new Error('지원하지 않는 공급자 이벤트입니다.');
          }
          break;
        } catch(error) {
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
module.exports = {createAdapter};
