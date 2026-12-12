// 실제 CLI는 명시적으로 경로를 지정했을 때만 실행한다. 사용자 입력을 보내지 않는다.
module.exports=async({evaluate,fixtures,waitFor,assert})=>{
  if(process.env.HERMIT_CONCURRENCY!=='1')return;
  const exe=process.env.HERMIT_TEST_CODEX;
  assert.ok(exe);
  for(const n of [1,2,4]){
    try {
      await evaluate(`(async()=>{
        const area=workAreaFor();
        window.__bench={started:performance.now(),panes:[]};
        await Promise.all(Array.from({length:${n}},async()=>{
          const p=await openWorkspace(${JSON.stringify(fixtures[0].cwd)},'codex',undefined,${JSON.stringify(exe)},area,true);
          __bench.panes.push(p);
        }));
        return true;
      })()`);
      await waitFor(()=>evaluate('__bench.panes.every(p=>p.running && !p.exited && p.agentState==="started")'),'CLI started',45000);
      const stats=await evaluate('({n:__bench.panes.length,ms:Math.round(performance.now()-__bench.started)})');
      assert.equal(stats.n,n);
      console.log('Codex started',JSON.stringify(stats));
    } finally {
      await evaluate('(async()=>{for(const p of __bench.panes)if(p)await closeTab(p.tab,{confirm:false});delete window.__bench;return true})()');
    }
  }
};
