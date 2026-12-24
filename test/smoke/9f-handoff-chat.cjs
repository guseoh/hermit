// 채팅에서 이어받기: 같은 창에서 에이전트·모델·받는 곳을 고른다.
// 전에는 Antigravity로 넘길 때 CLI가 준비되기 전에 한 번만 붙여 넣어, 첫 요청이 도착하지 않았다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, sleep, assert, shot, profile, fixtures }) => {
  const fake = setupFakeAgent(profile, 'fake-handoff-chat');
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-agy'), mode: hermitInitialPrompt.get(), prefs: hermitQuotaWatch.getPrefs(), ids: tasks.map(t => t.id), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const dialog = 'byId("handoff-dialog")';
  const place = () => evaluate(`[...byId('handoff-place').querySelectorAll('[aria-pressed=true]')].map(b => b.dataset.place).join()`);
  const open = async () => {
    await evaluate(`[...hermitAgentChat.activeChats.get(__handoffChat).tab.host.querySelectorAll('.chat-hdr-btn')].find(b => b.textContent.includes('이어받기')).click(); 0`);
    await waitFor(() => evaluate(`${dialog}.open && !byId('handoff-items').hidden && !byId('handoff-prepare').disabled`), 'handoff dialog ready', 20000);
  };
  const pick = id => evaluate(`${dialog}.querySelector('.handoff-agent[data-id=${id}]').click(); 0`);
  try {
    await evaluate(`(() => {
      localStorage.setItem('agent-exe-agy', ${JSON.stringify(fake.executable('agy'))}); hermitInitialPrompt.set('submit'); hermitQuotaWatch.savePrefs({ targets: {} });
      const chat = openAgentChatTab({ provider: 'claude', cwd: ${JSON.stringify(fixtures[0].cwd)} });
      chat.turns.push({ id: 't-0', role: 'system', userText: '시스템 안내', attachments: [], tools: [], assistantText: '', status: 'done', startedAt: Date.now() });
      chat.turns.push({ id: 't-1', userText: '중복 가입 막기', attachments: [], tools: [], assistantText: '고유 제약을 더했습니다', status: 'done', startedAt: Date.now() });
      window.__handoffChat = chat.chatId;
      return 0;
    })()`);

    // 1) 5초 뒤에 준비되는 Antigravity: 본문이 정확히 한 번 도착하고 전달 기록이 남는다.
    fake.config({ mode: 'ok', readyDelayMs: 5000 }).reset();
    await open();
    assert.equal(await evaluate(`byId('handoff-place').hidden`), false, '채팅에서 열면 받는 곳을 고른다');
    await pick('claude');
    assert.equal(await place(), 'chat');
    await pick('agy');
    assert.equal(await place(), 'terminal', 'Antigravity 채팅은 읽기 전용이라 터미널이 먼저다');
    await shot('handoff-chat');
    await evaluate(`byId('handoff-prepare').click(); 0`);
    await waitFor(() => fake.submits().length === 1, 'agy receives the request', 60000);
    await sleep(2000);
    assert.deepEqual([fake.events('paste').length, fake.submits().length], [1, 1], '한 번만 넣는다');
    assert.match(fake.submits()[0], /중복 가입 막기/);
    const task = await evaluate(`(() => { const t = tasks.find(item => !${JSON.stringify(prior.ids)}.includes(item.id)); return { name: t.name, provider: t.provider, state: hermitDeliveries.get(t.id)?.state }; })()`);
    assert.deepEqual(task, { name: '중복 가입 막기', provider: 'agy', state: 'done' }, '이름은 시스템 글이 아닌 첫 요청');

    // 2) 채팅으로 받기: 고른 모델로 새 채팅을 열고, 본문은 입력칸에만 넣는다.
    await open();
    await pick('claude');
    await evaluate(`(() => { const box = ${dialog}.querySelector('select[aria-label="모델"]'); box.value = 'opus'; box.dispatchEvent(new Event('change')); byId('handoff-prepare').click(); return 0; })()`);
    const fresh = `[...hermitAgentChat.activeChats.values()].find(c => c.chatId !== __handoffChat && !${JSON.stringify(prior.chats)}.includes(c.chatId))`;
    await waitFor(() => evaluate(`!!(${fresh})`), 'new chat');
    const got = await evaluate(`(() => { const c = ${fresh}, s = c.getState(); return { provider: s.provider, model: s.model, text: c.composerBar.getValue(), turns: c.turns.length, state: hermitDeliveries.get(c.chatId)?.state, source: hermitAgentChat.activeChats.has(__handoffChat) }; })()`);
    assert.match(got.text, /중복 가입 막기/);
    assert.deepEqual({ ...got, text: '' }, { provider: 'claude', model: 'opus', text: '', turns: 0, state: 'pasted', source: true });

    // 3) 터미널에서 열면 받는 곳을 묻지 않는다.
    await evaluate(`openHandoff(tasks.find(t => t.provider === 'codex')); 0`);
    await waitFor(() => evaluate(`${dialog}.open`), 'terminal handoff');
    assert.equal(await evaluate(`byId('handoff-place').hidden`), true);
  } finally {
    await evaluate(`(async () => {
      if (${dialog}.open) ${dialog}.close();
      for (const chat of [...hermitAgentChat.activeChats.values()]) if (!${JSON.stringify(prior.chats)}.includes(chat.chatId)) { removeWorkAreaTab(chat.tab); hermitAgentChat.activeChats.delete(chat.chatId); }
      for (const task of tasks.filter(t => !${JSON.stringify(prior.ids)}.includes(t.id))) {
        const tab = sessionTabs.get(task.id);
        if (tab) await closeTab(tab, { confirm: false });
        tasks.splice(tasks.indexOf(task), 1);
      }
      persist();
      delete window.__handoffChat;
      hermitInitialPrompt.set(${JSON.stringify(prior.mode)});
      hermitQuotaWatch.savePrefs(${JSON.stringify(prior.prefs)});
      ${prior.exe === null ? `localStorage.removeItem('agent-exe-agy')` : `localStorage.setItem('agent-exe-agy', ${JSON.stringify(prior.exe)})`};
      return 0;
    })()`).catch(() => {});
  }
};
