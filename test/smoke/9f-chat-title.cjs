// 채팅 탭 이름: 새 채팅 → 첫 요청 → 사용자가 바꾼 이름. 시스템 글로 시작해도 제목은 첫 요청이고, 앱이 지었던 옛 이름은 다시 쓰지 않는다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ ui, evaluate, waitFor, assert, shot, profile, fixtures }) => {
  const fake = setupFakeAgent(profile, 'fake-chat-title'), q = JSON.stringify, cwd = fixtures[0].cwd;
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const open = extra => evaluate(`openAgentChatTab({ provider: 'claude', cwd: ${q(cwd)}, ...${q(extra ?? {})} }).chatId`);
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`;
  const names = id => evaluate(`(() => { tasksSidebar(); const tab = ${chat(id)}.tab, row = [...tab.workArea.strip.children].find(n => n.workspaceTab === tab);
    return [tab.name, row?.querySelector('.work-tab-label')?.textContent ?? tab.workArea.strip.querySelector('.work-tab[data-active] .work-tab-label')?.textContent, ${ui.listEl}.textContent.includes(tab.name)]; })()`);
  const saved = id => evaluate(`api.conversationLoad(${q(id)}).then(c => c?.title ?? null)`);
  const send = async (id, text) => {
    await evaluate(`${chat(id)}.dispatchTurn(${q(text)}, []); 0`);
    await waitFor(() => evaluate(`${chat(id)}.turns.some(t => t.userText === ${q(text)} && t.status !== 'streaming')`), 'turn settled', 30000);
  };
  try {
    await evaluate(`localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}); 0`);
    const id = await open();
    assert.deepEqual(await names(id), ['새 채팅', '새 채팅', true]);
    // 시스템 글이 먼저 들어와도 이름과 저장된 제목은 첫 요청이다.
    await evaluate(`${chat(id)}.addSystemTurn({ id: 'sys-1', role: 'system', userText: '스레드 결과 1건', attachments: [], tools: [], assistantText: '', status: 'done', startedAt: Date.now() }, { id: 'none' }); 0`);
    assert.equal((await names(id))[0], '새 채팅');
    await send(id, '중복 가입 막기\n자세한 설명');
    assert.deepEqual(await names(id), ['중복 가입 막기', '중복 가입 막기', true]);
    await waitFor(async () => (await saved(id)) === '중복 가입 막기', 'saved title', 5000);
    await shot('chat-title');
    // 사용자가 바꾼 이름은 다음 요청 뒤에도 그대로이고 저장된다.
    await evaluate(`${chat(id)}.tab.name = '가입 고치기'; renderWorkArea(${chat(id)}.tab.workArea); 0`);
    await send(id, '두 번째 요청');
    assert.equal((await names(id))[0], '가입 고치기');
    await waitFor(async () => (await saved(id)) === '가입 고치기', 'saved own title', 5000);
    // 예전 배치에 남은 이름과, 작업에서 넘겨받은 이름.
    assert.equal((await names(await open({ name: 'Claude Code 채팅 · hermit' })))[0], '새 채팅');
    assert.equal((await names(await open({ name: '이어받은 작업' })))[0], '이어받은 작업');
    // 저장된 대화를 다시 열어도 이름이 같다.
    await evaluate(`(() => { const c = ${chat(id)}; removeWorkAreaTab(c.tab); c.tab.onClose(); return 0; })()`);
    await open({ conversationId: id, name: 'Claude Code 채팅 · hermit' });
    await waitFor(() => evaluate(`${chat(id)}.turns.length === 3`), 'restored', 5000);
    assert.equal((await names(id))[0], '가입 고치기');
  } finally {
    await evaluate(`(() => {
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); c.tab.onClose(); }
      ${prior.exe === null ? "localStorage.removeItem('agent-exe-claude')" : `localStorage.setItem('agent-exe-claude', ${q(prior.exe)})`};
      return 0;
    })()`).catch(() => {});
  }
};
