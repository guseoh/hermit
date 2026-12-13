const test=require('node:test');
const assert=require('node:assert/strict');
test('stale approval, duplicate command and interrupted merge',async()=>{
  const {claim,restoreCommands,externalWrite}=await import('../renderer/agents/run-command.mjs');
  const run={status:'ready'}, record={run},cmd={version:1,id:'a',op:'approve',expected:'B/1'};
  assert.equal(claim(run,cmd,'B/2'),null);
  assert.ok(claim(run,cmd,'B/1'));
  assert.equal(claim(run,cmd,'B/1'),null);
  let calls=0;
  const save=r=>r.saveChain=Promise.resolve();
  const merge=()=>externalWrite(record,'merge',save,()=>{calls++;throw Error('lost')});
  record.saveFailed=true;
  await assert.rejects(merge);
  record.saveFailed=false;
  await assert.rejects(merge);
  run.commands=restoreCommands(run.commands);
  await assert.rejects(merge);
  assert.equal(calls,1);
});
test('handoff metadata distinguishes unknown from clean and masks credentials',async()=>{
  const {contextManifest,protectHandoff}=await import('../renderer/agents/handoff-format.mjs');
  const m=contextManifest({isWorktree:true,baseline:{sha:'abcd'}},new Set(['git']),[{id:'notes'}]);
  assert.equal(m.dirty,null);
  assert.equal(m.baseSha,'abcd');
  assert.deepEqual(m.omitted,['notes']);
  assert.doesNotMatch(protectHandoff('API_KEY=sensitive\nhttps://test:sensitive@example.com\nBearer sensitive'),/sensitive/);
});

test('공통 명령 버전과 응답 유실 후 읽기 전용 복구',async()=>{
  const {actionCommand,claim,reconcileMerge,externalWrite}=await import('../renderer/agents/run-command.mjs');
  const run={status:'integrating',integration:{headSha:'target'}},record={run};
  const a=actionCommand(run,'approve','b/1'),b=actionCommand(run,'retry','b/1');
  assert.ok(claim(run,a,'b/1'));
  assert.equal(claim(run,b,'b/1'),null);
  assert.equal(claim(run,{...a,expectedVersion:1},'b/1'),null);
  const save=()=>record.saveChain=Promise.resolve();
  let writes=0,reads=0;
  await assert.rejects(externalWrite(record,'merge',save,()=>{writes++;throw Error('lost')}));
  const read=async spec=>{reads++;return {ok:true,headSha:spec.headSha}};
  assert.ok(await reconcileMerge(record,save,read));
  assert.equal(await reconcileMerge(record,save,read),null);
  assert.deepEqual([run.status,writes,reads],['completed',1,1]);
});
