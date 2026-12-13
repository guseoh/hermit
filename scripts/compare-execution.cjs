// node scripts/compare-execution.cjs — 3단계 기록과 같은 사건을 순수 판단 함수에만 재생한다.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const baseline=fs.mkdtempSync(path.join(os.tmpdir(),'hermit-contract-'));
function copy(name) {
  const file=path.join(baseline,name);
  if(fs.existsSync(file))return;
  const code=execFileSync('git',['-c','safe.directory='+root.replaceAll('\\','/'),'show','704ff4d:'+name],{cwd:root,encoding:'utf8'});
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,code);
  for(const [,spec] of code.matchAll(/from ['"](\.[^'"]+\.mjs)['"]/g))
    copy(path.posix.join(path.posix.dirname(name),spec));
}
async function sample(dir,saved) {
  const load=name=>import(pathToFileURL(path.join(dir,'renderer',name+'.mjs')).href);
  const {createRunStore}=require(path.join(dir,'main/runs.cjs'));
  const {createRuntime}=require(path.join(dir,'main/execution-runtime.cjs'));
  const events=[],runtime=createRuntime();
  runtime.subscribe(e=>events.push([e.kind,e.state,e.seq]));
  for(const kind of ['pty','chat']){
    const owner=runtime.reserve(kind,'p');
    owner.start(10,{interrupt:()=>events.push([kind,'interrupt'])});
    runtime.command({...runtime.inspect().executions[0],op:'interrupt'});
    owner.finish();
  }
  const store=createRunStore({now:()=>1000});
  const runId='10000000-0000-4000-8000-000000000001';
  store.report({kind:'run-start',runId,paneId:'p',agent:'claude',cwd:dir});
  const turns=['turn-start','turn-wait','turn-done'].map(kind=>{
    store.report({kind,runId,source:'hook'});
    const r=store.get(runId);return [r.status,r.turnId,r.seq];
  });
  const p=await load('agents/orchestrator');
  const run=p.normalizeSavedRun(structuredClone(saved));
  run.status='running';
  run.steps[0].status='running';
  const decision=p.advancePipelineStep(run,{ok:true});
  const {claim}=await load('agents/run-command');
  const cmd={version:1,id:'gate',expected:'1/0',op:'approve'};
  const approvals=['0/0','1/0','1/0'].map(state=>!!claim(run,cmd,state));
  const tools=await load('agents/quota-watch');
  const manager=await load('agents/context-manager');
  const inputs={taskName:'sample',comparePrompt:'goal',context:{lastAssistantSummary:'legacy progress'},queuedPrompts:['queued body']};
  const handoff=manager.prepareContext(inputs,new Set(['goal','session','queue']),'codex',tools);
  const {workflowCost}=await load('core/workflow-cost');
  const cost=workflowCost(run.steps,[{provider:'claude',turns:2,estimatedCostUsd:4}]);
  return {events,turns,step:[decision.action,run.currentIndex,run.status],approvals,handoff:handoff.text,cost};
}
(async()=>{
  try {
    for(const name of ['main/runs.cjs','main/execution-runtime.cjs','renderer/agents/orchestrator.mjs','renderer/core/workflow-cost.mjs'])copy(name);
    const old=await import(pathToFileURL(path.join(baseline,'renderer/agents/orchestrator.mjs')).href);
    const saved=old.createPipelineRun({goal:'contract',steps:[{kind:'agent',provider:'claude',title:'first'},{kind:'agent',provider:'codex',gate:true,title:'second'}]});
    const before=await sample(baseline,saved),after=await sample(root,saved);
    assert.deepEqual(after,before);
    assert.deepEqual(after.approvals,[false,true,false]);
    assert.doesNotMatch(after.handoff,/queued body/);
    console.log('G3',JSON.stringify({...after,handoff:after.handoff.length}));
  } finally {fs.rmSync(baseline,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1});
