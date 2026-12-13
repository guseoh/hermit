const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {collectHandoffContext}=require('../main/handoff-context.cjs');
test('삭제된 세션과 다른 작업 트리는 본문 제외 및 사유 구분',async t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'handoff-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const dir=path.join(root,'sessions'),threadId=crypto.randomUUID();
  fs.mkdirSync(dir);
  const read=()=>collectHandoffContext({provider:'codex',cwd:path.join(root,'missing'),threadId,codexHomeDir:root});
  assert.deepEqual((await read()).omissions,['session-missing']);
  fs.writeFileSync(path.join(dir,threadId+'.jsonl'),JSON.stringify({cwd:root}));
  const ctx=await read();
  assert.deepEqual(ctx.omissions,['worktree-mismatch']);
  assert.equal(ctx.transcriptPath,null);
});
test('구형 답변, 출처, 글자·토큰 예산과 큐 격리',async()=>{
  const {prepareContext}=await import('../renderer/agents/context-manager.mjs');
  const tools=await import('../renderer/agents/quota-watch.mjs');
  const inputs={context:{lastAssistantSummary:'예전 답변',git:{headSha:'abc'}},comparePrompt:'goal',
    gitSnapshot:{files:[{name:'file.js'}]},queuedPrompts:['not-in-body'],maxTokens:200,
    recentTerminal:'token=private\n'+'한글\n'.repeat(4000)+'https://site/path?secret=hidden'};
  const scope=new Set(['git','session','goal','terminal','queue']);
  const {data,text,manifest}=prepareContext(inputs,scope,'codex',tools);
  assert.deepEqual([data.done,data.baseSha,data.uncommitted,data.verification.unverified],['예전 답변','abc',true,true]);
  assert.equal(manifest.version,3);
  assert.ok(manifest.sources.some(s=>s.startsWith('terminal:')));
  assert.ok(tools.estimateTokens(text)<=200);
  assert.doesNotMatch(JSON.stringify({text,data,manifest}),/private|hidden|not-in-body/);
  const other=prepareContext({...inputs,verification:{result:'통과'}},new Set(['verification']),'claude',tools);
  assert.equal(other.data.verification.passed,true);
  assert.equal(other.data.done,'');
  assert.deepEqual(other.data.files,[]);
});
