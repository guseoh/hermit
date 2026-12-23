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
  // Enter는 문자('\r')가 실려야 Chromium이 버튼을 누른다(keypress). 없으면 초점만 있고 동작하지 않는다.
  const key=async(key,code)=>{
    const text=key==='Enter'?'\r':undefined;
    await command('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:code,...(text?{text}:{})});
    await command('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code});
  };
  const point=expr=>evaluate(`(()=>{const el=${expr};el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  await command('Emulation.setDeviceMetricsOverride',{width:1000,height:480,deviceScaleFactor:1,mobile:false});
  try {
    // 앞선 시나리오가 앱을 재시작했으면 이 작업 탭은 세션이 아직 열리지 않은 자리 표시일 수 있다.
    // 셸이 열리고 초기 에이전트 시작/미설치 표지(agentState)가 도착할 때까지 기다려, 뒤쪽 모델 팝오버 클릭 중 늦은 missing 이벤트가 실행 줄을 숨기지 않게 한다.
    await evaluate(`(async()=>{
      const id=${JSON.stringify(fixtures[1].id)},deadline=performance.now()+30000;
      while((!sessionTabs.get(id)?.activePane?.running||!sessionTabs.get(id)?.activePane?.agentState)&&performance.now()<deadline){
        const t=sessionTabs.get(id);if(t&&t.workArea?.current!==t)activateWorkAreaTab(t);
        await new Promise(r=>setTimeout(r,100));
      }
      return Boolean(sessionTabs.get(id)?.activePane?.running && sessionTabs.get(id)?.activePane?.agentState);
    })()`);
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
    // 좁은 분할에서는 32열이 확보되지 않는다. 실제 출력 대상의 크기가 안정될 때까지 기다린다.
    await waitFor(()=>evaluate(`(async()=>{
      const t=__g2.p.terminal,cols=t.cols,rows=t.rows;
      await new Promise(r=>setTimeout(r,400));
      return cols>0 && cols===t.cols && rows===t.rows && t.element.offsetWidth>0;
    })()`),'G2 split ready');
    const center=await point('__g2.p.terminal.element.querySelector(".xterm-screen")');
    // 터미널 안의 JS 문자열 이스케이프를 한 번만 적용한다.
    const link='https://g2.test';
    const lines='row\r\n'.repeat(120)+link+'\r\n';
    await evaluate(`new Promise(r=>__g2.p.terminal.write(${JSON.stringify(lines)},()=>r(true)))`);
    const base=await evaluate('__g2.p.terminal.buffer.active.baseY');
    assert.ok(base>=90,'G2 scrollback '+base);
    await mouse('mouseWheel',center,{deltaX:0,deltaY:-180});
    await waitFor(()=>evaluate('(()=>{const b=__g2.p.terminal.buffer.active;return b.viewportY<b.baseY})()'),'G2 scroll');
    await evaluate('__g2.p.terminal.scrollToBottom();true');
    // 분할 직후 ConPTY가 화면을 다시 그리면 써 넣은 링크 줄이 지워질 수 있다(직접 write한 줄은 ConPTY가 모른다).
    // 그때는 링크 줄을 다시 쓰고 다시 누른다. 최대 3번, 몇 번째에 열렸는지 결과에 남긴다. 클릭 1회 = 실행 1회는 t12가 본다.
    let linkAttempts=0;const linkMisses=[];
    for(;linkAttempts<3;linkAttempts++){
      if(linkAttempts)await evaluate(`new Promise(r=>__g2.p.terminal.write(${JSON.stringify(link+'\r\n')},()=>{__g2.p.terminal.scrollToBottom();r(true);}))`);
      const url=await waitFor(()=>evaluate(`(async()=>{
      const t=__g2.p.terminal,b=t.buffer.active;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      if(b.viewportY!==b.baseY){t.scrollToBottom();return null;}
      const r=t.element.querySelector('.xterm-screen').getBoundingClientRect();
      for(let i=0;i<t.rows;i++){
        const line=b.getLine(i+b.viewportY)?.translateToString() ?? '';
        const col=line.indexOf('https://g2');
        if(col<0)continue;
        const x=r.left+(col+5.5)*r.width/t.cols,y=r.top+(i+.5)*r.height/t.rows;
        if(t.element.contains(document.elementFromPoint(x,y)))return {x,y};
      }
      return null;
    })()`),'G2 visible link');
      // xterm은 누르는 순간 마우스 아래 링크를 이미 알아봤을 때만 연다(Linkifier의 _currentLink). 알아보기는 마우스가 다른 칸으로
      // 옮겨 갈 때만 다시 돈다. 예전 시험은 옮기고 150ms 뒤에 눌렀고, 2026-12-18 릴리스 CI에서 세 번 모두 열리지 않았는데
      // 왜인지 남은 기록이 없었다. 이제 링크 밖에서 들어오게 옮겨 늘 다시 알아보게 하고, 링크 표시(xterm-cursor-pointer)가
      // 붙을 때까지(최대 5초) 기다린 뒤 누른다. 못 열면 그 순간의 상태를 linkMisses에 남겨 실패 메시지에 싣는다.
      await mouse('mouseMoved',{x:url.x,y:url.y-40},{modifiers:2});
      await sleep(50);
      await mouse('mouseMoved',url,{modifiers:2});
      const pointer=()=>evaluate('(e=>e.matches(".xterm-cursor-pointer")||!!e.querySelector(".xterm-cursor-pointer"))(__g2.p.terminal.element)');
      let hovered=false;
      for(const until=Date.now()+5000;!(hovered=await pointer())&&Date.now()<until;)await sleep(50);
      for(const type of ['mousePressed','mouseReleased'])await mouse(type,url,{button:'left',clickCount:1,modifiers:2});
      const deadline=Date.now()+2500;
      while(Date.now()<deadline&&!(fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes('g2.test')))await sleep(100);
      if(fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes('g2.test'))break;
      // 실패한 시도: 그 순간 화면에 링크 줄이 남아 있었는지(지워졌으면 ConPTY 다시 그리기), 링크를 알아봤는지(hover),
      // 렌더러·칸 크기(0이면 마우스 위치를 칸으로 못 바꾼다)를 남긴다.
      linkMisses.push(await evaluate(`(()=>{const t=__g2.p.terminal,b=t.buffer.active;let seen=false;
        for(let i=0;i<t.rows;i++)if((b.getLine(i+b.viewportY)?.translateToString()??'').includes('https://g2'))seen=true;
        const cell=t._core?._renderService?.dimensions?.css?.cell;
        return {link:seen?'visible':'erased',hover:${hovered},renderer:__g2.p.renderer??null,cell:cell?[+cell.width.toFixed(2),+cell.height.toFixed(2)]:null,
          size:[t.cols,t.rows],at:document.elementFromPoint(${url.x},${url.y})?.className?.toString().slice(0,40)??null};})()`));
    }
    assert.ok(linkAttempts<3,'G2 link '+JSON.stringify(linkMisses));
    linkAttempts++;
    await evaluate("newNote('scratch').setView('source').then(()=>true)");
    await command('Input.insertText',{text:'G2 메모'});
    assert.equal(await evaluate('[...noteTabs.values()].at(-1).text'),'G2 메모');
    await evaluate(`(async()=>{
      const t=[...noteTabs.values()].at(-1),e=t.host.querySelector('.note-source');
      e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));t.dirty=false;
      await closeDocumentTab(t);setDrawer(false);
      const {p,tab}=__g2;
      activateWorkAreaTab(tab);
      hermitAgentStrip.setEnabled(true);hermitComposerDock.setOpen(false);
      Object.assign(p,{agentName:'claude',agentState:'started'});
      hermitSessions.setForTest(p.id,{provider:'claude',model:'opus',effort:'low'});
      hermitAgentStrip.syncPane(p);return true;
    })()`);
    await evaluate('document.querySelectorAll(".toast").forEach(t=>t.remove()); hermitAgentStrip.getController(__g2.p.id)?.closeModelPopover?.(); 0');
    await sleep(300);
    const next=await evaluate('Boolean(window.hermitUi?.isNext())');
    const [trigger,pop]=next?['.ph-model','.ph-popover']:['.agent-strip-model','.agent-strip-popover'];
    await evaluate(`__g2.root=()=>${next}?__g2.p.tab.workArea.panel:__g2.p.section;if(${next})hermitPaneHead.sync(__g2.p.tab.workArea);0`);
    const modelPoint=await point(`__g2.root().querySelector("${trigger}")`);
    // 새 화면의 좁은 칸(480px 미만)은 모델 단추를 접고 ⋯ 메뉴의 '모델·추론 바꾸기…'로 연다.
    if(next&&!modelPoint.x)assert.equal(await evaluate('hermitPaneHead.runAction(__g2.p,"model")'),true,'좁은 칸의 모델 메뉴');
    else await click(modelPoint);
    await waitFor(()=>evaluate(`!!__g2.root().querySelector("${pop}:popover-open .cmp-model-toggle")`),'G2 model popover open',3000).catch(()=>{});
    await click(await point(`__g2.root().querySelector("${pop} .cmp-model-toggle")`));
    await waitFor(()=>evaluate(`!!__g2.root().querySelector("${pop}:popover-open [data-model-id=sonnet]")`),'G2 model list open',3000).catch(()=>{});
    await sleep(300);
    const sonnetPoint=await evaluate(`(()=>{const el=__g2.root().querySelector("${pop} [data-model-id=sonnet]");el?.scrollIntoView({block:'center'});const r=el?.getBoundingClientRect()??{left:0,top:0,width:0,height:0};return {x:r.left+r.width/2,y:r.top+r.height/2,open:!!__g2.root().querySelector('${pop}:popover-open')};})()`);
    await click(sonnetPoint);
    await waitFor(()=>evaluate(`__g2.root().querySelector("${pop} [data-model-id=sonnet]")?.dataset.active==="true"`),'G2 sonnet active',3000).catch(()=>{});
    const sonnetDiag=await evaluate(`(()=>{const el=__g2.root().querySelector("${pop} [data-model-id=sonnet]");const hit=document.elementFromPoint(${sonnetPoint.x},${sonnetPoint.y});const mHit=document.elementFromPoint(${modelPoint.x},${modelPoint.y});return {active:el?.dataset.active,disabled:el?.disabled,openBefore:Boolean(${sonnetPoint.open}),openAfter:!!__g2.root().querySelector('${pop}:popover-open'),sonnetPoint:{x:${sonnetPoint.x},y:${sonnetPoint.y}},hit:hit?.className||hit?.tagName||null,modelPoint:{x:${modelPoint.x},y:${modelPoint.y}},mHit:mHit?.className||mHit?.tagName||null};})()`);
    assert.equal(sonnetDiag.active,'true',JSON.stringify(sonnetDiag));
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
    await waitFor(()=>evaluate('!!byId("changes-list").offsetHeight && !byId("changes-view").hidden'),'G2 changes visible');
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
    await waitFor(()=>evaluate('!byId("patch-review").hidden && !!byId("patch-review").offsetHeight && !!byId("patch-lines").textContent'),'G2 last diff');
    const diff=await evaluate('[byId("patch-title").textContent.split(" · ")[0],byId("patch-lines").textContent.includes("G2 fixture")]');
    assert.deepEqual(diff,[last[0],true]);
    console.log('G2',JSON.stringify({base,linkAttempts,linkMisses,submits:fake.submits().length,last:diff[0]}));
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
    await evaluate(`(()=>{if(!window.__g2)return;const {exe,mode}=__g2;
      localStorage.setItem('agent-exe-claude',exe);hermitInitialPrompt.set(mode);return true})()`);
  }
};
