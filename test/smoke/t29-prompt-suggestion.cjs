// 프롬프트 제안: 빈 입력칸에만 흐리게 보이고, Tab으로 채우고, 보내지는 않는다. GUI와 TUI 표시가 같다.
module.exports = async ({ evaluate, command, shot, assert, fixtures }) => {
  const q = JSON.stringify;
  const tab = async (modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers }); };
  const read = () => evaluate(`(()=>{const t=__sg.composerBar.textarea;return {value:t.value,hint:t.placeholder,focus:document.activeElement===t,turns:__sg.turns.length}})()`);
  const send = event => evaluate(`(__sg.onEvent(${q(event)}),0)`);
  const answer = async text => { await evaluate(`(__sg.turns.push({id:'t'+__sg.turns.length,userText:'x',attachments:[],tools:[],assistantText:'',status:'streaming',startedAt:Date.now()}),0)`); await send({ type: 'resume' }); await send({ type: 'delta', text }); await send({ type: 'done', resultText: text }); };
  const fill = value => evaluate(`(()=>{const t=__sg.composerBar.textarea;t.value=${q(value)};t.dispatchEvent(new Event('input',{bubbles:true}));t.focus();return 0})()`);
  const hint = '테스트를 실행해줘  · Tab으로 채우기';
  try {
    // 설정은 기본 꺼짐이고, 찾아서 켤 수 있다.
    await evaluate(`(()=>{localStorage.removeItem('hermit-prompt-suggestions');openAppSettings();hermitSettingsHub.selectPage('models');document.getElementById('settings-prompt-suggestions').scrollIntoView({block:'center',behavior:'instant'});return 0})()`);
    assert.equal(await evaluate(`document.querySelector('#settings-prompt-suggestions input').checked`), false);
    await evaluate(`(()=>{const c=window.__sg=openAgentChatTab({provider:'claude',cwd:${q(fixtures[0].cwd)}});return 0})()`);
    const plain = (await read()).hint;
    await answer('끝');
    await send({ type: 'suggestion', text: '테스트를 실행해줘' });
    assert.equal((await read()).hint, plain, '꺼져 있으면 보이지 않는다');
    await evaluate(`document.querySelector('#settings-prompt-suggestions input').click(),0`);
    await evaluate(`document.getElementById('settings-prompt-suggestions').scrollIntoView({block:'center',behavior:'instant'}),0`);
    await shot('t29-setting');
    await evaluate(`document.getElementById('app-settings').close(),selectTab(__sg.tab),0`);
    assert.equal(await evaluate(`localStorage.getItem('hermit-prompt-suggestions')`), '1');

    await send({ type: 'suggestion', text: '테스트를 실행해줘' });
    assert.equal((await read()).hint, hint);
    await shot('t29-hint');
    // 쓰던 글은 건드리지 않고, 지우면 다시 보인다.
    await fill('쓰던 글'); await tab();
    assert.equal((await read()).value, '쓰던 글');
    await fill(''); await tab(8);
    assert.equal((await read()).value, '', 'Shift+Tab은 초점만 옮긴다');
    await fill(''); await tab();
    const filled = await read();
    assert.deepEqual([filled.value, filled.hint, filled.focus, filled.turns], ['테스트를 실행해줘', plain, true, 1], '채우기만 하고 보내지 않는다');

    // TUI 표시로 바꿔도 남고, 채울 수 있다.
    await fill(''); await send({ type: 'suggestion', text: '테스트를 실행해줘' });
    await evaluate('__sg.tab.setTui(true),0');
    assert.equal((await read()).hint, hint);
    await shot('t29-tui');
    await fill(''); await tab();
    assert.equal((await read()).value, '테스트를 실행해줘');
    await evaluate('__sg.tab.setTui(false),0');
    assert.equal((await read()).hint, plain);

    // 다음 답이 도는 중에 온 늦은 제안은 버린다.
    await fill('');
    await evaluate(`(__sg.turns.push({id:'t-late',userText:'y',attachments:[],tools:[],assistantText:'',status:'streaming',startedAt:Date.now()}),0)`);
    await send({ type: 'resume' }); await send({ type: 'suggestion', text: '늦은 제안' });
    assert.equal((await read()).hint, plain);
    await send({ type: 'done', resultText: '끝' });
  } finally {
    await evaluate(`(()=>{localStorage.removeItem('hermit-prompt-suggestions');document.querySelector('#settings-prompt-suggestions input').checked=false;if(document.getElementById('app-settings').open)document.getElementById('app-settings').close();if(window.__sg)removeWorkAreaTab(__sg.tab);delete window.__sg;return 0})()`);
  }
};
