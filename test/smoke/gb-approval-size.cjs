// 같은 승인 요청을 여섯 크기에서 확인한다. 실제 요청은 보내지 않는다.
module.exports = async ({ evaluate, command, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify;
  const was = await evaluate("localStorage.getItem('hermit-talk-v1')");
  await evaluate("localStorage.setItem('hermit-talk-v1','1'); 0");
  const id = await evaluate("openAgentChatTab({provider:'codex',cwd:" + q(fixtures[0].cwd) + "}).chatId");
  const chat = 'hermitAgentChat.activeChats.get(' + q(id) + ')';
  const host = chat + '.tab.host';
  const key = async (key, code, vk, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const write = text => evaluate("(() => { const input=" + host + ".querySelector('.composer-textarea'); input.focus(); input.value=" + q(text) + "; input.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  try {
    await write('일하기');
    await key('Enter', 'Enter', 13);
    await waitFor(() => evaluate("!!" + host + ".querySelector('.talk-ask-cmd')"), '승인 도착');
    await write('보존할 초안');
    for (const on of [true, false]) {
      await evaluate(chat + '.tab.setTui(' + on + ');0');
      assert.equal(await evaluate(chat + '.status().waitKind'), 'approval');
      assert.equal(await evaluate(chat + '.composerBar.getValue()'), '보존할 초안');
      if (on) {
        assert.equal(await evaluate(host + ".querySelector('.tui-loader[data-wait]')?.checkVisibility()"), true);
        assert.equal(await evaluate(host + ".querySelector('.tui-loader').innerText"), '승인 대기');
        await shot('approval-tui-wait');
      }
    }
    for (const [width, height] of [[1536, 816], [1024, 739], [760, 600], [480, 571], [362, 460], [362, 322]]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      await key('ArrowUp', 'ArrowUp', 38, 1);
      await sleep(100);
      const dialog = await evaluate("!!document.querySelector('.talk-review[open]')");
      if (height <= 460) assert.ok(dialog, '좁은 창에는 명령 전체 검토가 필요합니다.');
      if (dialog) {
        await key('y', 'KeyY', 89);
        assert.equal(await evaluate(chat + '.status().waitKind'), 'approval');
        assert.match(await evaluate("document.querySelector('.talk-review[open]').innerText"), /npm test/);
        assert.ok(await evaluate("(() => {const a=document.querySelector('.talk-review[open]');return a.scrollWidth <= a.clientWidth + 1 && a.getBoundingClientRect().bottom <= innerHeight + 1 })()"));
      } else {
        assert.ok(await evaluate("(() => {const c=" + host + ".querySelector('.talk-ask-cmd'),r=c.getBoundingClientRect(),t=c.closest('.chat-timeline').getBoundingClientRect();return r.top>=t.top-1 && r.bottom<=t.bottom+1;})()"));
      }
      await shot('approval-' + width + '-' + height);
      await key('Escape', 'Escape', 27);
      await sleep(100);
      assert.equal(await evaluate(host + ".querySelector('.composer-textarea').value"), '보존할 초안');
    }
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
    await evaluate("(() => {const c=" + chat + "; if(c){removeWorkAreaTab(c.tab);hermitAgentChat.activeChats.delete(c.chatId)}; return 0})()");
    await evaluate(was === null ? "localStorage.removeItem('hermit-talk-v1'); 0" : "localStorage.setItem('hermit-talk-v1'," + q(was) + "); 0");
  }
};
