// Disposable profile: missing CLI, real wait and grouped notification actions.
// 대기 배너 기준(30초)을 3초로 줄여, 기준을 넘긴 뒤에도 배너 없이 실패로 남는지 짧게 본다.
module.exports = async ({evaluate,assert,sleep,waitFor})=>{
  const start=await evaluate(`(async()=>{
    hermitHandoffWait.bannerMs = 3000;
    const source = tasks.find(t=>t.provider==='claude');
    const q = hermitAgentTurns;
    if (!source || q.getQueue(source.id).length) throw Error('requires clean fixture');
    const prevHandoffGroup = source.handoffGroup ?? null;
    q.setQueue(source.id,['repeat','repeat']);
    const tab = await executeHandoff(resolveHandoffSource(source),'codex','do not send',{migrateQueue:true});
    const target = tab.task;
    window.__deliveryFixture={source,target,tab,prevHandoffGroup};
    for (const id of ['A','B']) for (let i=0;i<(id==='A'?10:1);i++)
      toast('같은 오류',{eventKey:'fixture-'+id,kind:'error',action:{label:id,run:()=>{}}});
    return recentNotices.filter(n=>String(n.key).startsWith('fixture-')).map(n=>[n.action.label,n.count]);
  })()`);
  assert.deepEqual(start,[['B',1],['A',10]]);
  try {
    // 셸이 켜지는 시간은 PC마다 다르다(느리면 5초 넘음). 없는 CLI라고 판정될 때까지 기다린 뒤, 배너 기준을 한 번 더 넘겨 본다.
    await waitFor(()=>evaluate(`hermitDeliveries.forTask(window.__deliveryFixture.target.id)[0]?.state==='failed'`),'missing CLI is recorded as failed');
    await sleep(3500);
    const result = await evaluate(`(()=>{
      const {source,target,tab}=window.__deliveryFixture;
      return [hermitAgentTurns.getQueue(source.id).length, hermitAgentTurns.getQueue(target.id).length,
        hermitDeliveries.forTask(target.id)[0]?.state,tab.host.querySelectorAll('.pending-prompt-banner').length];
    })()`);
    assert.deepEqual(result,[2,0,'failed',0]);
  } finally {
    await evaluate(`(async()=>{
      hermitHandoffWait.bannerMs = 30000;
      const {source,target,tab,prevHandoffGroup}=window.__deliveryFixture;
      hermitAgentTurns.clearQueue(source.id);
      if (prevHandoffGroup === null) delete source.handoffGroup;
      else source.handoffGroup = prevHandoffGroup;
      await closeTab(tab,{confirm:false});
      if (tasks.includes(target)) tasks.splice(tasks.indexOf(target),1);
      delete window.__deliveryFixture;
      persist();return true;
    })()`);
  }
};
