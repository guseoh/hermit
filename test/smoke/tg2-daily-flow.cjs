// 1000×480 분할 화면. 브라우저 호출은 로그로, 인계는 시험 전용 CLI로 받는다.
const {setupFakeAgent}=require('../fake-agent.cjs');
module.exports=async({evaluate,command,waitFor,sleep,assert,profile,fixtures,fs,path})=>{
  const fake=setupFakeAgent(profile,'fake-g2');
  fake.config({mode:'ok',workMs:200}).reset();
  const dir=fixtures[1].cwd,log=path.join(profile,'links.log');
  const mouse=(type,point,extra={})=>command('Input.dispatchMouseEvent',{type,...point,...extra});
  const click=async(point,modifiers=0)=>{
    await mouse('mouseMoved',point,{modifiers});
    await sleep(150);
    for(const type of ['mousePressed','mouseReleased'])await mouse(type,point,{button:'left',clickCount:1,modifiers});
  };
  const key=async(key,code)=>{
    for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code});
  };
  const point=expr=>evaluate(`(()=>{const el=${expr};el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  await command('Emulation.setDeviceMetricsOverride',{width:1000,height:480,deviceScaleFactor:1,mobile:false});
  try {
    await evaluate(`(async()=>{
      const tab=sessionTabs.get(${JSON.stringify(fixtures[1].id)}),task=tab.task,p=tab.activePane;
      window.__g2={tab,task,p,exe:localStorage.getItem('agent-exe-claude'),mode:hermitInitialPrompt.get()};
      hermitAgentTurns.setPaused(task.id,true);
      hermitAgentTurns.setQueue(task.id,['G2 follow-up']);
      __g2.split=await newSplitTerminal(tab.workArea.panel,'right',task.cwd,'shell');
      toast('G2 알림',{kind:'error',target:{taskId:task.id}});
      hermitNotices.open(recentNotices.find(n=>n.text==='G2 알림').id);
      return true;
    })()`);
    await waitFor(()=>evaluate('currentPane()===__g2.p && !!__g2.split?.host.offsetWidth'),'G2 jump');
    await sleep(1200);
    const center=await point('__g2.p.terminal.element.querySelector(".xterm-screen")');
    await evaluate(String.raw`new Promise(r=>__g2.p.terminal.write('row\\r\\n'.repeat(120)+'https://example.com/g2-flow end\\r\\n',()=>r(true)))`);
    await mouse('mouseWheel',center,{deltaX:0,deltaY:-180});
    await waitFor(()=>evaluate('(()=>{const b=__g2.p.terminal.buffer.active;return b.viewportY<b.baseY})()'),'G2 scroll');
    const url=await evaluate(`(()=>{const t=__g2.p.terminal,b=t.buffer.active;t.scrollToBottom();
      const r=t.element.querySelector('.xterm-screen').getBoundingClientRect();
      const y=Array.from({length:t.rows},(_,i)=>i).find(i=>b.getLine(i+b.viewportY)?.translateToString().includes('https://example'));
      return {x:r.left+5*r.width/t.cols,y:r.top+(y+.5)*r.height/t.rows};})()`);
    await sleep(200);
    await click(url,2);
    await waitFor(()=>fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes('g2-flow'),'G2 link');
    await evaluate("newNote('scratch').setView('source').then(()=>true)");
    await command('Input.insertText',{text:'G2 메모'});
    assert.equal(await evaluate('scratchNotes.current.text'),'G2 메모');
    await evaluate(`(async()=>{
      const t=scratchNotes.current,e=t.host.querySelector('.note-source');
      e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));
      await scratchNotes.close(t);setDrawer(false);
      const {p,tab}=__g2;
      activateWorkAreaTab(tab);
      hermitAgentStrip.setEnabled(true);hermitComposerDock.setOpen(false);
      Object.assign(p,{agentName:'claude',agentState:'started'});
      hermitSessions.setForTest(p.id,{provider:'claude',model:'opus',effort:'low'});
      hermitAgentStrip.syncPane(p);return true;
    })()`);
    await sleep(300);
    await click(await point('__g2.p.section.querySelector(".agent-strip-model")'));
    await click(await point('__g2.p.section.querySelector("[data-model-id=sonnet]")'));
    assert.equal(await evaluate('__g2.p.section.querySelector("[data-model-id=sonnet]").dataset.active'),'true');
    await key('Escape',27);
    await evaluate(`(async()=>{
      localStorage.setItem('agent-exe-claude',${JSON.stringify(fake.executable('claude'))});
      hermitInitialPrompt.set('submit');
      const {task}=__g2;
      hermitAgentTurns.setPaused(task.id,false);
      __g2.target=await executeHandoff(resolveHandoffSource(task),'claude','G2 handoff',{migrateQueue:true});
      return true;
    })()`);
    await waitFor(()=>fake.submits().length>=2,'G2 handoff and follow-up',60000);
    assert.deepEqual(fake.submits(),['G2 handoff','G2 follow-up']);
    for(let i=0;i<20;i++)fs.writeFileSync(path.join(dir,'zz-g2-'+i+'.txt'),'G2 fixture');
    await evaluate("activateWorkAreaTab(__g2.tab);focusWorkspacePanel(__g2.tab.workArea.panel);openReview('changes');refreshGit(true);true");
    await waitFor(()=>evaluate('document.querySelectorAll("#changes-list .change-file").length>=20'),'G2 git');
    // 새로고침과 알림 배치가 끝난 뒤 목록에서 마지막 미리보기 버튼으로 키보드 이동.
    await sleep(700);
    const last=await evaluate(`(()=>{
      const view=byId('changes-view');
      if(view.classList.contains('compact-changes'))byId('changes-switch').firstElementChild.click();
      const file=[...document.querySelectorAll('#changes-list .change-file')].at(-1);
      const preview=file.closest('.change-row').querySelector('.diff-preview');
      preview.scrollIntoView({block:'center'});
      preview.focus();
      return [file.dataset.file,preview===document.activeElement,preview.offsetHeight];
    })()`);
    assert.ok(last[1] && last[2]>0,JSON.stringify(last));
    await key('Enter',13);
    await waitFor(()=>evaluate('!byId("patch-review").hidden && !!byId("patch-review").offsetHeight'),'G2 last diff');
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
    await evaluate(`(()=>{if(!window.__g2)return;const {exe,mode}=__g2;
      localStorage.setItem('agent-exe-claude',exe);hermitInitialPrompt.set(mode);return true})()`);
  }
};
