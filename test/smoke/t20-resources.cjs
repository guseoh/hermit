module.exports=async({evaluate,assert,waitFor,fixtures})=>{
  await evaluate(`(async()=>{window.__resourcePane=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());return true})()`);
  try {
    await waitFor(()=>evaluate('__resourcePane.promptLatencyMs!=null'),'first prompt',30000);
    const values=await evaluate(`(async()=>{
      const p=__resourcePane;
      const snapshot=await api.resources();
      const item=snapshot.terminals.find(row=>row.id===p.id);
      return [p.promptLatencyMs,item?.cpuMs,item?.bytes,item?.outputBytes];
    })()`);
    console.log('T20 prompt ms, CPU ms, memory B, output B',JSON.stringify(values));
    assert.ok(values.every(v=>Number.isFinite(v)&&v>=0));
    const maximum=await evaluate(`(async()=>{
      let count=0,peak=0;
      await Promise.all(Array.from({length:12},()=>new Promise(done=>scheduleRestore(async()=>{
        peak=Math.max(peak,++count);
        await new Promise(r=>setTimeout(r,20));
        count--;done();
      }))));
      return peak;
    })()`);
    assert.equal(maximum,2);
  } finally {await evaluate('closeTab(__resourcePane.tab,{confirm:false}).then(()=>true)');}
};
