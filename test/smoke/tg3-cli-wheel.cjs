// 실제 CLI 도움말로 만든 일반 버퍼와 별도 TUI를 각각 검증한다. 에이전트 프롬프트는 제출하지 않는다.
module.exports=async({evaluate,fixtures,command,waitFor,sleep,assert})=>{
  if(process.env.HERMIT_CLI_WHEEL!=='1')return;
  const cwd=JSON.stringify(fixtures[0].cwd);
  const wheel=async()=>{
    const pos=await evaluate(`(()=>{
      const p=__wheel,t=p.terminal,r=t.element.querySelector('.xterm-screen').getBoundingClientRect();
      const b=t.buffer.active;
      window.__sent=0;window.__events=0;
      p.host.addEventListener('wheel',()=>__events++,true);
      t.onData(s=>{if(!['\\x1b[I','\\x1b[O'].includes(s))__sent++});
      t.onBinary(()=>__sent++);
      return {x:r.left+r.width/2,y:r.top+r.height/2,top:b.viewportY};
    })()`);
    await command('Input.dispatchMouseEvent',{type:'mouseWheel',x:pos.x,y:pos.y,deltaX:0,deltaY:-120});
    await sleep(400);
    const out=await evaluate(`(()=>{
      const p=__wheel,b=p.terminal.buffer.active;
      return {type:b.type,top:b.viewportY,events:__events,batches:__sent,action:p.lastWheel??'native'};
    })()`);
    assert.equal(out.events,1);
    return {...out,before:pos.top};
  };
  const results=[];
  for(const provider of ['codex','claude','agy']){
    const exe=process.env['HERMIT_TEST_'+provider.toUpperCase()];
    assert.ok(exe);
    const close=()=>evaluate('(async()=>{await closeTab(__wheel.tab,{confirm:false});delete window.__wheel;return true})()');
    await evaluate(`(async()=>{window.__wheel=await newShellTab(${cwd},workAreaFor());return true})()`);
    try{
      await waitFor(()=>evaluate('__wheel.atPrompt'),'shell ready');
      const help="& '"+exe.replaceAll("'","''")+"' --help | Out-String -Stream; Write-Output ('G3-'+'complete')\r";
      await evaluate(`api.input(__wheel.id,${JSON.stringify(help)}).then(()=>true)`);
      await waitFor(()=>evaluate(`(()=>{
        const b=__wheel.terminal.buffer.active;
        return b.baseY>0 && Array.from({length:b.length},(_,i)=>b.getLine(i).translateToString(true)).some(s=>s.trim()==='G3-complete');
      })()`),provider+' help');
      await sleep(500);
      const output=await wheel();
      console.log(provider,'help',JSON.stringify(output));
      assert.ok(output.before>output.top && output.batches===0);
    } finally {await close();}
    await evaluate(`(async()=>{window.__wheel=await openWorkspace(${cwd},'${provider}',undefined,${JSON.stringify(exe)},workAreaFor(),true);return true})()`);
    try{
      await waitFor(()=>evaluate('__wheel.agentState==="started"'),provider+' started');
      await sleep(5500);
      const tui=await wheel();
      console.log(provider,'TUI',JSON.stringify(tui));
      results.push(tui);
    } finally {await close();}
  }
  for(const tui of results){
    assert.ok(tui.batches<=1,JSON.stringify(tui));
    if(tui.type==='alternate')assert.equal(tui.batches,1,JSON.stringify(tui));
  }
};
