// 한 터미널에서 모델을 바꿔도 다른 대화의 별칭 이름이 바뀌지 않고, 옛 기록으로는 적용을 확인하지 않는다.
module.exports=async({evaluate,fixtures,assert,waitFor})=>{
  await evaluate(`(async()=>{window.__t16=await newShellTab(${JSON.stringify(fixtures[0].cwd)},workAreaFor());return true})()`);
  await waitFor(()=>evaluate('__t16.running && __t16.atPrompt'),'T16 shell');
  const result=await evaluate(`(async()=>{
    const p=__t16,s=hermitSessions,ms=hermitModelSwitch,confirm=window.confirmAction,restart=window.hermitRestartResumePane;
    const chat=openAgentChatTab({provider:'claude',cwd:p.cwd,model:'opus'});
    const chip=()=>{chat.composerBar.sync();return chat.tab.host.querySelector('.run-model').textContent};
    const sessionId=crypto.randomUUID(),old=Date.now()-60000;
    try {
      Object.assign(p,{agentName:'claude',launcher:'claude',nextModel:'opus'});
      const before=chip();
      hermitAgentDetector.feed(p,'Set model to \\x60Sonnet 5.5\\x60 and saved as your default for new sessions\\r\\n');
      const after=chip(),stored=JSON.parse(localStorage.getItem('hermit-model-alias-cache-v1')||'{}').claude?.opus?.modelId??null;
      Object.assign(p,{agentName:'codex',launcher:'codex',agentState:'started',hookState:'idle',nextModel:null});
      const session={provider:'codex',sessionId,model:'gpt-5.4',modelAt:old,effort:'low',turns:1,updatedAt:Date.now()+1000};
      s.setForTest(p.id,session);
      window.confirmAction=async()=>true;
      window.hermitRestartResumePane=async pane=>pane;
      await ms.applyTerminalConfig(p,{model:'gpt-5.4',effort:'low',nextOnly:false});
      s.setForTest(p.id,session);
      const started=ms.statusOf(p.id)?.text;
      s.setForTest(p.id,{...session,modelAt:Date.now()+5});
      const answered=ms.statusOf(p.id)?.text;
      return {same:before===after,sonnet:/Sonnet/.test(after),stored,started,answered};
    } finally {
      window.confirmAction=confirm;window.hermitRestartResumePane=restart;ms.clearPane(p.id);
      removeWorkAreaTab(chat.tab);await closeTab(p.tab,{confirm:false});delete window.__t16;
    }
  })()`);
  assert.equal(result.same,true,'다른 터미널의 전환 뒤에도 같은 이름이다');
  assert.equal(result.sonnet,false);
  assert.ok(!/Sonnet/.test(result.stored??''),'opus의 뜻으로 Sonnet을 저장하지 않는다');
  assert.equal(result.started,'새 설정으로 시작함 · 응답 오면 확인');
  assert.equal(result.answered,'✓ 적용 확인됨');
};
