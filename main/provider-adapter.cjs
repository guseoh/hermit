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

// T25 기능 선언(설계 6단계 §4.2). 선언하지 않은 기능은 false다.
const CAPABILITY_KEYS = Object.freeze(['stream','cancel','approval','usage','resume','reconnect','tools','models','effort','images',
  'question','steer','fork','forkAt','plan','diff']); // 둘째 줄은 대화 연결(main/links)이 쓴다
const capabilitiesOf = declared => Object.freeze(Object.fromEntries(CAPABILITY_KEYS.map(k => [k, declared?.[k] === true])));
// 내장 공급자: 실행은 지금 채팅 경로(CLI + stream-json 파서, chat-runner.launch)가 그대로 맡고, 여기서는 기능만 선언한다.
// approval은 권한 모드로 대신하고 tools는 CLI 안에서 돈다.
const BUILTIN = Object.freeze({
  claude: Object.freeze({ name: 'claude', kind: 'builtin', label: 'Claude Code', capabilities: capabilitiesOf({ stream: true, cancel: true, usage: true, resume: true, models: true, effort: true, images: true }),
    notes: Object.freeze({ approval: '권한 모드로 대신', tools: 'CLI 안에서 실행' }) }),
  codex: Object.freeze({ name: 'codex', kind: 'builtin', label: 'Codex', capabilities: capabilitiesOf({ stream: true, cancel: true, usage: true, resume: true, models: true, effort: true }),
    notes: Object.freeze({ approval: '권한 모드로 대신', tools: 'CLI 안에서 실행' }) }),
  agy: Object.freeze({ name: 'agy', kind: 'builtin', label: 'Antigravity', capabilities: capabilitiesOf({ stream: true, cancel: true, resume: true }),
    notes: Object.freeze({ approval: '계획·편집 허용·자동 모드', tools: 'CLI 안에서 실행' }) })
});

