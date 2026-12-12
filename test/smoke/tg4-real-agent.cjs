// G2 '실제 에이전트 실행 환경': 실제 Claude CLI에 짧은 프롬프트 1건을 앱의 보통 제출 경로로 보낸다.
// 유료 요청이 나가므로 HERMIT_REAL_AGENT=1과 HERMIT_TEST_CLAUDE(실행 파일 경로)가 모두 있을 때만 돈다.
// 도구를 쓰지 않는 계산 한 줄이라 파일을 바꾸지 않는다. 신뢰 확인 창을 피하려고 저장소 폴더에서 연다.
module.exports=async({evaluate,waitFor,sleep,shot,assert})=>{
  if(process.env.HERMIT_REAL_AGENT!=='1')return;
  const exe=process.env.HERMIT_TEST_CLAUDE;
  assert.ok(exe,'HERMIT_TEST_CLAUDE');
  const cwd=JSON.stringify(process.cwd());
  const screen=`(()=>{const p=window.__real,b=p.terminal.buffer.active,out=[];
    for(let i=0;i<b.length;i++)out.push(b.getLine(i)?.translateToString(true)??'');return out.join('\\n');})()`;
  const started=Date.now();
  try {
    await evaluate(`openWorkspace(${cwd},'claude',undefined,${JSON.stringify(exe)},workAreaFor(),true).then(p=>{window.__real=p;return p.id})`);
    await waitFor(()=>evaluate('!!window.__real?.running && window.__real.agentState==="started"'),'claude started',45000);
    // 입력란이 그려질 때까지 기다린다. 신뢰 확인이 뜨면 자동으로 수락하지 않고 멈춘다.
    await waitFor(async()=>{
      const text=await evaluate(screen);
      if(/trust (the files|this folder)/i.test(text)){await shot('tg4-trust');throw Error('폴더 신뢰 확인 창: 자동 수락하지 않음');}
      if(/Choose the text style|Dark mode \(colorblind/i.test(text)){await shot('tg4-onboarding');throw Error('Claude 첫 실행 화면: 로그인된 설정이 아님');}
      // 입력 상자: 가로줄 사이의 ❯ 줄.
      return /─{10,}\n❯/.test(text);
    },'claude input ready',60000);
    await sleep(1500);
    const ready=Date.now();
    const prompt='Reply with the word HERMIT immediately followed by the result of 17+25, no spaces, nothing else. Do not use any tools.';
    if(process.env.HERMIT_REAL_AGENT_DRY==='1'){
      // 진단: Enter 없이 붙여 넣기만 하고 제출 판정에 쓰는 값을 3.5초 동안 기록한다(유료 요청 없음).
      const trace=await evaluate(`(async()=>{const p=window.__real,before={run:p.runId,rev:p.inputRevision,out:p.outputCount};
        await window.ptyBridge.pasteToActiveTerminal(${JSON.stringify(prompt)},{pane:p,submit:false,label:'진단'});
        const rows=[];for(let i=0;i<7;i++){await new Promise(r=>setTimeout(r,500));
          rows.push({run:p.runId===before.run,rev:p.inputRevision,out:(p.outputCount??0)-(before.out??0),composing:!!p.composing});}
        return {before,rows};})()`);
      console.log('DRY',JSON.stringify(trace));
      console.log('SCREEN\n'+(await evaluate(screen)).split('\n').filter(l=>l.trim()).slice(-14).join('\n'));
      return;
    }
    const submitted=await evaluate(`window.ptyBridge.pasteToActiveTerminal(${JSON.stringify(prompt)},{pane:window.__real,submit:true,waitForSubmit:true,label:'G2 실제'})`);
    assert.equal(submitted,true,'제출 확인');
    await waitFor(()=>evaluate('window.__real.hookState==="working"||window.__real.hookState==="done"'),'turn working',30000);
    await waitFor(()=>evaluate('window.__real.hookState==="done"'),'turn done',180000);
    const done=Date.now();
    const text=await evaluate(screen);
    assert.match(text,/HERMIT42/,'답변 화면 표시');
    const run=await evaluate('api.runsList().then(list=>list.find(r=>r.id===window.__real.runId)??null)');
    assert.ok(run,'실행 기록');
    assert.deepEqual(run.turns.map(turn=>[turn.index,turn.status]),[[1,'done']]);
    await shot('tg4-real-agent');
    console.log('G2 real agent',JSON.stringify({startMs:ready-started,turnMs:done-ready,turns:run.turns.length,hook:'done',answer:'HERMIT42'}));
    await evaluate(`window.ptyBridge.pasteToActiveTerminal('/exit',{pane:window.__real,submit:true,label:'종료'})`);
    await waitFor(()=>evaluate('window.__real.agentState==="returned"||!window.__real.running'),'claude exit',30000);
  } finally {
    await evaluate('(async()=>{if(window.__real)await closeTab(window.__real.tab,{confirm:false});delete window.__real;return true})()').catch(()=>{});
  }
};
