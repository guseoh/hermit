// T11-2: 스크롤 복원. 분할·병합(다른 패널로 탭 이동)·가장자리 이동 뒤 읽던 위치 유지, 탭 12개 × 2,000줄에서 전환 뒤 위치 유지,
// 이전 세션 기록을 되살린 터미널에서 새 출력 300줄: 구분선으로 나뉘고 저장에는 이번 세션만, 과거를 읽는 중 새 출력에도 위치 유지.
module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  const frames = 'await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));';
  try {
    // ── 분할·병합·가장자리 이동 ──
    // 프롬프트가 뜬 뒤에 2,000줄을 쓴다. 셸의 첫 출력(화면 지우기·프롬프트)이 이동 도중에 늦게 닿으면
    // 읽던 위치가 20줄 밀려 들쭉날쭉하게 실패했다(릴리스 CI 0.1.84 첫 시도, edge 780).
    await evaluate(`newShellTab(${cwd},workAreaFor()).then(p=>{window.__t11r={panes:[p]}; return true;})`);
    await waitFor(() => evaluate('__t11r.panes[0].running && __t11r.panes[0].atPrompt === true'), 'T11 shell prompt');
    const moves = await evaluate(`(async()=>{
      const p=__t11r.panes[0];
      const lines=Array.from({length:2000},(_,i)=>'row '+String(i).padStart(4,'0')).join('\\r\\n')+'\\r\\n';
      await new Promise(r=>p.terminal.write(lines,r));
      selectTab(p.tab); ${frames}
      p.terminal.scrollToLine(800);
      const at=()=>{const b=p.terminal.buffer.active;return [b.viewportY,b.viewportY<b.baseY];};
      const out={start:at()};
      const q=await splitArea(p.tab.workArea,'right'); __t11r.panes.push(q);
      await new Promise(r=>setTimeout(r,300)); out.split=at();
      moveTabToArea(p.tab,q.tab.workArea); activateWorkAreaTab(p.tab,false);
      await new Promise(r=>setTimeout(r,300)); out.merge=at();
      moveWorkAreaTab(p.tab,q.tab.workArea.panel,'down');
      await new Promise(r=>setTimeout(r,300)); out.edge=at();
      await closePane(q,{confirm:false}); __t11r.panes=__t11r.panes.filter(x=>x!==q);
      await new Promise(r=>setTimeout(r,300)); out.closed=at();
      out.fit=(()=>{const d=p.fit.proposeDimensions();return [p.terminal.cols===d.cols,p.terminal.rows===d.rows];})();
      return out;
    })()`);
    console.log('T11 moves', JSON.stringify(moves));
    for (const step of ['split', 'merge', 'edge', 'closed']) assert.deepEqual(moves[step], [800, true], step);
    assert.deepEqual(moves.fit, [true, true]);

    // ── 탭 12개 × 2,000줄 ──
    // 셸 시작이 느린 PC에서 명령 하나가 12초 제한을 넘지 않게 탭마다 나눈다.
    await evaluate('window.__t11m={list:[],want:new Map()};true');
    for (let i = 0; i < 12; i++) await evaluate(`(async()=>{
      const p=await newShellTab(${cwd},workAreaFor()); __t11m.list.push(p); __t11r.panes.push(p);
      await new Promise(r=>p.terminal.write(Array.from({length:2000},(_,n)=>'tab${i} '+n).join('\\r\\n')+'\\r\\n',r));
      return true;
    })()`);
    await evaluate(`(async()=>{
      const {list,want}=__t11m;
      for(const [i,p] of list.entries()){ selectTab(p.tab); ${frames}
        if(i%2){ p.terminal.scrollToLine(300+i*50); want.set(p,300+i*50); } else { p.terminal.scrollToBottom(); want.set(p,'bottom'); } }
      return true;
    })()`);
    const bad = [];
    for (let round = 0; round < 2; round++) for (let i = 11; i >= 0; i--) {
      const r = await evaluate(`(async()=>{
        const {list,want}=__t11m,p=list[${i}];
        selectTab(p.tab); ${frames}
        // U3: 숨어서 WebGL을 뗀 패인은 다시 붙은 뒤에 한 번만 맞춘다(DOM 칸 폭으로 먼저 맞추지 않는다). 붙을 때까지 기다린다.
        // 읽던 위치가 있는 탭은 붙기를 기다리지 않고 DOM 칸 폭으로 먼저 맞춘 뒤 webglParked를 내린다(fitPane).
        // 그 뒤 약 160ms에 WebGL이 붙어 다시 맞추므로, 표시만 보지 말고 실제로 붙을 때까지 기다린다.
        // 두 렌더러의 칸 폭이 다른 PC에서 열 수가 25↔26으로 어긋나 들쭉날쭉하게 실패했다.
        for(let k=0;k<40&&(p.webglParked||(hermitTerminalRenderer.state==='ready'&&hermitTerminalConfig.get().webgl!==false&&!p.webgl));k++) await new Promise(r=>setTimeout(r,25));
        ${frames}
        const b=p.terminal.buffer.active,w=want.get(p),d=p.fit.proposeDimensions();
        const ok=(w==='bottom'?b.viewportY===b.baseY:b.viewportY===w)&&p.terminal.cols===d.cols&&p.terminal.rows===d.rows;
        return ok?null:[${i},${round},b.viewportY,b.baseY,w,p.terminal.cols,d.cols,p.renderer,!!p.webglParked];
      })()`);
      if (r) bad.push(r);
    }
    const many = { tabs: await evaluate('__t11m.list.length'), bad };
    assert.deepEqual(many, { tabs: 12, bad: [] });
    await evaluate(`(async()=>{for(const p of __t11r.panes.splice(1))await closePane(p,{confirm:false});return true;})()`);

    // ── 이전 기록 되살림 + 새 출력 300줄 ──
    // 셸 열기·표식 대기·시작 출력 대기를 명령 하나에 넣으면 느린 PC에서 12초 제한을 넘긴다(5회 중 1회). 나눠서 기다린다.
    await evaluate(`(async()=>{
      const saved={text:Array.from({length:120},(_,i)=>'old '+i).join('\\n'),savedAt:Date.now()-3600000};
      const p=await openWorkspace(${cwd},'shell',undefined,undefined,workAreaFor(),true,next=>{next.pendingHistory=saved;});
      __t11r.panes.push(p); __t11r.resume=p;
      return true;
    })()`);
    const markerSeen = await waitFor(() => evaluate('!!__t11r.resume.historyMarker'), 'history marker', 15000).then(() => true, () => false);
    await sleep(1500);   // 셸 시작 출력이 지나가게
    // 이 단계는 CI에서 한 번 25초 동안 답이 없었다(2026-12-18). 쓰기 콜백·그리기 대기 중 하나가 끝나지 않으면 DevTools 명령 전체가
    // 시간 초과로 끝나 어디서 멈췄는지 남지 않았다. 이제 기다림마다 상한을 두고, 넘으면 그 이름을 stalls에 남겨 결과와 함께 싣는다.
    // (쓰기가 끝나지 않았으면 뒤의 내용 확인이 실패하므로 시험이 느슨해지지는 않는다.)
    const resumed = await evaluate(`(async()=>{
      const p=__t11r.resume, stalls=[];
      const bounded=(label,ms,start)=>new Promise(r=>{let done=false;const end=late=>{if(done)return;done=true;if(late)stalls.push(label);r();};
        start(()=>end(false));setTimeout(()=>end(true),ms);});
      const frame=label=>bounded(label,1500,ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
      const write=(label,text)=>bounded(label,5000,ok=>p.terminal.write(text,ok));
      // 그리기 뒤에 바뀌는 상태(새 출력 단추 등)는 두 프레임 뒤 한 번 보지 않고, 될 때까지(최대 2.5초) 본다. 느린 CI에서 프레임이 밀려도 견딘다.
      // 상한을 모두 더해도 21초로, 하네스의 DevTools 명령 제한(25초) 안에서 끝나 멈춘 곳이 결과에 남는다.
      const until=(label,test)=>bounded(label,2500,ok=>{const tick=()=>test()?ok():setTimeout(tick,50);tick();});
      __t11r.state={disposed:!!p.terminal._core?._isDisposed,running:!!p.running,connected:p.section?.isConnected??false};
      await write('write300',Array.from({length:300},(_,i)=>'new '+String(i).padStart(3,'0')).join('\\r\\n')+'\\r\\n');
      p.terminal.scrollToBottom(); await frame('frame-bottom');
      const b=p.terminal.buffer.normal, text=row=>b.getLine(row)?.translateToString(true)??'';
      const marker=p.historyMarker?.line??-1; let start=marker; while(start>0&&b.getLine(start)?.isWrapped)start--;
      let full=''; for(let r=start;r<=marker&&marker>=0;r++) full+=b.getLine(r)?.translateToString(true)??'';
      const divider=marker>=0&&full.trimEnd().startsWith('— 이전 세션 기록')&&!b.getLine(marker+1)?.isWrapped?start:-1;
      const saved2=paneHistoryText(p);
      const out={marker:marker>0, dividerAbove:divider>0, oldAbove:text(0).includes('old 0'),
        savedNew:saved2.includes('new 000')&&saved2.includes('new 299'), savedOld:saved2.includes('old ')||saved2.includes('이전 세션 기록'),
        bottom:b.viewportY===b.baseY};
      // 과거(이전 기록)를 읽는 중 새 출력 50줄: 위치 유지 + '새 출력' 단추, 누르면 맨 아래.
      p.terminal.scrollToLine(5); await frame('frame-scrolled');
      await write('write50',Array.from({length:50},(_,i)=>'late '+i).join('\\r\\n')+'\\r\\n'); await frame('frame-late');
      const button=p.section.querySelector('.terminal-new-output');
      await until('button-shown',()=>!button.hidden);
      out.kept=b.viewportY===5; out.button=!button.hidden;
      button.click(); await frame('frame-after');
      await until('back-to-bottom',()=>b.viewportY===b.baseY&&button.hidden);
      out.after=b.viewportY===b.baseY&&button.hidden;
      return {out,stalls,state:__t11r.state};
    })()`);
    const detail = JSON.stringify({ markerSeen, stalls: resumed.stalls, state: resumed.state });
    if (resumed.stalls.length || !markerSeen) console.log('T11 restore waits', detail);
    assert.deepEqual(resumed.out, { marker: true, dividerAbove: true, oldAbove: true, savedNew: true, savedOld: false, bottom: true, kept: true, button: true, after: true }, detail);
    console.log('T11 restore', JSON.stringify({ moves, many, resumed: resumed.out, stalls: resumed.stalls }));
  } finally {
    await evaluate(`(async()=>{for(const p of (window.__t11r?.panes??[]))await closePane(p,{confirm:false});delete window.__t11r;return true;})()`).catch(() => {});
  }
};
