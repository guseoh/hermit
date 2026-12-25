// 대화 연결을 실행 서비스가 들고 있을 때(명세 6절 B-4): 승인을 기다리는 중에 앱을 껐다 켜도 같은 카드에 답하고, 앞 글이 두 번 보이지 않는다.
// 그사이 설정을 꺼도 서비스에 살아 있는 대화는 거기 다시 붙는다(같은 대화를 두 길로 잇지 않는다).
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fs, path, fixtures, profile, restart }) => {
  const client = require('../../main/service/client.cjs'), settings = path.join(profile, 'service-settings.json'), q = JSON.stringify;
  const prior = await evaluate(`localStorage.getItem('hermit-talk-v1')`);
  fs.writeFileSync(settings, q({ enabled: true }));
  try {
    await restart();
    await waitFor(() => evaluate('api.serviceState().then(s => s.running && s.state === "connected")'), 'service connected', 20000);
    const servicePid = client.locate(profile).pid;
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); 0`);
    const id = await evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(fixtures[0].cwd)} }).chatId`);
    const chat = `hermitAgentChat.activeChats.get(${q(id)})`;
    const texts = selector => evaluate(`[...(${chat}?.tab.host.querySelectorAll(${q(selector)}) ?? [])].filter(n => n.textContent.trim()).map(n => n.innerText || n.textContent)`);
    await evaluate(`${chat}.dispatchTurn('답', []); 0`);
    await waitFor(() => evaluate(`${chat}.turns.at(-1)?.status === 'done'`), 'first turn');
    await evaluate(`${chat}.dispatchTurn('일하기', []); 0`);
    await waitFor(async () => (await texts('.talk-ask')).length === 1, 'approval card');
    await waitFor(() => evaluate(`api.conversationLoad(${q(id)}).then(saved => saved?.turns?.length === 2)`), 'conversation saved');
    await sleep(600); // 배치 저장
    await evaluate(`localStorage.removeItem('hermit-talk-v1'); 0`);

    await restart();
    assert.equal(client.locate(profile).pid, servicePid, '서비스는 앱과 함께 꺼지지 않는다');
    await waitFor(async () => { await evaluate(`${chat} ? 0 : (openAgentChatTab({ conversationId: ${q(id)}, provider: 'codex', cwd: ${q(fixtures[0].cwd)} }), 0)`); return (await texts('.talk-ask')).length === 1; }, 'card after restart', 20000);
    assert.equal(await evaluate(`${chat}.status().waitKind`), 'approval');
    assert.deepEqual([(await texts('.chat-turn')).length, await evaluate(`${chat}.turns.map(t => t.userText)`)], [2, ['답', '일하기']], '앞 글이 두 번 보이지 않는다');
    await evaluate(`activateWorkAreaTab(${chat}.tab); 0`);
    await shot('talk-reattached');
    await evaluate(`${chat}.tab.host.querySelector('.talk-ask .primary').click(); 0`);
    await waitFor(() => evaluate(`${chat}.turns.at(-1).status === 'done'`), 'answered after restart');
    assert.match((await texts('.chat-turn')).at(-1), /만료된 토큰을 막았습니다/);
    await evaluate(`(() => { const c = ${chat}; removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(${q(id)}); return 0; })()`);
  } finally {
    fs.rmSync(settings, { force: true });
    // 시험 프로필의 서비스만 끈다.
    const info = client.locate(profile);
    if (info) {
      try { const gui = await client.connect(info, { kind: 'gui' }); await gui.request('shutdown', { mode: 'stop-all' }).catch(() => {}); gui.close(); } catch {}
      for (let i = 0; i < 40 && client.locate(profile); i++) await sleep(100);
      if (client.locate(profile)) { try { process.kill(info.pid); } catch {} }
    }
    await restart();
    await evaluate(prior === null ? `localStorage.removeItem('hermit-talk-v1'); 0` : `localStorage.setItem('hermit-talk-v1', ${q(prior)}); 0`).catch(() => {});
  }
};
