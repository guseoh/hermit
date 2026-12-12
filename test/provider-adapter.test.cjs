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

test('stream reordering and retry only on refusal',async()=>{
  const values=[],calls=[];
  const provider=createAdapter({capabilities:{stream:true},async *open({attempt,input}) {
    calls.push(attempt);
    if(input==='limit'){yield {type:'limit'};return;}
    if(attempt===1)throw Object.assign(Error('refused'),{code:'NOT_ACCEPTED'});
    for(const seq of [2,1,2,3])yield {seq,type:'text',value:seq};
  }});
  const req={id:'mock',retry:true,onEvent:e=>values.push(e.value)};
  await provider.execute(req);
  await assert.rejects(provider.execute({...req,input:'limit'}),{code:'LIMIT'});
  assert.deepEqual(calls,[1,2,1]);
  assert.deepEqual(values,[1,2,3]);
});
test('remote lost reply is reconciled by id, no resend or foreign transfer',async()=>{
  const {createRemoteSession}=require('../main/remote-session.cjs');
  const target={alias:'build',workspace:'/remote/demo',baseSha:'a'.repeat(40)};
  let now=1,count=0,sha=target.baseSha;
  const remote=createRemoteSession({...target,expiresAt:5,operations:['start']},{
    inspect:async(alias,id)=>({...target,id,baseSha:sha,state:count?'running':'absent',seq:count}),
    send:async()=>{count++;throw Error('lost');}
  },()=>now);
  const confirmed={...target,id:'run',op:'start',files:['app/main.js']};
  const req={...confirmed,confirmed};
  await assert.rejects(remote.command({...req,files:['../outside']}));
  await assert.rejects(remote.command({...req,confirmed:null}));
  sha='b'.repeat(40);
  await assert.rejects(remote.command(req));
  sha=target.baseSha;
  assert.equal((await remote.command(req)).state,'running');
  await remote.command(req);
  now=5;
  await assert.rejects(remote.command(req));
  assert.equal(count,1);
});

test('CLI and API registry reconnect through chat without duplicating text or charging missing usage',async()=>{
  const {createProviderRegistry}=require('../main/provider-adapter.cjs');
  const {createChatRunner}=require('../main/chat-runner.cjs');
  const providers=createProviderRegistry(createRuntime());
  for(const kind of ['cli','api']){
    const name='demo-'+kind,events=[];
    providers.register(name,kind,{
      capabilities:{stream:true,usage:true,resume:true,cancel:true},
      async *open(){
        yield {seq:1,type:'text',value:'one'};
        throw Object.assign(Error('offline'),{code:'STREAM_DISCONNECTED'});
      },
      async *reconnect({after}){
        assert.equal(after,1);
        yield {seq:1,type:'text',value:'duplicate'};
        yield {seq:2,type:'text',value:'two'};
        yield {seq:3,type:'usage',value:{costUsd:1}};
        yield {seq:4,type:'usage',value:{}};
      }
    });
    let finish;
    const done=new Promise(resolve=>{finish=resolve;});
    const runner=createChatRunner({providers,sendEvent:e=>{events.push(e);if(e.type!=='delta')finish(e);}});
    await runner.send({chatId:'test',provider:name,prompt:'fixture'});
    const result=await done;
    assert.equal(result.type,'done');
    assert.equal(result.costUsd,null);
    assert.deepEqual(events.slice(0,2).map(e=>e.text),['one','two']);
    assert.equal(runner.activeCount(),0);
  }
  assert.equal(providers.list().length,2);
  assert.throws(()=>providers.register('claude','cli',{open(){}}));
});
test('remote output resumes after cursor, suppresses duplicates and marks gaps',async()=>{
  const {createRemoteSession}=require('../main/remote-session.cjs');
  const registration={alias:'build',workspace:'/remote',baseSha:'a'.repeat(40),operations:['events'],expiresAt:10};
  const row={...registration,id:'R'};
  let connects=0;
  const remote=createRemoteSession(registration,{
    inspect:async()=>row,async *events({after}){
      connects++;
      yield {...row,seq:1};
      if(!after)throw Object.assign(Error('offline'),{code:'STREAM_DISCONNECTED'});
      yield {...row,seq:3};
    }
  },()=>1);
  const events=[];
  for await(const event of remote.events('R'))events.push(event.seq??event.type);
  assert.deepEqual(events,[1,'gap',3]);
  assert.equal(connects,2);
});
