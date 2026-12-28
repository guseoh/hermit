// 표시만 전환할 때 실행 주체, 승인, 초안이 그대로 남는다.
module.exports = async ({ evaluate, waitFor, assert, fixtures, shot }) => {
  const q = JSON.stringify, previous = await evaluate("localStorage.getItem('hermit-talk-v1')");
  await evaluate("localStorage.setItem('hermit-talk-v1','1');0");
  const id = await evaluate('openAgentChatTab({ provider:"codex", cwd:' + q(fixtures[0].cwd) + ' }).chatId');
  const chat = 'hermitAgentChat.activeChats.get(' + q(id) + ')';
  const tab = chat + '.tab';
  try {
    const total = await evaluate('hermitAgentChat.activeChats.size');
    await evaluate(chat + '.composerBar.setValue("초안 유지 확인"); 0');
    for (const on of [true, true, false]) {
      await evaluate('(() => {const tab = ' + tab + '; const modes = hermitMenus.panelEntries(tab.workArea).find(entry => entry?.[0] === "채팅 표시")[1]; modes[' + Number(on) + '][1](); return true;})()');
      await waitFor(() => evaluate(tab + '.hermitTui === ' + on), '같은 대화 표시 변경');
      assert.equal(await evaluate('hermitAgentChat.activeChats.size'), total);
      assert.equal(await evaluate(chat + '.composerBar.getValue()'), '초안 유지 확인');
      assert.equal(await evaluate(tab + '.conversationId'), id);
    }
    await evaluate(tab + '.focusEditor();hermitControl.open({view:"flow"});0');
    await shot('ge-control');
    await evaluate('hermitControl.close();0');
    assert.ok(await evaluate(tab + '.host.contains(document.activeElement)'));
    await evaluate(tab + '.setTui(true);0');
    await shot('ge-tui');
  } finally {
    await evaluate('hermitControl.close();' + chat + '.composerBar.setValue("");closeTab(' + tab + ', {confirm:false}).then(() => 0)');
    await evaluate(previous == null ? "localStorage.removeItem('hermit-talk-v1');0" : "localStorage.setItem('hermit-talk-v1'," + q(previous) + ");0");
  }
};
