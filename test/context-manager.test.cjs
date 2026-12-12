const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {findClaudeTranscript,findCodexTranscript,encodeClaudeProjectDir}=require('../main/handoff-context.cjs');

test('missing transcript and foreign worktree do not select another session',async t=>{
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'hermit-context-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const id=randomUUID(),cwd=path.join(root,'a'),other=path.join(root,'b');
  const files=path.join(root,'sessions'),folder=path.join(root,'projects',encodeClaudeProjectDir(cwd));
  await fs.mkdir(files);
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(files,id+'.jsonl'),JSON.stringify({type:'session_meta',payload:{cwd}}));
  await fs.writeFile(path.join(folder,id+'.jsonl'),'{}');
  for(const find of [findClaudeTranscript,findCodexTranscript]){
    assert.ok(await find(cwd,id,root));
    assert.equal(await find(other,id,root),null);
    assert.equal(await find(cwd,randomUUID(),root),null);
  }
});
test('manual and automatic scopes use the same budget and exclude unselected data',async()=>{
  const tools=await import('../renderer/agents/quota-watch.mjs');
  const {prepareContext}=await import('../renderer/agents/context-manager.mjs');
  const inputs={context:{source:'codex-jsonl',lastAssistantSummary:'legacy progress',git:{headSha:'a'.repeat(40),statusKnown:false,statusFiles:[]}},
    toProvider:'claude',comparePrompt:'API_KEY=hidden_value',queuedPrompts:['queue-secret'],notes:[{text:'private-note'}],recentTerminal:'x'.repeat(30000)};
  const selected=new Set(['session','git','goal','terminal','queue']);
  const result=prepareContext(inputs,selected,'agy',tools);
  assert.equal(result.manifest.dirty,null);
  assert.equal(result.manifest.target,'agy');
  assert.equal(result.manifest.verified,null);
  assert.match(result.text,/legacy progress/);
  assert.doesNotMatch(result.text,/hidden_value|queue-secret|private-note/);
  assert.ok(result.text.length<=6000);
  assert.deepEqual(prepareContext(inputs,selected,'agy',tools).manifest,result.manifest);
});
