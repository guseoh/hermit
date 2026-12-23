const test = require('node:test');
const assert = require('node:assert/strict');
const progress = import('../renderer/core/review-progress.mjs');
test('process and expired screens do not imply work', async () => {
  const {signal} = await progress;
  const item = {agent:'codex',state:'idle',noSignal:true,pane:{detectedAt:1}};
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
test('direct edge highlight and parallel level layout rules', async () => {
  const { directEdgeHighlight, levelLayout } = await progress;
  assert.equal(directEdgeHighlight('a', 'b', 'a'), true);
  assert.equal(directEdgeHighlight('a', 'b', 'b'), true);
  assert.equal(directEdgeHighlight('a', 'b', 'c'), false);
  assert.equal(directEdgeHighlight('a', 'b', null), false);
  assert.equal(levelLayout([{ id: '1' }], false), 'single');
  assert.equal(levelLayout([{ id: '1' }, { id: '2' }], false), 'pair');
  assert.equal(levelLayout([{ id: '1' }, { id: '2' }, { id: '3' }], false), 'list');
  assert.equal(levelLayout([{ id: '1' }, { id: '2' }], true), 'list');
});
test('activityRows merges tool start/end events from run and chat turns in descending time', async () => {
  const { activityRows } = await progress;
  const run = {
    tools: [
      { id: 't1', name: 'Read', target: 'a.js', startedAt: 10, done: false },
      { id: 't1', name: 'Read', target: 'a.js', startedAt: 10, endedAt: 25, done: true }
    ]
  };
  const chatTurns = [
    { id: 'c1', startedAt: 5, tools: [{ id: 'ct1', name: 'Edit', startedAt: 15, endedAt: 30, done: true }] }
  ];
  const records = [{ id: 'r1', at: 20, label: 'npm test' }];
  const rows = activityRows(run, records, chatTurns);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.at), [30, 25, 20]);
  assert.match(rows[0].text, /Edit · 완료/);
  assert.match(rows[1].text, /a\.js · 완료/);
  assert.equal(rows[2].result, true);
});
test('diffMeterCounts produces 5-slot proportional add/del/rest bars', async () => {
  const { diffMeterCounts } = await progress;
  assert.deepEqual(diffMeterCounts(0, 0), { add: 0, del: 0, rest: 5 });
  const m1 = diffMeterCounts(12, 3);
  assert.equal(m1.add + m1.del + m1.rest, 5);
  assert.ok(m1.add >= 1 && m1.del >= 1);
  const m2 = diffMeterCounts(200, 0);
  assert.deepEqual(m2, { add: 5, del: 0, rest: 0 });
});
