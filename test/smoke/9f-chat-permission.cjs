// 채팅 권한: 파일을 고치지 못하는 권한이면 알리고, 한 번 고른 권한을 에이전트마다 기억한다. 말없이 넓히지 않는다.
module.exports = async ({ evaluate, waitFor, assert, shot, fixtures }) => {
  const key = 'hermit-chat-permission-v1';
  const prior = await evaluate(`({ saved: localStorage.getItem('${key}'), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const open = extra => evaluate(`openAgentChatTab({ provider: 'agy', cwd: ${JSON.stringify(fixtures[0].cwd)}, ...${JSON.stringify(extra ?? {})} }).chatId`);
  const chat = id => `hermitAgentChat.activeChats.get(${JSON.stringify(id)})`;
  const note = id => evaluate(`(() => { const n = ${chat(id)}.tab.host.querySelector('.chat-permission-note'); return n ? { hidden: n.hidden, text: n.querySelector('span').textContent } : null; })()`);
  const permission = id => evaluate(`${chat(id)}.getState().permissionMode`);
  try {
    await evaluate(`localStorage.removeItem('${key}'); 0`);
    const first = await open(), second = await open();
    assert.equal(await permission(first), 'plan', '처음에는 넓히지 않는다');
    assert.deepEqual(await note(first), { hidden: false, text: '읽기만 하는 권한이라 파일을 고치지 못합니다.' });
    await shot('chat-permission');
    await evaluate(`${chat(second)}.tab.host.querySelector('.chat-permission-edit').click(); 0`);
    assert.equal(await permission(second), 'acceptEdits');
    assert.equal((await note(second)).hidden, true);
    // 다른 열린 채팅의 권한은 그대로이고, 새 채팅부터 고른 권한으로 연다.
    assert.equal(await permission(first), 'plan');
    assert.equal(await permission(await open()), 'acceptEdits');
    // 리드는 기억한 권한과 상관없이 계획만 낸다.
    const lead = await evaluate(`openAgentChatTab({ provider: 'claude', cwd: ${JSON.stringify(fixtures[0].cwd)}, lead: true }).chatId`);
    assert.deepEqual([await permission(lead), await note(lead)], ['plan', null]);
    // '이대로 두기'도 고른 것이다.
    await evaluate(`localStorage.removeItem('${key}'); 0`);
    const kept = await open();
    await waitFor(async () => (await note(kept)).hidden === false, 'note again');
    await evaluate(`${chat(kept)}.tab.host.querySelector('.chat-permission-keep').click(); 0`);
    assert.deepEqual([await permission(kept), (await note(kept)).hidden], ['plan', true]);
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('${key}')).agy`), 'plan');
  } finally {
    await evaluate(`(() => {
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${JSON.stringify(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      ${prior.saved === null ? `localStorage.removeItem('${key}')` : `localStorage.setItem('${key}', ${JSON.stringify(prior.saved)})`};
      return 0;
    })()`).catch(() => {});
  }
};
