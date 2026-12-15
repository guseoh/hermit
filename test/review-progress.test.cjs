const test = require('node:test');
const assert = require('node:assert/strict');
const progress = import('../renderer/core/review-progress.mjs');
test('process and expired screens do not imply work', async () => {
  const {signal} = await progress;
  const item = {agent:'codex',state:'running',pane:{detectedAt:1}};
  assert.match(signal(item),/작업 신호 없음/);
  Object.assign(item,{state:'waiting',evidenceSource:'screen'});
  assert.match(signal(item,2),/화면 추정/);
  assert.match(signal(item,999999),/작업 신호 없음/);
});
test('dependency levels, retry, cycle and overflow', async () => {
  const {progressModel,linkedRuns} = await progress;
  const run = {nodes:Array.from({length:4},(_,i)=>({id:String(i),title:String(i),status:'done',dependsOn:[]}))};
  assert.equal(progressModel(run).levels[0].length,4);
  run.nodes[2].dependsOn=['0','1'];
  Object.assign(run.nodes[1],{status:'failed',taskId:'a'});
  assert.equal(linkedRuns([run],'b').length,0);
  assert.equal(progressModel(run).progress,'3/4');
  Object.assign(run.nodes[1],{status:'running',attempt:2});
  assert.equal(progressModel(run).progress,'3/4');
  run.nodes[0].dependsOn=['2'];
  assert.match(progressModel(run).error,/순환/);
  run.nodes=Array.from({length:30},(_,i)=>({id:String(i)}));
  assert.equal(progressModel(run).levels.length,30);
  assert.match(progressModel(run).error,/한도/);
});
test('turn events merge and retain latest timestamp',async()=>{
  const {activityRows}=await progress;
  const turns=[{id:'a',startedAt:1,endedAt:3},{id:'a',startedAt:1}];
  assert.deepEqual(activityRows({turns},[]).map(e=>e.at),[3]);
});
