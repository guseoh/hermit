// 마지막 답의 모델과 다음 요청의 모델을 다른 자리에서 말한다: GUI·TUI 대화, CLI 터미널.
module.exports = async ({ evaluate, fixtures, assert, waitFor, shot }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  await evaluate(`(async()=>{window.__t19=await newShellTab(${cwd},workAreaFor());return true})()`);
  await waitFor(() => evaluate('__t19.running && __t19.atPrompt'), 't19 shell');
  const result = await evaluate(`(async()=>{
    const s=hermitSessions,p=__t19,frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const bar=hermitComposerBar,caps=bar.capsCache,conf=bar.cliConfigCache,before=[caps.get('claude'),conf?.get('claude')];
    caps.set('claude',{model:{supported:true},effort:{supported:true,values:['low','medium','high']}});
    conf?.set('claude',{model:null});
    s.rememberAlias('claude','opus','claude-opus-5-5');
    const chat=openAgentChatTab({provider:'claude',cwd:p.cwd,model:'opus',effort:'high'});
    const read=()=>{chat.composerBar.sync();const h=chat.tab.host,m=h.querySelector('.run-model'),st=h.querySelector('.composer-switch-status');
      return {name:h.querySelector('.cmp-model-name').textContent,level:h.querySelector('.cmp-model-level').textContent,note:st.hidden?'':st.textContent,title:m.title}};
    const head=()=>{hermitPaneHead.sync(p.tab.workArea);const h=p.tab.workArea.panel.querySelector('.pane-head'),n=h.querySelector('.ph-pending');
      return [h.querySelector('.ph-model-name').textContent,h.querySelector('.ph-effort').textContent,n.hidden?'':n.textContent]};
    const out={};
    try{
      out.fresh=read();
      s.setForTest(chat.chatId??chat.tab.chatId,{provider:'claude',model:'claude-opus-5-5',modelAt:1000,effort:'low'});
      out.same=read();
      chat.setConfig({model:'sonnet'});
      out.next=read();
      chat.tab.setTui(true);out.tui=read();chat.tab.setTui(false);
      selectTab(p.tab);
      Object.assign(p,{agentName:'claude',launcher:'claude',agentState:'started',hookState:'idle',nextModel:null,nextEffort:'high',launchConfig:{model:'opus'}});
      out.started=head();
      s.setForTest(p.id,{provider:'claude',model:'claude-opus-5-5',modelAt:1000});
      out.answered=head();
      hermitAgentDetector.feed(p,'Set model to \\x60Sonnet 5.5\\x60 and saved as your default for new sessions\\r\\n');
      out.said=head();
      s.setForTest(p.id,{provider:'claude',model:'claude-sonnet-5-5',modelAt:Date.now()+1000,effort:'low'});
      out.after=head();
      s.setForTest(p.id,{provider:'claude',model:'claude-opus-5-5',modelSource:'screen'});
      out.screen=head();
      await frame();
      return out;
    }finally{
      before[0]?caps.set('claude',before[0]):caps.delete('claude');before[1]?conf?.set('claude',before[1]):conf?.delete('claude');
      window.__t19chat=chat;
    }
  })()`);
  try {
    assert.deepEqual([result.fresh.name, result.fresh.level, result.fresh.note], ['Opus · 별칭', '높음', ''], JSON.stringify(result.fresh));
    assert.match(result.fresh.title, /마지막 응답 확인 전 · 지난번 Opus 5\.5/, '지난번 버전은 확인된 값과 나눠 적는다');
    assert.deepEqual([result.same.name, result.same.level, result.same.note], ['Opus 5.5', '높음', ''], '추론은 다음 요청의 값이고, 같은 모델이면 말하지 않는다');
    assert.equal(result.next.name, 'Sonnet · 별칭', JSON.stringify(result.next));
    assert.equal(result.next.note, '다음 요청부터 모델이 바뀝니다 · 마지막 응답 Opus 5.5');
    assert.equal(result.tui.note, '이전 Opus 5.5 → 다음 Sonnet · 별칭');
    assert.deepEqual(result.started, ['모델 확인 전', '', 'Opus · 별칭(으)로 시작함'], '고른 추론을 본 값처럼 적지 않는다');
    assert.deepEqual(result.answered, ['Opus 5.5', '', '']);
    assert.deepEqual(result.said, ['Opus 5.5', '', '다음 요청부터 Sonnet 5.5'], 'CLI의 말은 마지막 답을 덮지 않는다');
    assert.deepEqual(result.after, ['Sonnet 5.5', '낮음', '']);
    assert.deepEqual(result.screen, ['Opus 5.5', '', '화면 기준']);
    await shot('t19-head');
  } finally {
    await evaluate(`(async()=>{removeWorkAreaTab(__t19chat.tab);await closeTab(__t19.tab,{confirm:false});delete window.__t19;delete window.__t19chat;return true})()`);
  }
};
