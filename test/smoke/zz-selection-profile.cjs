// Optional diagnostic, separate from the 13-tab latency acceptance test.
module.exports=async({evaluate,fixtures,waitFor,sleep,assert})=>{
  if(process.env.HERMIT_SELECTION_PROFILE!=='1')return;
  await evaluate(`(async()=>{
    window.__profileTabs=[];
    for(let i=0;i<4;i++)__profileTabs.push(await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor()));
    return true;
  })()`);
  await waitFor(()=>evaluate('__profileTabs.every(p=>p.atPrompt)'),'profile shells');
  await sleep(500);
  const rows=await evaluate(`(async()=>{
    const samples=[],restore=[];
    let sample;
    for(const name of ['renderSidebar','renderResults','showWorkAreaTab','refreshPaneControls','fitPane','revealActiveWorkTab','renderWorkArea','tasksSidebar','saveWorkbenchLayout']){
      const original=window[name];
      if(typeof original!=='function')continue;
      window[name]=function(...args){
        const start=performance.now();
        try{return original.apply(this,args);}
        finally{if(sample)sample[name]=Math.round((sample[name]||0)+performance.now()-start);}
      };
      restore.push(()=>window[name]=original);
    }
    const frame=()=>new Promise(r=>requestAnimationFrame(r));
    try{
      for(const p of __profileTabs){
        await frame();
        sample={};
        const start=performance.now();
        selectTab(p.tab,true);
        sample.sync=Math.round(performance.now()-start);
        await frame();
        sample.frame=Math.round(performance.now()-start);
        sample.selected=currentPane()===p;
        samples.push(sample);
        sample=null;
      }
      return samples;
    }finally{
      restore.forEach(f=>f());
      for(const p of __profileTabs)await closePane(p,{confirm:false});
      delete window.__profileTabs;
    }
  })()`);
  console.log('profile ms',JSON.stringify(rows));
  assert.ok(rows.every(row=>row.selected));
};
