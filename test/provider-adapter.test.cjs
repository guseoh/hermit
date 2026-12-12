const test = require('node:test');
const assert = require('node:assert/strict');
const {createAdapter} = require('../main/provider-adapter.cjs');
const {createRuntime} = require('../main/execution-runtime.cjs');

test('공급자 이벤트는 순서를 유지하고 명시적으로 승인한 도구만 허용한다', async () => {
  const seen = [], approvals = [], registry = createRuntime();
  const adapter = createAdapter({
    capabilities:{stream:true, usage:true, approval:true, cancel:true},
    async *open() {
      yield {type:'text',value:'ok'};
      yield {type:'tool',request:'tool',respond:v=>approvals.push(v)};
      yield {type:'usage',value:5};
    }
  },registry);
  const req = {id:'run',onEvent:e=>seen.push(e.seq)};
  await adapter.execute(req);
  await adapter.execute({...req,approve:()=>true});
  assert.deepEqual(approvals,[false,true]);
  assert.deepEqual(seen,[1,2,1,2]);
  await assert.rejects(adapter.execute({...req,session:'missing'}));
  const ctrl = new AbortController();
  await assert.rejects(adapter.execute({...req, signal:ctrl.signal,onEvent:()=>ctrl.abort()}),{name:'AbortError'});
  assert.deepEqual(registry.inspect().executions,[]);
});
