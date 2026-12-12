const { randomUUID } = require('node:crypto');

// The owner reserves a slot before asynchronous discovery. Stale callbacks carry
// their original lease, so they cannot write to a reused pane/chat identifier.
// phase는 실행기 공통 상태, state는 기존 상태 파이프의 호환 값이다.
const transitions = {
  reserved:['starting'], starting:['running','ending'], running:['ending'], ending:['ended','failed']
};
function move(entry, phase) {
  if (!transitions[entry.phase]?.includes(phase)) throw Error('잘못된 실행 상태 전이입니다.');
  entry.phase=phase;
}
function createRuntime() {
  const live = new Map(), listeners = new Set(), controls = new Map(), history = [];
  let seq = 0;
  function emit(entry) {
    entry.seq = ++seq;
    const event = Object.freeze({...entry});
    history.push(event);
    if (history.length>512) history.shift();
    for (const listener of listeners) {
      try {listener(event);} catch { /* A view cannot terminate its execution. */ }
    }
  }
  function reserve(kind, id, project = null) {
    const key = kind + ':' + id;
    if (live.has(key)) throw new Error('이미 실행 중인 대상입니다.');
    const entry = {kind, id, project, generation:randomUUID(), state:'starting', startedAt:Date.now()};
    entry.phase='reserved';
    move(entry,'starting');
    live.set(key,entry);
    emit(entry);
    const current = () => live.get(key) === entry;
    const invoke = (op,...args)=>service.command({kind,id,generation:entry.generation,op,args});
    return {
      current, kind, generation:entry.generation,
      get capabilities() {
        const actions=controls.get(entry.generation);
        return Object.freeze(Object.fromEntries(['resize','input','interrupt','cancel','resume'].map(op=>[op,!!actions?.[op]])));
      },
      input:text=>invoke('input',text), resize:(cols,rows)=>invoke('resize',cols,rows),
      interrupt:()=>invoke('interrupt'), cancel:()=>invoke('cancel'),
      dispose:()=>current() && entry.phase!=='ending' && invoke('cancel'),
      get stopping() { return entry.phase==='ending'; },
      beginStop() {
        if (!current() || entry.phase==='ending') return false;
        move(entry,'ending');
        entry.state='stopping';
        controls.delete(entry.generation);
        entry.capabilities=Object.freeze([]);
        emit(entry);
        return true;
      },
      reconnect(after=0) {
        const result=service.reconnect(after);
        const field=result.reset?'executions':'events';
        return {...result,[field]:result[field].filter(e=>e.generation===entry.generation)};
      },
      start(pid, actions={}) {
        if (!current()) throw new Error('취소된 실행입니다.');
        if(entry.state!=='starting')throw Error('이미 시작된 실행입니다.');
        if(Object.values(actions).some(handler=>typeof handler!=='function'))throw Error('잘못된 실행 명령입니다.');
        move(entry,'running');
        controls.set(entry.generation,Object.freeze({...actions}));
        Object.assign(entry,{pid,state:'alive',startupMs:Date.now()-entry.startedAt,
          capabilities:Object.freeze(Object.keys(actions))});
        emit(entry);
      },
      finish(state = 'exited') {
        if (!current()) return;
        if(!['done','exited','cancelled','failed'].includes(state))throw Error('잘못된 종료 상태입니다.');
        if (entry.phase!=='ending') move(entry,'ending');
        move(entry,state==='failed'?'failed':'ended');
        live.delete(key);
        controls.delete(entry.generation);
        entry.state = state;
        emit(entry);
      }
    };
  }
  const service = {
    reserve,
    command({kind,id,generation,op,args=[]}) {
      const entry=live.get(kind+':'+id);
      if (!entry || generation!==entry.generation) throw Error('실행 대상이 바뀌었습니다.');
      const actions=controls.get(generation);
      if (!actions || !Object.hasOwn(actions,op)) throw Error('지원하지 않는 실행 명령입니다.');
      return actions[op](...args);
    },
    // 실행 세대에 붙는 식별자만 적는다(상태·소유권은 바꾸지 않는다). 값이 같으면 사건을 내지 않는다.
    annotate(kind,id,fields={}) {
      const entry=live.get(kind+':'+id);
      if(!entry)return false;
      let changed=false;
      for(const key of ['executionId','turnId']){
        if(!Object.hasOwn(fields,key))continue;
        const value=fields[key];
        if(value!==null&&(typeof value!=='string'||value.length>120))throw Error('잘못된 실행 식별자입니다.');
        if(entry[key]!==value){entry[key]=value;changed=true;}
      }
      if(changed)emit(entry);
      return changed;
    },
    reconnect(after=0) {
      if (!Number.isSafeInteger(after) || after<0 || after>seq || after<(history[0]?.seq??1)-1)
        return {reset:true,...this.inspect()};
      return {seq,reset:false,events:history.filter(e=>e.seq>after)};
    },
    inspect: () => ({seq, executions:[...live.values()].map(e => ({...e}))}),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
  return service;
}
module.exports = {createRuntime, runtime:createRuntime()};
