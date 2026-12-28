// 실행기 없이 검토 화면에만 단계 기록을 제공한다.
module.exports = async ({ evaluate, command, waitFor, shot, assert }) => {
  await evaluate(`(() => {
    const pane = [...panes.values()].find(p => p.tab.task && p.tab.workArea);
    activateWorkAreaTab(pane.tab);
    window.__previousRuns = hermitDag.getRuns;
    hermitDag.getRuns = () => [{ id:'demo-deps', kind:'dag', status:'blocked', goal:'검토',
      nodes:[
        {id:'a', title:'서버 검사', taskId:pane.tab.task.id, status:'failed', error:'테스트 실패', dependsOn:[]},
        {id:'b', title:'결과 확인', status:'pending', dependsOn:['a']},
        {id:'c', title:'최종 확인', status:'pending', dependsOn:['b']}
      ] }];
    openReview('execution'); setReview('execution'); document.dispatchEvent(new Event('hermit-dag-change'));
    return true;
  })()`);
  try {
    const button = id => `document.querySelector('#progress-view .progress-graph [data-node-id="${id}"]')`;
    await waitFor(() => evaluate(`!!${button('c')}`), '단계 그래프');
    await evaluate(`${button('c')}.click(); 0`);
    await waitFor(() => evaluate('!!document.querySelector("#progress-view [data-blocker=a]")'), '실패 원인 버튼');
    await evaluate('document.querySelector("#progress-view [data-blocker=a]").focus(); 0');
    await shot('blocking-step');
    // 일반 버튼의 Enter 기본 동작은 문자 이벤트까지 필요하다.
    for (const type of ['keyDown','keyUp']) await command('Input.dispatchKeyEvent', { type, key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text: type === 'keyDown' ? '\r' : '' });
    assert.deepEqual(await evaluate(`[document.activeElement.dataset.nodeId, ${button('a')}.getAttribute('aria-pressed')]`), ['a','true']);
    await shot('blocking-target');
  } finally {
    await evaluate('hermitDag.getRuns=window.__previousRuns;delete window.__previousRuns; document.dispatchEvent(new Event("hermit-dag-change"));0');
  }
};
