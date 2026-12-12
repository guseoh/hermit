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

test('manual paste requires Enter, a different turn cannot finish the delivery',async()=>{
  const {advance}=await import('../renderer/agents/deliveries.mjs');
  const pasted={state:'pasted',executionId:'one',toPaneId:'P',toTaskId:'T',at:4};
  const run={id:'one',turnId:'one:1',paneId:'P',status:'working',turnStartedAt:5};
  assert.equal(advance(pasted,run,'T'),pasted);
  const sent={...pasted,state:'sent'};
  assert.equal(advance(sent,run,'foreign'),sent);
  const accepted=advance(sent,run,'T');
  assert.equal(accepted.turnId,'one:1');
  assert.equal(advance(accepted,{...run,turnId:'one:2',status:'done'},'T'),accepted);
  assert.equal(advance(accepted,{...run,status:'done'},'T').state,'done');
});

test('edited or detached delivery holds original queue and rejects late inputs',async()=>{
  const events=[], transfers=[];
  global.api={onRunUpdate:fn=>events.push(fn)};
  global.localStorage={getItem:()=>null,setItem:()=>{}};
  global.document=new EventTarget();
  global.window={hermitAgentTurns:{finishTransfer:(...args)=>transfers.push(args)}};
  const task={id:'T'},pane={id:'P',tab:{task},runId:'R'};
  global.panes=new Map([['P',pane]]);
  await import('../renderer/agents/deliveries.mjs?isolated');
  const d=window.hermitDeliveries;
  for(const id of ['edit','exit','auto']){
    d.record({id,pane,task,kind:'handoff',preparing:true});
    d.update(id,'pasted','R');
    assert.ok(d.canSubmit(id));
    if(id==='edit') d.input(pane,'x');
    if(id==='exit') d.detach('P');
    d.input(pane,'\r',true);
    assert.equal(d.canSubmit(id),false);
    events[0]({id:'R',paneId:'P',turnId:id,status:'working',turnStartedAt:Date.now()});
  }
  assert.deepEqual(transfers,[['T',null],['T',null],['T',true]]);
  assert.deepEqual(d.list().map(i=>i.state),['uncertain','uncertain','accepted']);
});
