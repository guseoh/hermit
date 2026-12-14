const test=require('node:test');
const assert=require('node:assert/strict');
const {createServiceHost}=require('../main/service/host.cjs');

test('execution path weights current attempts only and tolerates unordered levels', async()=>{
  const {executionPath}=await import('../renderer/core/execution-path.mjs');
  const node=(id,dependsOn,ms)=>({id,dependsOn,attempt:2,history:[{attempt:1,startedAt:0,endedAt:900},{attempt:2,startedAt:10,endedAt:10+ms}]});
  assert.deepEqual(executionPath([node('join',['b','a'],5),node('a',[],10),node('b',[],3)]),{ids:['a','join'],ms:15});
  assert.equal(executionPath([{id:'x',attempt:1,history:[{attempt:1,startedAt:42}]}]).ms,0);
});

test('required profile rejects absent config and cannot skip, optional plan remains compatible',async()=>{
  const {validatePlan,createDagRun,applyNodeEvent}=await import('../renderer/core/dag.mjs');
  const plan={nodes:[{id:'one',instruction:'check',verify:{profile:'unit',required:true}}]};
  assert.equal(validatePlan(plan,{profiles:[]}).ok,false);
  const run=createDagRun({plan,ctx:{profiles:['unit']}});
  assert.equal(applyNodeEvent(run,{type:'skip',nodeId:'one'}).ok,false);
  const n=run.nodes[0];
  n.status='ready';
  n.verifyResult={verdict:'통과'};
  assert.ok(applyNodeEvent(run,{type:'start',nodeId:'one'}).ok);
  assert.equal(n.verifyResult,null);
  plan.nodes[0].verify.required=false;
  assert.ok(validatePlan(plan,{profiles:[]}).ok);
});

test('live chat event survives empty replay response',async t=>{
  let emit;
  const seen=[];
  const host=createServiceHost({
    ensureImpl:async()=>({info:{}}),
    connectImpl:async(_,opts)=>{
      emit=opts.onEvent;
      return {hello:{epoch:'a',serviceVersion:'0.0.0'},close(){},request:async method=>{
        if(method==='chat-replay'){
          emit('chat',{chatId:'c',type:'delta'},{seq:1});
          return {events:[],active:true};
        }
        return {};
      }};
    },onChat:e=>seen.push(e.type)
  });
  t.after(()=>host.stop());
  await host.start();
  await host.chatReplay('c');
  assert.deepEqual(seen,['delta']);
});

test('a repair preserves sibling work and gates both the fix and the next attempt',async()=>{
  const {createDagRun,addRepair,nextRunnable}=await import('../renderer/core/dag.mjs');
  const nodes=['a','b','c'].map(id=>({id,instruction:id,scope:{write:[id+'/**']},dependsOn:id==='c'?['b']:[]}));
  const run=createDagRun({plan:{nodes}});
  const [a,b,c]=run.nodes;
  a.status='done'; b.status='failed'; run.status='blocked';
  assert.equal(addRepair(run,'b',''),false);
  assert.ok(addRepair(run,'b','fix test setup'));
  assert.deepEqual(nextRunnable(run),[]);
  assert.equal(a.status,'done');
  assert.equal(b.status,'pending');
  assert.equal(c.status,'pending');
  assert.equal(run.nodes[3].blockedReason,'gate');
  run.nodes[3].status='done';
  assert.deepEqual(nextRunnable(run),[]);
  assert.equal(b.blockedReason,'gate');
  assert.equal(addRepair(run,'b','duplicate'),false);
});
