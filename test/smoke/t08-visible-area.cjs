// T08: 메뉴의 사용 가능 영역(창 − 상태 표시줄)과 실제 클릭 대상. 작은 화면·DPI 배율·분할 화면에서
// 문맥 메뉴(아래 끝·위 끝, 항목이 많아 넘치는 경우)와 작성창 모델 메뉴의 모든 항목이 상태 표시줄과 겹치지 않고 눌린다.
module.exports = async ({ ui, command, evaluate, assert, fixtures, sleep }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  await evaluate(`window.__vis=${require('../visible-control.cjs')}; true`);
  const metrics = (width, height, scale) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  const failures = [];
  try {
    // 0) 검사 도구가 상태 표시줄 겹침을 잡는다.
    const probe = await evaluate(`(()=>{
      const bar=byId('agent-usage').getBoundingClientRect(), b=document.createElement('button');
      b.textContent='probe'; b.style.cssText='position:fixed;left:'+(bar.left+40)+'px;top:'+(bar.top-6)+'px;width:80px;height:20px;z-index:99999';
      document.body.append(b); const r=__vis(b); b.remove(); return r.reason;
    })()`);
    assert.equal(probe, 'status-bar');

    for (const [w, h] of [[1000, 480], [1024, 620], [1440, 900]]) for (const scale of [1, 1.25, 1.5]) {
      await metrics(w, h, scale);
      await sleep(250);
      const label = w + 'x' + h + '@' + scale;
      const menus = await evaluate(`(async()=>{
        const out={};
        const check=()=>{const menu=document.querySelector('.context-menu:popover-open');
          const bad=[...menu.querySelectorAll('button')].filter(b=>{b.scrollIntoView({block:'nearest'});return !__vis(b).ok;}).map(b=>b.textContent);
          const r=menu.getBoundingClientRect(), bar=byId('agent-usage').getBoundingClientRect();
          menu.hidePopover(); return {bad, overStatus: r.bottom>bar.top+1, offscreen: r.top<0||r.left<0||r.right>innerWidth};};
        showContextMenu(Array.from({length:24},(_,i)=>['항목 '+(i+1),()=>{}]), innerWidth-40, innerHeight-30, '많은 항목');
        out.long=check();
        showContextMenu([['하나',()=>{}],['둘',()=>{}],['셋',()=>{}]], innerWidth-10, innerHeight-28, '아래 끝');
        out.bottom=check();
        showContextMenu([['하나',()=>{}],['둘',()=>{}]], 2, 2, '위 끝');
        out.top=check();
        return out;
      })()`);
      for (const [name, result] of Object.entries(menus)) {
        if (result.bad.length || result.overStatus || result.offscreen) failures.push([label, name, result]);
      }
    }

    // 분할 화면(아래)에서 작성창 모델 메뉴: 작은 화면·150%.
    await metrics(1000, 480, 1.5);
    await sleep(250);
    const strip = await evaluate(`(async()=>{
      const prior=hermitAgentStrip.isEnabled(); hermitAgentStrip.setEnabled(true);
      const base=await newShellTab(${cwd},workAreaFor());
      const pane=await newSplitTerminal(base.tab.workArea.panel,'down',${cwd},'shell');
      window.__visPanes=[base,pane];
      Object.assign(pane,{agentName:'codex',agentState:'started',nextModel:null,nextEffort:null});
      hermitSessions.setForTest(pane.id,{provider:'codex',model:'gpt-5.4'});
      const cache=hermitComposerBar.capsCache, before=cache.get('codex');
      cache.set('codex',{model:{supported:true},effort:{supported:true,values:['low','medium','high']}});
      ${ui.model.sync('pane')};
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      // 새 화면의 좁은 칸은 모델 단추를 ⋯ 메뉴로 옮긴다. 그 메뉴가 부르는 길로 연다.
      if(${ui.next}) hermitPaneHead.openModel(pane.tab.workArea); else pane.section.querySelector('.agent-strip-model').click();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const pop=${ui.model.host('pane')}.querySelector('${ui.model.pop}');
      pop.querySelector('.cmp-model-toggle').click();
      const open=pop.matches(':popover-open');
      const bad=[...pop.querySelectorAll('.cmp-pop-row,.cmp-effort-btn:not(.cmp-effort-seg>[data-effort=default]),.cmp-effort-reset')].filter(el=>{el.scrollIntoView({block:'nearest'});return !__vis(el).ok;}).map(el=>el.textContent);
      if(open) pop.hidePopover();
      if(before)cache.set('codex',before);else cache.delete('codex');
      hermitAgentStrip.setEnabled(prior);
      return {open,bad};
    })()`);
    if (!strip.open || strip.bad.length) failures.push(['1000x480@1.5', 'strip-down', strip]);
    assert.deepEqual(failures, [], JSON.stringify(failures));
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {});
    await evaluate(`(async()=>{for(const p of (window.__visPanes??[]))await closePane(p,{confirm:false}); delete window.__visPanes; delete window.__vis; return true;})()`).catch(() => {});
  }
};
