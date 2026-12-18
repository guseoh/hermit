module.exports=async({evaluate,assert,fixtures})=>{
  const result=await evaluate(`(async()=>{
    const ps=[],wasWebgl=hermitTerminalConfig.get().webgl;
    hermitTerminalConfig.update({webgl:true});
    try {
      for(let i=0;i<3;i++)ps.push(await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor()));
      await new Promise(r=>setTimeout(r,350));
      const gpu=!!ps[2].webgl;
      const previous=ps[2].webgl;
      for(const p of [ps[0],ps[1],ps[0]])selectTab(p.tab,false);
      const stable=ps[2].webgl===previous;
      await new Promise(r=>setTimeout(r,450));
      return [stable,ps.slice(1).every(p=>!p.webgl),currentPane()===ps[0],!gpu||!!ps[0].webgl];
    }finally{
      for(const p of ps)await closePane(p,{confirm:false});
      hermitTerminalConfig.update({webgl:wasWebgl});
    }
  })()`);
  assert.deepEqual(result,[true,true,true,true]);
};
