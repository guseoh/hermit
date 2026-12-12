// 실제 PTY 위에서 재시작 경계만 대체한다. CLI에 명령을 보내지 않는다.
module.exports=async({evaluate,fixtures,assert,waitFor})=>{
  await evaluate(`(async()=>{window.__t15=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());return true})()`);
  await waitFor(()=>evaluate('__t15.running && __t15.atPrompt'),'T15 shell');
  const result=await evaluate(`(async()=>{
    const p=__t15,ms=hermitModelSwitch,confirm=window.confirmAction,restart=window.hermitRestartResumePane;
    const sessionId=crypto.randomUUID(),calls=[];
    Object.assign(p,{agentName:'codex',agentState:'started',hookState:'idle',nextPermission:'plan'});
    hermitSessions.setForTest(p.id,{provider:'codex',sessionId,model:'gpt-5.4',effort:'low',turns:1});
    const patch={model:'gpt-5-mini',effort:'xhigh',nextOnly:false};
    const apply=()=>ms.applyTerminalConfig(p,patch);
    try {
      window.hermitRestartResumePane=async(pane,args)=>{calls.push(args.patch);return pane;};
      window.confirmAction=async()=>false;
      await apply();
      const cancelled=calls.length;
      window.confirmAction=async()=>{p.hookState='waiting';return true};
      await apply();
      const blocked=calls.length;
      p.hookState='idle';
      window.confirmAction=async()=>true;
      await apply();
      const sent=calls.length;
      window.hermitRestartResumePane=async()=>null;
      await apply();
      const failure=ms.statusOf(p.id)?.text;
      await ms.applyTerminalConfig(p,{...patch,nextOnly:true});
      const reservation=p.modelReservation;
      const old=p.runId;
      p.runId='different';
      await ms.openReserved(p,'codex');
      p.runId=old;
      return [cancelled,blocked,sent,calls[0],failure,reservation?.paneId===p.id,p.modelReservation===reservation];
    } finally {
      window.confirmAction=confirm;
      window.hermitRestartResumePane=restart;
      ms.clearPane(p.id);
      await closeTab(p.tab,{confirm:false});
      delete window.__t15;
    }
  })()`);
  assert.deepEqual(result,[0,0,1,{model:'gpt-5-mini',effort:'xhigh',permission:'plan'},'재시작 실패 · 세션 기록 열기',true,true]);
};
