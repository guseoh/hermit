const test = require('node:test');
const assert = require('node:assert/strict');

test('v2 대기열은 항목 소유권, 보류, 쓰기 실패와 재시작을 보존한다',async()=>{
  const db = new Map([['hermit-agent-queue-v1',JSON.stringify({a:['same','same']})]]);
  let fail = false;
  global.window = {};
  global.document = new EventTarget();
  Object.defineProperty(global,'localStorage',{configurable:true,value:{
    getItem:k=>db.get(k),removeItem:k=>db.delete(k),
    setItem(k,v){if(fail) throw Error('full'); db.set(k,v);}
  }});
  const {restoreQueue,queueV2Key} = await import('../renderer/agents/turns-queue.mjs?journal');
  const q = window.hermitAgentTurns;
  const read = ()=>JSON.parse(db.get(queueV2Key));
  const ids = read().queues.a.map(i=>i.queueItemId);
  assert.notEqual(ids[0],ids[1]);
  assert.ok(q.reserveTransfer('a','b'));
  assert.equal(q.removeAt('a',0),false);
  assert.ok(q.enqueuePrompt('a','later'));
  assert.deepEqual(restoreQueue(localStorage).paused,['a']);
  fail = true;
  assert.equal(q.finishTransfer('b',true),false);
  assert.deepEqual(q.getQueue('a'),['same','same','later']);
  fail = false;
  assert.ok(q.finishTransfer('b',true));
  assert.deepEqual(read().queues.b.map(i=>i.queueItemId),ids);
  assert.deepEqual(q.getQueue('a'),['later']);
  assert.equal(q.setQueue('b',Array(19).fill('extra')),false);
  q.setPaused('b',true);
  q.reserveTransfer('b','c');
  q.finishTransfer('c',true);
  assert.equal(q.isPaused('c'),true);
  const pane = {running:true,runId:'old'};
  let calls = 0;
  window.ptyBridge = {pasteToActiveTerminal:()=>++calls};
  q.dispatchNext({id:'a'},pane,1);
  pane.runId='new';
  await new Promise(r=>setTimeout(r,20));
  assert.equal(calls,0);
  window.ptyBridge.pasteToActiveTerminal=async()=>{
    calls++;
    fail=true;
    return false;
  };
  q.dispatchNext({id:'a'},pane,1);
  await new Promise(r=>setTimeout(r,30));
  assert.equal(calls,1);
  assert.equal(q.isPaused('a'),true);
  assert.ok(restoreQueue(localStorage).paused.includes('a'));
  assert.equal(q.dispatchNext({id:'a'},pane,1),false);
  assert.deepEqual(q.getQueue('a'),['later']);
});
