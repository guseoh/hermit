// Real Chromium pointer and keyboard events. Fixture panes never run an agent.
module.exports=async({evaluate,command,assert,fixtures,sleep})=>{
  const cwd=JSON.stringify(fixtures[0].cwd);
  const prior=await evaluate(`(async()=>{
    const s=hermitAgentStrip,d=hermitComposerDock;
    const prior=[s.isEnabled(),d.isOpen()];
    s.setEnabled(true); d.setOpen(false);
    window.__layoutBase=await newShellTab(${cwd},workAreaFor());
    window.__layoutCheck=el=>{
      const r=el.getBoundingClientRect(),y=r.y+r.height/2;
      const ok=r.width>5&&r.height>0&&[r.x+2,r.x+r.width/2,r.right-2].every(x=>el.contains(document.elementFromPoint(x,y)));
      return {ok,x:r.x+r.width/2,y,width:r.width,
        hits:[r.x+2,r.x+r.width/2,r.right-2].map(x=>document.elementFromPoint(x,y)?.className)};
    };
    return prior;
  })()`);
  try {
    for(const layout of ['single','right','down','maximized','restored']){
      await evaluate(`(async()=>{
        const layout=${JSON.stringify(layout)},base=__layoutBase;
        if(['maximized','restored'].includes(layout))toggleMaximizedPanel(base.tab.workArea.panel);
        window.__layoutPane=['right','down'].includes(layout)?
          await newSplitTerminal(base.tab.workArea.panel,layout,${cwd},'shell'):base;
        return true;
      })()`);
      await sleep(220);
      for(const provider of ['claude','codex','agy']){
        const label=layout+'/'+provider;
        const target=await evaluate(`(async()=>{
          const p=__layoutPane,provider=${JSON.stringify(provider)};
          Object.assign(p,{agentName:provider,agentState:'started',nextModel:null,nextEffort:null});
          hermitSessions.setForTest(p.id,{provider,model:({codex:'gpt-5.4',agy:'Gemini 4 Neon',claude:'opus'})[provider]});
          const cache=hermitComposerBar.capsCache;
          window.__layoutBefore=cache.get(provider);
          cache.set(provider,{model:{supported:true},effort:{supported:true,values:['low','medium','high']}});
          hermitAgentStrip.syncPane(p);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          return __layoutCheck(p.section.querySelector('.agent-strip-model'));
        })()`);
        assert.ok(target.ok,label+' trigger '+JSON.stringify(target));
        for(const type of ['mousePressed','mouseReleased'])await command('Input.dispatchMouseEvent',{type,x:target.x,y:target.y,button:'left',clickCount:1});
        const checks=await evaluate(`(()=>{
          const pop=__layoutPane.section.querySelector('.agent-strip-popover');
          const controls=[...pop.querySelectorAll('.cmp-pop-row,.cmp-effort-btn')];
          return [pop.matches(':popover-open'),!!pop.querySelector('.cmp-effort-btn'),controls.filter(el=>{
            el.scrollIntoView({block:'nearest'});return !__layoutCheck(el).ok;
          }).map(el=>el.textContent)];
        })()`);
        assert.deepEqual(checks,[true,true,[]],label);
        for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        assert.ok(await evaluate(`(()=>{
          const p=__layoutPane,cache=hermitComposerBar.capsCache;
          if(__layoutBefore)cache.set(p.agentName,__layoutBefore);else cache.delete(p.agentName);
          return p.section.querySelector('.agent-strip-popover').hidden&&document.activeElement===p.section.querySelector('.agent-strip-model');
        })()`),label+' Escape');
      }
      if(['right','down'].includes(layout)) await evaluate('closePane(__layoutPane,{confirm:false})');
    }
  }finally{
    await evaluate(`(async()=>{
      const zoom=leaves().find(p=>p.dataset.maximized);if(zoom)toggleMaximizedPanel(zoom);
      hermitAgentStrip.setEnabled(${prior[0]});hermitComposerDock.setOpen(${prior[1]});
      await closePane(__layoutBase,{confirm:false});
      delete window.__layoutBase;delete window.__layoutCheck;delete window.__layoutPane;delete window.__layoutBefore;
    })()`);
  }
};
