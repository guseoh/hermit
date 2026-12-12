const { randomUUID } = require('node:crypto');

// The owner reserves a slot before asynchronous discovery. Stale callbacks carry
// their original lease, so they cannot write to a reused pane/chat identifier.
function createRuntime() {
  const live = new Map(), listeners = new Set();
  let seq = 0;
  function emit(entry) {
    entry.seq = ++seq;
    for (const listener of listeners) listener({...entry});
  }
  function reserve(kind, id) {
    const key = kind + ':' + id;
    if (live.has(key)) throw new Error('이미 실행 중인 대상입니다.');
    const entry = {kind, id, generation:randomUUID(), state:'starting', startedAt:Date.now()};
    live.set(key,entry);
    emit(entry);
    const current = () => live.get(key) === entry;
    return {
      current,
      start(pid) {
        if (!current()) throw new Error('취소된 실행입니다.');
        Object.assign(entry,{pid,state:'alive'});
        emit(entry);
      },
      finish(state = 'exited') {
        if (!current()) return;
        live.delete(key);
        entry.state = state;
        emit(entry);
      }
    };
  }
  return {
    reserve,
    inspect: () => ({seq, executions:[...live.values()].map(e => ({...e}))}),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  };
}
module.exports = {createRuntime, runtime:createRuntime()};
