const test = require('node:test');
const assert = require('node:assert/strict');
test('인계는 같은 실행의 새 턴에서만 확정하고 실패 전에는 원본 큐를 유지한다', async () => {
  const { advance } = await import('../renderer/agents/deliveries.mjs');
  const { transferQueue } = await import('../renderer/agents/turns-queue.mjs');
  const d = { state: 'sent', executionId: 'r', toPaneId: 'p', at: 10 };
  const run = { id: 'r', paneId: 'p', status: 'working', turnStartedAt: 11 };
  for (const patch of [{id:'old'}, {turnStartedAt:9}, {paneId:'other'}])
    assert.equal(advance(d, {...run,...patch}), d);
  assert.equal(advance(d, run).state, 'accepted');
  assert.equal(advance(d, {...run,status:'ended',turnStartedAt:null}).state, 'failed');
  assert.equal(advance(d, {...run,status:'unknown',turnStartedAt:null}).state, 'uncertain');
  const queues = {a:['same','same','later'], b:['existing']};
  assert.deepEqual(transferQueue(queues,'a','b',['same','same']), {a:['later'],b:['existing','same','same']});
  assert.equal(transferQueue(queues,'a','b',['changed']), null);
  assert.equal(transferQueue({...queues,b:Array(20).fill('x')},'a','b',['same']), null);
  assert.equal(queues.a.length,3);
});
