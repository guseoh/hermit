// 한 대화에 주인 하나: 터미널의 대화를 채팅으로 이어 열면 터미널을 먼저 끝낸다. 일하는 중이면 열지 않고, 취소하면 아무것도 바뀌지 않는다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, assert, sleep, shot, profile, fixtures }) => {
  const fake = setupFakeAgent(profile, 'fake-chat-owner'), q = JSON.stringify, cwd = fixtures[1].cwd;
  const prior = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), mode: hermitInitialPrompt.get(), chats: [...hermitAgentChat.activeChats.keys()], ids: tasks.map(t => t.id) })`);
  const dialog = `[...document.querySelectorAll('dialog[open]')].find(d => d.textContent.includes('채팅'))`;
  const chats = () => evaluate(`[...hermitAgentChat.activeChats.values()].filter(c => !${q(prior.chats)}.includes(c.chatId)).map(c => ({ session: c.getState().sessionId, name: c.tab.name, shown: c.tab.workArea?.current === c.tab, index: c.tab.workArea?.tabOrder.indexOf(c.tab) }))`);
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const answer = async accept => {
    await waitFor(() => evaluate(`!!${dialog}`), 'question');
    const text = await evaluate(`${dialog}.textContent`);
    await evaluate(`(() => { const d = ${dialog}, b = [...d.querySelectorAll('button')]; (${accept} ? b.find(x => /열기$/.test(x.textContent)) : b.find(x => x.textContent === '취소')).click(); return 0; })()`);
    await waitFor(() => evaluate(`!${dialog}`), 'question closed');
    return text;
  };
  try {
    await evaluate(`hermitInitialPrompt.set('submit'); localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}); 0`);
    const id = await evaluate(`createPipelineTaskSession({ name: '주인 하나', provider: 'claude', cwd: ${q(cwd)}, prompt: '첫 요청', area: workAreaFor() }).then(made => made.task.id)`);
    const pane = `sessionTabs.get(${q(id)})?.activePane`;
    const menu = async () => {
      await evaluate(`(() => { showTabMenu(${pane}.tab, 40, 40); [...document.querySelectorAll('[role=menuitem]')].find(b => /^채팅으로 ·/.test(b.textContent)).click(); return 0; })()`);
      await sleep(400);
    };
    await waitFor(() => evaluate(`${pane}?.hookState === 'done'`), 'first turn', 40000);
    const conversation = await evaluate(`liveRuns.get(${pane}.runId).session`);

    await sleep(500);

    // 1) 일하는 중에는 열지 않는다.
    fake.config({ workMs: 5000 });
    await evaluate(`api.input(${pane}.id, '오래 걸리는 일\\r'); 0`);
    await waitFor(() => evaluate(`${pane}.hookState === 'working'`), 'working', 20000);
    await menu();
    assert.deepEqual([await chats(), await evaluate(`!!${dialog}`)], [[], false], '일하는 중에는 채팅도 물음도 열리지 않는다');
    await waitFor(() => evaluate(`${pane}.hookState === 'done'`), 'second turn', 20000);

    // 2) 취소하면 그대로다.
    await menu();
    await shot('chat-owner');
    assert.match(await answer(false), /터미널을 닫고 채팅으로 이어 열까요/);
    const pid = fake.events('start').at(-1).pid;
    assert.deepEqual([await chats(), await evaluate(`${pane}.exited !== true && ${pane}.running`), alive(pid)], [[], true, true]);

    // 3) 끝난 것을 확인하지 못하면 채팅을 열지 않고 터미널을 남긴다.
    await evaluate(`window.__owner = hermitAreaView.openTerminalAsChat(${pane}, { close: async () => false }); 0`);
    await answer(true);
    assert.equal(await evaluate('__owner'), null);
    assert.deepEqual([await chats(), await evaluate(`!!${pane}.tab.workArea`)], [[], true]);

    // 4) 이어 열기: 채팅이 보일 때 CLI는 이미 끝나 있고, 같은 대화 번호로 같은 자리에 열린다.
    const order = await evaluate(`${pane}.tab.workArea.tabOrder.indexOf(${pane}.tab)`);
    await menu();
    await answer(true);
    await waitFor(async () => (await chats()).length === 1, 'chat opened', 15000);
    assert.equal(alive(pid), false, 'CLI가 끝난 뒤에 연다');
    await waitFor(() => evaluate(`!sessionTabs.has(${q(id)})`), 'terminal tab gone');
    assert.deepEqual(await chats(), [{ session: conversation, name: '주인 하나', shown: true, index: order }]);
    // 일부러 끝낸 것이므로 실패로 알리지 않는다.
    await sleep(500);
    assert.deepEqual(await evaluate(`hermitNotices.list().map(n => n.text).filter(t => t.includes('주인 하나') && t.includes('실패'))`), []);

    // 5) 같은 대화의 채팅이 이미 있으면 묻지 않고 그 탭으로 간다.
    fake.config({ workMs: 200 });
    await evaluate(`openTaskSession(tasks.find(t => t.id === ${q(id)})).then(() => 0)`);
    await waitFor(() => evaluate(`${pane}?.running === true`), 'terminal again', 20000);
    await waitFor(() => fake.events('ready').length === 2, 'cli ready again', 20000);
    await evaluate(`api.input(${pane}.id, '다시\\r'); 0`);
    await waitFor(() => evaluate(`${pane}.hookState === 'done' && liveRuns.get(${pane}.runId)?.turns?.length > 0`), 'turn after reopen', 20000);
    await menu();
    assert.equal(await evaluate(`!!${dialog}`), false);
    assert.deepEqual((await chats()).map(c => [c.session, c.shown]), [[conversation, true]]);
  } finally {
    await evaluate(`(async () => {
      document.querySelectorAll('dialog[open]').forEach(d => d.close());
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      for (const t of [...tasks]) if (!${q(prior.ids)}.includes(t.id)) { await closeWorkTab(t, { confirm: false }); tasks.splice(tasks.indexOf(t), 1); }
      delete window.__owner; persist();
      ${prior.exe === null ? "localStorage.removeItem('agent-exe-claude')" : `localStorage.setItem('agent-exe-claude', ${q(prior.exe)})`}; hermitInitialPrompt.set(${q(prior.mode)});
      return 0;
    })()`).catch(() => {});
  }
};
