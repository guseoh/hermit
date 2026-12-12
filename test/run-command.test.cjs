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
