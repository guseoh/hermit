// 대화 연결로 도는 Antigravity 채팅(명세 7절 F-1): 늘 터미널 모양이다. 승인 카드가 보이고, 첫 권한이 '계획'에서 저절로 넓어지지 않고, 일하는 중에 쓴 글은 다음 차례로 간다. 가짜 ACP v1 서버로 본다.
module.exports = async ({ evaluate, command, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, KEYS = ['hermit-talk-v1', 'hermit-talk-agy-v1', 'hermit-chat-permission-v1'];
  const prior = await evaluate(`({ kept: ${q(KEYS)}.map(key => [key, localStorage.getItem(key)]), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const open = () => evaluate(`openAgentChatTab({ provider: 'agy', cwd: ${q(fixtures[0].cwd)} }).chatId`);
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`, host = id => `${chat(id)}.tab.host`;
  const all = (id, selector) => evaluate(`[...${host(id)}.querySelectorAll(${q(selector)})].filter(n => n.checkVisibility()).map(n => n.innerText.trim())`);
  const has = (id, selector, text = '') => async () => (await all(id, selector)).some(one => one.includes(text));
  const click = (id, selector, text = '') => evaluate(`(() => { const n = [...${host(id)}.querySelectorAll(${q(selector)})].find(n => n.checkVisibility() && n.innerText.includes(${q(text)})); if (!n) throw new Error('없음: ' + ${q(selector + ' ' + text)}); n.click(); return 0; })()`);
  const say = async (id, text) => {
    await evaluate(`(() => { const t = ${host(id)}.querySelector('.composer-textarea'); t.focus(); t.value = ${q(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    for (const type of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };
  const last = id => evaluate(`${chat(id)}.turns.at(-1)?.status ?? null`), done = id => waitFor(async () => (await last(id)) === 'done', 'turn done');
  const mode = id => evaluate(`${chat(id)}.talk.state.options.find(option => option.id === 'mode')?.value ?? null`);
  try {
    // 스위치는 Codex와 따로다. Codex만 켜면 Antigravity 채팅은 지금 방식 그대로다.
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); localStorage.removeItem('hermit-talk-agy-v1'); localStorage.removeItem('hermit-chat-permission-v1'); 0`);
    assert.equal(await evaluate(`${chat(await open())}.talk`), null);
    await evaluate(`openAppSettings(); hermitSettingsHub.selectPage?.('models'); 0`);
    await sleep(150);
    await evaluate(`document.getElementById('settings-agy-talk').scrollIntoView({ block: 'center', behavior: 'instant' }); 0`);
    await shot('talk-agy-setting');
    await evaluate(`document.querySelector('#settings-agy-talk input').click(); document.getElementById('app-settings').close(); 0`);
    assert.equal(await evaluate(`localStorage.getItem('hermit-talk-agy-v1')`), '1');

    // ── 첫 권한은 '계획'이고, 그대로 보낸다
    const id = await open();
    assert.equal(await evaluate(`${host(id)}.classList.contains('hermit-tui') || ${chat(id)}.tab.hermitTui`), true, '늘 터미널 모양이다');
    assert.ok(await has(id, '.run-perm', '계획')(), '첫 권한을 넓혀 보이지 않는다');
    await say(id, '답');
    await done(id);
    assert.equal(await mode(id), 'plan');

    // ── 승인 카드가 터미널 모양에서도 다 보인다
    await evaluate(`${chat(id)}.setConfig({ permissionMode: 'default' }); 0`);
    await say(id, '일하기');
    await waitFor(has(id, '.talk-ask'), 'approval card');
    assert.equal(await mode(id), 'default');
    assert.ok(await has(id, '.run-perm', 'agy 설정대로')());
    const covered = () => evaluate(`(() => { const h = ${host(id)}; return Math.round(h.querySelector('.talk-ask').getBoundingClientRect().bottom - h.querySelector('.chat-timeline').getBoundingClientRect().bottom); })()`);
    await waitFor(async () => (await covered()) <= 0, 'card fully visible above the composer');
    assert.match((await all(id, '.talk-ask'))[0], /login\.ts/);
    await shot('talk-agy-approval');
    // 끼워 넣기가 없다. 일하는 중에 쓴 글은 다음 차례다
    assert.equal(await has(id, '.composer-send-btn', '지금 끼워 넣기')(), false);
    await say(id, '답');
    await waitFor(has(id, '.composer-queue-bar', '다음 차례 1'), 'queued');
    await click(id, '.talk-act', '허락');
    // 대기열이 생겨 카드가 잘리면 변경 전체를 상세 창에서 확인한 뒤 한 번만 허락한다.
    if (await has(id, '.talk-review[open]')()) {
      assert.match((await all(id, '.talk-review[open]'))[0], /login\.ts[\s\S]*!expired\(token\)/);
      assert.equal(await last(id), 'streaming');
      await click(id, '.talk-review[open] .talk-act', '이번만 허락');
    }
    await waitFor(async () => (await evaluate(`${chat(id)}.turns.length`)) === 3 && (await last(id)) === 'done', 'queued turn ran');
    assert.ok((await all(id, '.talk-line > summary')).some(line => /login\.ts 고침/.test(line)));
    await shot('talk-agy-done');

    // ── 거절해도 요청은 끝까지 가고, 고친 것으로 적지 않는다
    await say(id, '일하기');
    await waitFor(has(id, '.talk-ask'), 'second approval');
    await click(id, '.talk-act', '거절');
    await done(id);
    assert.ok((await all(id, '.talk-line > summary')).some(line => /login\.ts 거절함/.test(line)));
  } finally {
    await evaluate(`(() => {
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      for (const [key, value] of ${q(prior.kept)}) if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
      return 0;
    })()`).catch(() => {});
  }
};
