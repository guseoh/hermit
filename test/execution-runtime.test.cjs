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
