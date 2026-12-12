const test = require('node:test');
const assert = require('node:assert/strict');
const { createRuntime } = require('../main/execution-runtime.cjs');
test('종료된 실행은 재사용한 ID를 변경할 수 없다', () => {
  const service = createRuntime(), events = [];
  const off = service.subscribe(event => events.push(event));
  const first = service.reserve('pty','A');
  assert.throws(() => service.reserve('pty','A'));
  first.start(40);
  first.finish();
  const second = service.reserve('pty','A');
  first.finish();
  assert.equal(first.current(),false);
  assert.equal(service.inspect().executions.length,1);
  assert.notEqual(events[0].generation,events.at(-1).generation);
  assert.deepEqual(events.map(e=>e.seq),[1,2,3,4]);
  off();
  second.finish();
});

for (const kind of ['pty','chat']) test(kind + ' control and bounded reconnect', () => {
  const r = createRuntime(), lease = r.reserve(kind,'pane');
  let interrupts = 0;
  lease.start(1,{interrupt:()=>++interrupts,...(kind==='pty'?{resize:w=>w}:{})});
  const [entry] = r.reconnect(1).events;
  r.command({...entry,op:'interrupt'});
  assert.equal(interrupts,1);
  const resize=()=>r.command({...entry,op:'resize',args:[80]});
  if(kind==='pty') assert.equal(resize(),80);
  else assert.throws(resize,/지원/);
  lease.finish();
  assert.throws(()=>r.command({...entry,op:'interrupt'}));
  for(let i=0;i<260;i++)r.reserve(kind,'pane').finish();
  assert.deepEqual(r.reconnect(1),{reset:true,seq:523,executions:[]});
});

test('runtime does not replace capabilities or admit invalid terminal states',()=>{
  const r=createRuntime(),lease=r.reserve('chat','a');
  lease.start(2,{cancel:()=>true});
  assert.throws(()=>lease.start(3));
  assert.throws(()=>lease.finish('alive'));
  assert.equal(r.inspect().executions[0].pid,2);
  lease.finish('cancelled');
});

test('T02: annotate는 실행 세대에 에이전트 실행·턴 ID만 적고, 같은 값이면 사건을 내지 않는다',()=>{
  const {createRuntime}=require('../main/execution-runtime.cjs');
  const runtime=createRuntime();
  const events=[];
  runtime.subscribe(event=>events.push(event));
  const lease=runtime.reserve('pty','pane-1');
  lease.start(42,{});
  const before=events.length;
  assert.equal(runtime.annotate('pty','pane-1',{executionId:'run-a',turnId:'run-a:t1',state:'exited'}),true);
  assert.equal(runtime.inspect().executions[0].executionId,'run-a');
  assert.equal(runtime.inspect().executions[0].state,'alive','상태는 바꾸지 않는다');
  assert.equal(runtime.annotate('pty','pane-1',{executionId:'run-a'}),false);
  assert.equal(events.length,before+1);
  assert.equal(runtime.annotate('pty','missing',{executionId:'x'}),false);
  assert.throws(()=>runtime.annotate('pty','pane-1',{executionId:{}}));
  lease.finish('exited');
  assert.equal(runtime.annotate('pty','pane-1',{executionId:'run-b'}),false,'끝난 세대에는 적지 않는다');
});

for(const kind of ['pty','chat'])test(kind+' 소유자와 구독자 분리 및 기존 상태 호환',()=>{
  const r=createRuntime(),a=[],b=[],calls=[];
  const off=r.subscribe(e=>a.push(e.state));
  r.subscribe(e=>b.push(e.phase));
  const owner=r.reserve(kind,'id');
  owner.start(1,{interrupt:()=>calls.push('stop'),cancel:()=>owner.finish('cancelled'),
    ...(kind==='pty'?{input:v=>calls.push(v),resize:w=>calls.push(w)}:{})});
  off();
  assert.equal(owner.capabilities.resize,kind==='pty');
  if(kind==='pty'){owner.input('text');owner.resize(80,25);}
  else assert.throws(()=>owner.resize(80,25),/지원/);
  owner.interrupt();
  owner.dispose();
  assert.equal(owner.dispose(),false);
  assert.deepEqual(calls,kind==='pty'?['text',80,'stop']:['stop']);
  assert.deepEqual(a,['starting','alive']);
  assert.deepEqual(b,['starting','running','ended']);
  r.reserve(kind,'id').finish('failed');
  assert.deepEqual(owner.reconnect().events.map(e=>e.state),['starting','alive','cancelled']);
  assert.throws(()=>owner.interrupt(),/바뀌/);
});

for (const kind of ['pty','chat']) test(kind+' 종료 요청과 실제 종료 사이에는 소유권을 넘기지 않는다',()=>{
  const r=createRuntime(),states=[],calls=[];
  const lease=r.reserve(kind,'same');
  r.subscribe(e=>states.push(e.state));
  lease.start(20,{cancel:()=>{lease.beginStop();calls.push('stop')},input:()=>calls.push('input')});
  lease.dispose();
  assert.equal(lease.stopping,true);
  assert.equal(lease.current(),true);
  assert.equal(lease.dispose(),false);
  assert.throws(()=>lease.input('late'));
  assert.throws(()=>r.reserve(kind,'same'));
  assert.deepEqual(states,['alive','stopping']);
  lease.finish('cancelled');
  const next=r.reserve(kind,'same');
  lease.finish('failed');
  assert.ok(next.current());
  assert.deepEqual(calls,['stop']);
  assert.deepEqual(states,['alive','stopping','cancelled','starting']);
  next.finish('cancelled');
});
