// Optional interactive-layout acceptance matrix. All files live in the disposable fixture.
module.exports=async({command,evaluate,assert,fs,path,fixtures,sleep,waitFor,shot})=>{
  const uiOnly = process.env.HERMIT_MATRIX === 'ui';
  if(!uiOnly && !['1','git'].includes(process.env.HERMIT_MATRIX)) return;
  const metrics = (width,height,scale=1)=>command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:scale,mobile:false});
  const dir=fixtures[1].cwd;
  for(let n=0;n<80;n++) fs.writeFileSync(path.join(dir,'matrix-'+String(n).padStart(3,'0')+'.txt'),'fixture');
  await evaluate(`(()=>{
    const t=sessionTabs.get(${JSON.stringify(fixtures[1].id)});
    activateWorkAreaTab(t,false);focusWorkspacePanel(t.workArea.panel);
    openReview('changes');refreshGit(true);
    window.__hit=${require('../visible-control.cjs')};
    return true;
  })()`);
  await waitFor(()=>evaluate('document.querySelectorAll("#changes-list .change-file").length>=80'),'80 files');
  await evaluate('byId("changes-list").querySelector("[data-file=\\"calc.js\\"]").closest(".change-row").querySelector(".diff-preview").click();0');
  await waitFor(()=>evaluate('!byId("patch-review").hidden'),'patch visible');
  for(const [w,h] of [[1024,620],[1000,480]]){
    await metrics(w,h);await sleep(300);
    const collision=await evaluate(`(()=>{
      const view=byId('changes-view'), list=byId('changes-list'), diff=byId('patch-review'),commit=byId('commit-box');
      const box=el=>el.getBoundingClientRect();
      const overlap=(a,b)=>Math.max(0,Math.min(box(a).bottom,box(b).bottom)-Math.max(box(a).top,box(b).top));
      byId('commit-more').scrollIntoView({block:'nearest'});
      return [overlap(list,diff),overlap(list,commit),overlap(diff,commit),__hit(byId('commit-more')).ok];
    })()`);
    console.log('git',w,h,collision);
    await shot('matrix-git-'+w);
    assert.deepEqual(collision,[0,0,0,true]);
  }
  if(process.env.HERMIT_MATRIX==='git'){
    await command('Emulation.clearDeviceMetricsOverride');
    return;
  }
  await metrics(1440,900);
  await evaluate('tasksSidebar();window.__matrix=[];true');
  for(let i=0;i<13;i++) await evaluate(`newShellTab(${JSON.stringify(dir)},workAreaFor()).then(p=>{__matrix.push(p);return p.id;})`);
  await waitFor(()=>evaluate('__matrix.every(p=>p.running && p.atPrompt)'), 'all shells ready');
  await sleep(500);
  await evaluate(`new Promise(r=>__matrix[12].terminal.write(Array.from({length:2000},(_,i)=>i+'\\r\\n').join(''),()=>{__matrix[12].terminal.scrollToLine(42);r(true)}))`);
  const samples=[];
  for (let n=0;n<10;n++) {
    const result=await evaluate(`(async()=>{
      const times=[];
      for(let i=0;i<10;i++){
        const p=__matrix[(i+${n}*10+12)%13],start=${uiOnly ? 'null' : 'performance.now()'};
        selectTab(p.tab,false);
        await new Promise(requestAnimationFrame);
        const rows=[...document.querySelectorAll('#side-next [data-terminal-row][data-current=true]')];
        if(rows.length!==1||rows[0].dataset.terminalRow!==p.id||currentPane()!==p)throw Error('selection '+rows.length+' '+i);
        if(start !== null) times.push(performance.now()-start);
      }
      return times;
    })()`);
    samples.push(...result);
  }

  await evaluate('selectTab(__matrix[12].tab);true');
  await sleep(250);
  const scroll = await evaluate(`(async()=>{
    const p=__matrix[12],t=p.terminal,at=t.buffer.active.viewportY;
    await new Promise(r=>t.write('line\\r\\n'.repeat(300),r));
    await new Promise(requestAnimationFrame);
    const stayed=at===t.buffer.active.viewportY;
    p.section.querySelector('.terminal-new-output').click();
    return [at,stayed,t.buffer.active.viewportY===t.buffer.active.baseY];
  })()`);
  assert.deepEqual(scroll,[42,true,true]);
  // 메모는 작업 탭에서 연다. 아래 서랍과 알림이 겹치는지는 터미널을 내려서 확인한다.
  assert.equal(await evaluate('hermitScratchWindow.setMode("bottom");sendTabToScratch(__matrix[12].tab)'), true);
  for(const [w,h] of [[1000,480],[1024,738],[1440,900]])for(const scale of [1,1.25,1.5]){
    await metrics(w,h,scale);
    await evaluate('for(let i=0;i<3;i++)toast("시험 알림 "+i,{timeout:4000});true');
    await sleep(300);
    const overlap=await evaluate(`(()=>{
      const r=byId('floating-terminal').getBoundingClientRect(),t=byId('toasts').getBoundingClientRect();
      if (!r.height || !t.height) throw Error('서랍 또는 알림이 보이지 않습니다');
      return Math.max(0,Math.min(r.right,t.right)-Math.max(r.left,t.left))*Math.max(0,Math.min(r.bottom,t.bottom)-Math.max(r.top,t.top));
    })()`);
    assert.equal(overlap,0,'toast '+[w,h,scale]);
  }
  await shot('matrix-scratch');
  await evaluate('setDrawer(false); true');
  await command('Emulation.clearDeviceMetricsOverride');
  if (!uiOnly) {
    const latency=samples.sort((a,b)=>a-b)[94];
    console.log('selection p95',latency);
    assert.ok(latency<=50,'selection p95 '+latency);
  }
};
