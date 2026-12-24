// A3/B1/B3/C1. No real agent, user file, or model request.
module.exports=async ({ui,evaluate,assert,fixtures})=>{
  const result=await evaluate(`(async()=>{
    const strip=window.hermitAgentStrip,dock=window.hermitComposerDock;
    const enabled=strip.isEnabled(),open=dock.isOpen();
    dock.setOpen(false);strip.setEnabled(true);
    const p=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());
    const frame=()=>new Promise(r=>requestAnimationFrame(r));
    // 추론 단추가 있는지는 이 PC의 Claude CLI 진단 결과(기능 캐시)에 달려 있다. 시험이 환경을 타지 않게 정해 두고 끝에 되돌린다.
    const caps=hermitComposerBar.capsCache,capsBefore=caps.get('claude');
    caps.set('claude',{model:{supported:true},effort:{supported:true,values:['low','medium','high','xhigh']}});
    try {
      Object.assign(p,{agentState:'started',agentName:'claude',nextModel:'opus',nextEffort:'xhigh'});
      ${ui.model.sync('p')};
      await frame();
      const trigger=${ui.model.host('p')}.querySelector('${ui.model.trigger}');
      trigger.click();
      const pop=${ui.model.host('p')}.querySelector('${ui.model.pop}');
      pop.querySelector('.cmp-model-toggle').click();
      const row=pop.querySelector('[data-model-id=sonnet]');
      row.click();
      const btn=pop.querySelector('.cmp-effort-btn[data-effort=low]');
      btn.click();
      pop.querySelector('.cmp-effort-btn[data-effort=low]').focus();
      let lost=0;
      for(let i=0;i<30;i++){
        ${ui.model.sync('p')};
        if(document.activeElement.dataset.effort!=='low')lost++;
      }
      const before=panes.size;
      paletteCommands().find(c=>c.words==='scratch markdown note').run();
      await frame();
      const note=[...noteTabs.values()].at(-1);
      const editing=()=>note.host.contains(document.activeElement) &&
        (document.activeElement.isContentEditable || document.activeElement.tagName==='TEXTAREA');
      const deadline=performance.now()+5000;
      while(!editing()&&performance.now()<deadline)await frame();
      const result={lost,extra:panes.size-before,closed:pop.hidden,editor:editing() || document.activeElement.outerHTML.slice(0,120),
        model:p.nextModel,effort:p.nextEffort,reserved:!!p.modelReservation,terminal:!!currentPane()};
      note.dirty=false;
      await closeDocumentTab(note);
      setDrawer(false);
      selectTab(p.tab);
      const failed={dirty:true,file:'mock.md',text:'한글',flushSave:async()=>({ok:false})};
      result.prevented=!await saveNoteBeforeClose(failed,()=>{});
      return result;
    } finally {
      strip.setEnabled(enabled);dock.setOpen(open);
      if(capsBefore)caps.set('claude',capsBefore);else caps.delete('claude');
      await closePane(p,{confirm:false});
    }
  })()`);
  assert.deepEqual(result,{lost:0,extra:0,closed:true,editor:true,model:'opus',effort:'xhigh',reserved:false,terminal:false,prevented:true});
};
