// Providers own transport and credentials. This layer never executes a tool itself.
const { runtime } = require('./execution-runtime.cjs');

function createAdapter(provider, registry = runtime) {
  const capabilities = Object.freeze(Object.fromEntries(
    ['stream','cancel','approval','usage','resume'].map(k => [k, provider.capabilities?.[k] === true])
  ));
  async function execute({id, input, session, signal, onEvent, approve}) {
    if (process.env.HERMIT_PROVIDER_ADAPTER === '0') throw new Error('공급자 어댑터가 꺼져 있습니다.');
    if (!id || !capabilities.stream || (session && !capabilities.resume) ||
        (signal && !capabilities.cancel)) throw new Error('지원하지 않는 실행 옵션입니다.');
    signal?.throwIfAborted();
    const lease = registry.reserve('provider', id);
    let seq = 0;
    try {
      lease.start(null);
      const stream = provider.open({input,session,signal});
      for await (const event of stream) {
        signal?.throwIfAborted();
        if (event.type === 'tool') {
          const allowed = capabilities.approval && (await approve?.(event.request)) === true;
          await event.respond(allowed && !signal?.aborted);
          signal?.throwIfAborted();
        } else if (event.type === 'text' || (event.type === 'usage' && capabilities.usage)) {
          await onEvent?.({id,seq:++seq,type:event.type,value:event.value});
        } else throw new Error('지원하지 않는 공급자 이벤트입니다.');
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
