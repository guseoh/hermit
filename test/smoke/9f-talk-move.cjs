// 터미널과 채팅 사이에서 옮기기(명세 6절 B-6): 쉬는 중이면 옮기고, 일하는 중이면 원래 것을 두고 복사해서 연다. 한 대화를 두 곳에서 쓰지 않는다.
// 터미널은 가짜 CLI, 대화 연결은 가짜 ACP 서버(fixtures/fake-acp.cjs)다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, assert, shot, sleep, profile, fixtures }) => {
  const fake = setupFakeAgent(profile, 'fake-talk-move'), q = JSON.stringify, cwd = fixtures[1].cwd, SOURCE = '01a2acbb-b8bc-7501-9962-4cca8291c260';
  const prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), exe: localStorage.getItem('agent-exe-codex'), chats: [...hermitAgentChat.activeChats.keys()], tabs: allWorkAreaTabs().map(tab => tab.id) })`);
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`, pane = id => `panes.get(${q(id)})`;
  const open = (extra = {}) => evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(cwd)}, ...${q(extra)} }).chatId`);
  const say = (id, text) => evaluate(`${chat(id)}.dispatchTurn(${q(text)}, []); 0`);
  const last = id => evaluate(`${chat(id)}.turns.at(-1)?.status ?? null`), session = id => evaluate(`${chat(id)}.getState().sessionId`);
  const pill = id => evaluate(`${chat(id)}.tab.host.querySelector('.chat-session-pill').textContent`);
  const dialog = `[...document.querySelectorAll('dialog[open]')].find(d => /열까요/.test(d.textContent))`;
  const answer = async accept => {
    await waitFor(() => evaluate(`!!${dialog}`), 'question');
    const text = await evaluate(`${dialog}.innerText`);
    await evaluate(`(() => { const b = [...${dialog}.querySelectorAll('button')]; (${accept} ? b.find(x => /열기$/.test(x.textContent)) : b.find(x => x.textContent === '취소')).click(); return 0; })()`);
    await waitFor(() => evaluate(`!${dialog}`), 'question closed');
    return text;
  };
  const terminals = () => evaluate(`[...panes.values()].filter(p => p.launcher === 'codex' && p.tab && !${q(prior.tabs)}.includes(p.tab.id) && !p.exited).map(p => p.id)`);
  const toasts = () => evaluate(`hermitNotices.list().map(n => n.text)`);
  try {
    fake.config({ workMs: 200 });
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); localStorage.setItem('agent-exe-codex', ${q(fake.executable('codex'))}); 0`);

    // ── 채팅 → 터미널, 답을 기다리는 중: 복사한다
    const id = await open();
    await say(id, '일하기');
    await waitFor(() => evaluate(`${chat(id)}.status().state === 'waiting'`), 'approval');
    const own = await session(id);
    await evaluate(`${chat(id)}.tab.openTerminal(); 0`);
    await waitFor(() => evaluate(`!!${dialog}`), 'copy question');
    await shot('talk-move-ask');
    const asked = await answer(false);
    assert.match(asked, /대화를 복사해서 터미널로 열까요/);
    assert.match(asked, /답을 기다리는 것이 있습니다/);
    assert.deepEqual(await terminals(), [], '취소하면 아무것도 바뀌지 않는다');
    await evaluate(`${chat(id)}.tab.openTerminal(); 0`);
    await answer(true);
    await waitFor(() => fake.events('ready').length === 1, 'copied terminal', 30000);
    const [copied] = await terminals(), args = fake.events('start').at(-1).args;
    assert.deepEqual(args.slice(-2), ['fork', own], '이어 열지 않고 복사해서 연다');
    assert.deepEqual(await evaluate(`[${pane(copied)}.session ?? null, ${pane(copied)}.forkedFrom]`), [null, own], '원래 대화의 번호를 제 것으로 알지 않는다');
    assert.deepEqual([await evaluate(`${chat(id)}.status().state`), await session(id)], ['waiting', own], '채팅은 그대로 답을 기다린다');
    await evaluate(`activateWorkAreaTab(${chat(id)}.tab); ${chat(id)}.talk.answer(${chat(id)}.talk.now().ask.id, { optionId: 'allow_once' }).then(() => 0)`);
    await waitFor(async () => (await last(id)) === 'done', 'chat goes on');
    // 복사본 터미널이 제 번호를 알게 되어도 원래 대화의 주인이 아니다. 채팅은 계속 보낼 수 있다.
    await evaluate(`api.input(${q(copied)}, '복사본에게\\r'); 0`);
    await waitFor(() => evaluate(`liveRuns.get(${pane(copied)}.runId)?.turns?.length > 0`), 'copied terminal turn', 20000);
    assert.notEqual(await evaluate(`liveRuns.get(${pane(copied)}.runId).session`), own);
    await say(id, '답');
    await waitFor(() => evaluate(`${chat(id)}.turns.length === 2 && ${chat(id)}.turns[1].status === 'done'`), 'chat still sends');
    await evaluate(`closeTab(${pane(copied)}.tab, { confirm: false }).then(() => 0)`);

    // ── 채팅 → 터미널, 쉬는 중이고 쓰던 글이 있다: 옮기되 채팅을 남긴다. 터미널이 쓰는 동안 채팅은 보내지 않는다
    await evaluate(`${chat(id)}.composerBar.setValue('쓰던 글'); ${chat(id)}.tab.openTerminal(); 0`);
    const moving = await answer(true);
    assert.match(moving, /이어서 열까요/);
    assert.match(moving, /터미널을 닫기 전에는/);
    await waitFor(() => fake.events('ready').length === 2, 'moved terminal', 30000);
    const [moved] = await terminals();
    assert.deepEqual(fake.events('start').at(-1).args.slice(-2), ['resume', own]);
    await waitFor(() => evaluate(`hermitTerminalConfig.runningAgent(${pane(moved)}) === 'codex' && ${pane(moved)}.running`), 'terminal owns it');
    await evaluate(`activateWorkAreaTab(${chat(id)}.tab); ${chat(id)}.tab.host.querySelector('.composer-send-btn').click(); 0`);
    await sleep(200);
    assert.deepEqual(await evaluate(`[${chat(id)}.turns.length, ${chat(id)}.composerBar.getValue()]`), [2, '쓰던 글'], '보내지 않고 글을 남긴다');
    assert.ok((await toasts()).some(text => text.includes('지금 터미널에서 쓰고 있어')));
    await shot('talk-move-held');
    await evaluate(`closeTab(${pane(moved)}.tab, { confirm: false }).then(() => 0)`);
    await say(id, '답');
    await waitFor(() => evaluate(`${chat(id)}.turns.length === 3 && ${chat(id)}.turns[2].status === 'done'`), 'sends after the terminal is closed');
    assert.equal(await session(id), own);
    // 쓰던 글이 없으면 채팅 탭은 남지 않는다. 목록의 줄도 함께 사라진다.
    await evaluate(`${chat(id)}.composerBar.setValue(''); ${chat(id)}.tab.openTerminal(); 0`);
    assert.match(await answer(true), /현재 채팅 탭을 터미널로 전환합니다/);
    await waitFor(() => evaluate(`!${chat(id)} && !allWorkAreaTabs().some(tab => tab.chatId === ${q(id)})`), 'chat tab gone', 30000);
    assert.equal(await evaluate(`hermitWork.get?.('chat:' + ${q(id)}) ?? null`), null);
    assert.equal((await evaluate(`api.conversationLoad(${q(id)})`)).sessionId, own, '대화는 저장돼 있다');
    await waitFor(() => fake.events('ready').length === 3, 'terminal took over', 30000);
    await evaluate(`Promise.all([...panes.values()].filter(p => p.session?.id === ${q(own)}).map(p => closeTab(p.tab, { confirm: false }))).then(() => 0)`);

    // ── 터미널 → 채팅, 일하는 중: 터미널을 두고 복사한다
    fake.config({ workMs: 60000, signals: [[0, 'working']] });
    const busy = await evaluate(`openWorkspace(${q(cwd)}, 'codex', { id: ${q(SOURCE)} }, ${q(fake.executable('codex'))}, workAreaFor()).then(p => p.id)`);
    await waitFor(() => fake.events('ready').length === 4, 'busy terminal', 30000);
    await evaluate(`api.input(${q(busy)}, '오래 걸리는 일\\r'); 0`);
    await waitFor(() => evaluate(`hermitAreaView.chatEntry(${pane(busy)}.tab)[0].includes('복사해서 열기')`), 'menu says copy', 20000);
    // 대화 연결을 쓰지 않으면 복사할 수 없다. 열지 않고 까닭을 말한다.
    await evaluate(`localStorage.removeItem('hermit-talk-v1'); 0`);
    assert.equal(await evaluate(`hermitAreaView.openTerminalAsChat(${pane(busy)})`), null);
    assert.equal(await evaluate(`!!${dialog}`), false);
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); hermitAreaView.openTerminalAsChat(${pane(busy)}); 0`);
    const copying = await answer(true);
    assert.match(copying, /대화를 복사해서 채팅으로 열까요/);
    assert.match(copying, /터미널은 그대로 둡니다/);
    const copy = await waitFor(() => evaluate(`[...hermitAgentChat.activeChats.values()].find(c => c.talk && c.chatId !== ${q(id)} && !${q(prior.chats)}.includes(c.chatId))?.chatId ?? null`), 'copied chat');
    await waitFor(() => evaluate(`${chat(copy)}.turns.length > 0`), 'past text');
    assert.deepEqual(await evaluate(`${chat(copy)}.turns.map(t => [t.userText, t.assistantText])`), [['지난 요청', '지난 답']]);
    const number = await session(copy);
    assert.ok(number && number !== SOURCE);
    assert.equal(await pill(copy), '복사본 ' + number.slice(0, 8));
    // 이름은 지난 글을 읽은 뒤에 정해진다. 탭과 목록에 바로 보이고, 원래 대화와 구별된다.
    const named = `[...document.querySelectorAll('span, strong, b')].filter(n => !n.children.length && n.textContent.trim() === '지난 요청 복사본' && n.checkVisibility()).length`;
    await waitFor(() => evaluate(`${named} >= 2`), 'named as a copy');
    assert.deepEqual(await evaluate(`[${pane(busy)}.running, ${pane(busy)}.exited ?? false]`), [true, false], '터미널은 계속 일한다');
    await say(copy, '답');
    await waitFor(async () => (await last(copy)) === 'done', 'copy answers');
    await shot('talk-move-copied');

    // ── 다시 열어도 복사본이고, 원래 대화를 다시 복사하지 않는다
    await evaluate(`closeTab(${chat(copy)}.tab, { confirm: false }).then(() => 0)`);
    await waitFor(() => evaluate(`!${chat(copy)}`), 'copy closed');
    await open({ conversationId: copy });
    await waitFor(async () => (await session(copy)) === number, 'copy restored');
    assert.equal(await pill(copy), '복사본 ' + number.slice(0, 8));
    assert.equal(await evaluate(`${chat(copy)}.turns.length`), 2);
  } finally {
    await evaluate(`(async () => {
      document.querySelectorAll('dialog[open]').forEach(d => d.close());
      for (const tab of allWorkAreaTabs()) if (!${q(prior.tabs)}.includes(tab.id)) await closeTab(tab, { confirm: false });
      for (const id of [...hermitAgentChat.activeChats.keys()]) if (!${q(prior.chats)}.includes(id)) hermitAgentChat.activeChats.delete(id);
      for (const [key, value] of [['hermit-talk-v1', ${q(prior.on)}], ['agent-exe-codex', ${q(prior.exe)}]]) if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
      return 0;
    })()`).catch(() => {});
  }
};