// owner: 소유권 종류. 외부 공급자는 'provider', 내장 claude·codex는 지금처럼 'chat'(실행 목록·hermit runs가 같은 이름을 본다).
// provider.lateStart면 전송이 프로세스를 띄운 뒤 started(pid, {interrupt})를 부르고, 그때 소유권이 running이 된다.
// provider.passthrough면 내장 파서의 사건({type:'passthrough', value})을 그대로 넘긴다(도구·세션·비용 사건을 바꾸지 않음).
// doneState: 정상 끝 상태 이름(내장 CLI는 예전처럼 'exited').
function createAdapter(provider, registry = runtime, {owner = 'provider', doneState = 'done'} = {}) {
  const capabilities = capabilitiesOf(provider.capabilities);
  // 정책(설계 §4.4): 출력을 하나라도 받았으면 다시 보내지 않는다. 받기 전 명시적 거절(NOT_ACCEPTED, HTTP 408·429·503)만
  // retry일 때 최대 maxRetries번, 지수 대기(retry-after가 있으면 그만큼, 최대 60초). 끊기면 reconnect(예전 선언 resume 포함)를
  // 지원할 때 마지막 순번부터 최대 maxReconnects번(대기 1·2·4초) 다시 붙고, 아니면 STREAM_DISCONNECTED(결과 미확인)로 끝낸다.
  async function execute({id, input = undefined, session = undefined, signal = undefined, onEvent = undefined, approve = undefined, retry=false, maxRetries=2, maxReconnects=3, backoffMs=1000,
    project=null, sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
    if (process.env.HERMIT_PROVIDER_ADAPTER === '0') throw new Error('공급자 어댑터가 꺼져 있습니다.');
    if (!id || !capabilities.stream || (session && !capabilities.resume) ||
        (signal && !capabilities.cancel)) throw new Error('지원하지 않는 실행 옵션입니다.');
    signal?.throwIfAborted();
    // 소유권 종류는 둘뿐: 외부 공급자 provider, 내장 CLI 채팅 chat.
    const lease = owner === 'chat' ? registry.reserve('chat', id, project) : registry.reserve('provider', id, project);
    let seq = 0, cursor=0, reconnect=false, handling=false, retries=0, reconnects=0;
    const canReconnect = (capabilities.reconnect || capabilities.resume) && typeof provider.reconnect === 'function';
    try {
      const controller=new AbortController();
      if(capabilities.cancel)signal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      // 취소를 받은 순간 소유권을 'stopping'으로(끝이 확인되면 cancelled). 어느 길로 취소해도 같다.
      signal?.addEventListener('abort',()=>lease.beginStop(),{once:true});
      const actions=capabilities.cancel?{cancel:()=>controller.abort()}:{};
      let started=false;
      // interrupt:true면 중단도 취소와 같은 길(내장 CLI는 프로세스 트리를 끝낸다).
      const start=(pid=null,{interrupt=false}={})=>{ if(started)return; started=true;
        lease.start(pid,interrupt&&actions.cancel?{...actions,interrupt:actions.cancel}:actions); };
      if(!provider.lateStart)start();
      let observed=false;
      for(let attempt=1;;attempt++) {
        try {
          const stream=reconnect ? provider.reconnect({id,session,after:cursor,signal})
            : provider.open({input,session,signal,id,attempt,started:start});
          for await (const event of ordered(stream,cursor)) {
            observed=true;
            handling=true;
            if(event.type==='limit')throw Object.assign(Error('공급자 한도 소진'),{code:'LIMIT'});
            signal?.throwIfAborted();
            if (event.type === 'tool') {
              const allowed = capabilities.approval && (await approve?.(event.request)) === true;
              await event.respond(allowed && !signal?.aborted);
              signal?.throwIfAborted();
            } else if (event.type === 'passthrough' && provider.passthrough === true) {
              await onEvent?.({id,seq:++seq,type:'passthrough',value:event.value});
            } else if (event.type === 'text' || (event.type === 'usage' && capabilities.usage)) {
              await onEvent?.({id,seq:++seq,type:event.type,value:event.value});
            } else throw new Error('지원하지 않는 공급자 이벤트입니다.');
            cursor=event.seq??0;
            handling=false;
          }
          break;
        } catch(error) {
          if (!handling && cursor>0 && canReconnect && reconnects<maxReconnects && !signal?.aborted && error.code==='STREAM_DISCONNECTED') {
            reconnect=true;
            await sleep(backoffMs*2**reconnects++);
            signal?.throwIfAborted();
            continue;
          }
          // Only an explicitly refused request is safe to retry.
          if(!retry || observed || retries>=maxRetries || error.code!=='NOT_ACCEPTED' || signal?.aborted)throw error;
          const wait=Number.isFinite(error.retryAfter)&&error.retryAfter>=0?Math.min(60000,error.retryAfter*1000):backoffMs*2**retries;
          retries++;
          await sleep(wait);
          signal?.throwIfAborted();
        }
      }
      signal?.throwIfAborted();
      lease.finish(doneState);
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
  function register(name,kind,transport,{label=null}={}) {
    if(!identifier.test(name)||['claude','codex','agy'].includes(name)||providers.has(name)||
       !['api','cli'].includes(kind)||typeof transport?.open!=='function')throw Error('공급자 등록 실패');
    const adapter=createAdapter(transport,registry);
    const entry={name,kind,label:typeof label==='string'&&label.trim()?label.trim().slice(0,40):name,...adapter};
    providers.set(name,entry);
    return ()=>{ if(providers.get(name)===entry)providers.delete(name); };
  }
  const view=({name,kind,label,capabilities,notes,reason})=>({name,kind,label,capabilities,...(notes?{notes}:{}),...(reason?{reason}:{})});
  return {register,get:name=>providers.get(name),
    list:()=>[...providers.values()].map(({name,kind,capabilities})=>({name,kind,capabilities})),
    // 내장(claude·codex·agy)과 등록한 공급자를 함께: 화면이 지원하지 않는 기능을 끄고 이유를 보이는 데 쓴다.
    describe:name=>BUILTIN[name]?view(BUILTIN[name]):providers.has(name)?view(providers.get(name)):null,
    catalog:()=>[...Object.values(BUILTIN),...providers.values()].map(view)};
}
module.exports = {createAdapter,createProviderRegistry,providers:createProviderRegistry(),CAPABILITY_KEYS,BUILTIN,capabilitiesOf};
