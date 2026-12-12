const test=require('node:test');
const assert=require('node:assert/strict');
test('재시도 세션 차액과 미확인 비용',async()=>{
  const {attemptUsage,attemptTotals}=await import('../renderer/core/workflow-cost.mjs');
  const first={sessionId:'s',input:30,output:10,estimatedCostUsd:2};
  const next={sessionId:'s',input:50,output:15,estimatedCostUsd:3};
  const rows=[{usage:attemptUsage(first)},{usage:attemptUsage(next,first)}];
  assert.deepEqual(rows[1].usage,{input:20,output:5,usd:1,costStatus:'estimated'});
  assert.equal(attemptTotals(rows).totalUsd,3);
  rows.push({usage:attemptUsage({...next,sessionId:'new'},first)});
  assert.deepEqual(attemptTotals(rows),{knownUsd:3,unknown:1,totalUsd:null});
  assert.equal(attemptUsage(null).costStatus,'unknown');
});
