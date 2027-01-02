// 대화에서 찾기(Ctrl+F), 첫 응답 시간, 대화 옆 개요 카드.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fs, path, profile }) => {
  const q = JSON.stringify, prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), theme: localStorage.getItem('hermit-theme'), closed: !sidebarAuto['results-panel'].wanted, listClosed: !sidebarAuto['workspaces-panel'].wanted, chats: [...hermitAgentChat.activeChats.keys()] })`);
  const cwd = path.join(profile, 't36'); fs.mkdirSync(cwd, { recursive: true });
  const shots = async name => { for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot(`${name}-${theme}`); } };
  // 좁으면 펼치기로 해도 접혀 있다. 보이는 것이 아니라 정해 둔 것을 바꾼다.
  const panel = async (closed, name = 'results-panel') => { await evaluate(`if (sidebarAuto[${q(name)}].wanted === ${closed}) document.getElementById(sidebarToggles[${q(name)}]).click(); 0`); await sleep(300); };
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); window.hermitControl?.close?.(); 0`);
    const id = await evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(cwd)} }).chatId`), chat = `hermitAgentChat.activeChats.get(${q(id)})`, host = `${chat}.tab.host`;
    const ask = async text => { await evaluate(`${chat}.dispatchTurn(${q(text)}, []); 0`); await waitFor(() => evaluate(`${chat}.turns.at(-1)?.status === 'done' && ${chat}.turns.at(-1).userText === ${q(text)}`), text); };
    await ask('답');
    assert.equal(await evaluate(`Number.isFinite(${chat}.turns.at(-1).firstMs)`), true, '첫 응답을 안다');
    assert.equal(await evaluate(`${host}.querySelector('.chat-overview').hidden`), true, '질문만 한 대화에는 열리지 않는다');
    for (let i = 0; i < 24; i++) await ask('답 ' + i + (i === 1 ? ' 찾을 낱말' : ''));

    // 찾기: 화면 밖의 글로 간다.
    const key = (target, init) => evaluate(`(() => { const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...${q(init)} }); (${target}).dispatchEvent(e); return e.defaultPrevented; })()`);
    const bar = `${host}.querySelector('.chat-find')`, count = () => evaluate(`${bar}.querySelector('.terminal-search-count').textContent`);
    const type = text => evaluate(`(() => { const i = ${bar}.querySelector('input'); i.value = ${q(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    assert.equal(await key(`${host}.querySelector('textarea')`, { key: 'f', code: 'KeyF', ctrlKey: true }), true);
    assert.equal(await evaluate(`document.activeElement === ${bar}.querySelector('input')`), true);
    await type('찾을 낱말'); await sleep(300);
    assert.equal(await count(), '1 / 1');
    const seen = await evaluate(`(() => { const r = [...CSS.highlights.get('hermit-find-now')][0].getBoundingClientRect(), v = ${host}.querySelector('.chat-timeline').getBoundingClientRect(); return [r.top >= v.top, r.bottom <= v.bottom, r.height > 0]; })()`);
    assert.deepEqual(seen, [true, true, true], '화면 밖의 글로 간다');
    await type('네'); await sleep(300);
    const total = Number((await count()).split(' / ')[1]); assert.equal(total, 25);
    const at = Number((await count()).split(' / ')[0]);
    await key(`${bar}.querySelector('input')`, { key: 'Enter' }); assert.equal(await count(), `${at % total + 1} / 25`);
    await key(`${bar}.querySelector('input')`, { key: 'Enter', shiftKey: true }); assert.equal(await count(), `${at} / 25`);
    await shots('t36-find');
    await ask('답 하나 더');
    await waitFor(async () => await count() === `${at} / 26`, '답이 더 와도 보던 자리를 지킨다');
    await type('없는 글자열'); assert.equal(await count(), '없음');
    await key(`${bar}.querySelector('input')`, { key: 'Escape' });
    assert.deepEqual(await evaluate(`[Boolean(${bar}), CSS.highlights.get('hermit-find').size, document.activeElement === ${chat}.composerBar.textarea]`), [false, 0, true], '닫으면 입력칸으로 돌아온다');

    // 개요: 파일을 고친 대화에서 오른쪽 패널을 닫고 칸이 넓으면 나온다.
    await evaluate(`toggleMaximizedPanel(${chat}.tab.workArea.panel); 0`);
    await panel(false);
    await evaluate(`${host}.querySelector('.chat-timeline').scrollTop = 1e9; window.__rows = () => [...${host}.querySelectorAll('.chat-overview-row')].map(row => row.dataset.key + '=' + row.querySelector('small').textContent); 0`);
    await evaluate(`${chat}.dispatchTurn('고치기', []); 0`);
    await waitFor(() => evaluate(`${chat}.turns.at(-1).tools.length > 1`), '고치기');
    await sleep(400);
    assert.equal(await evaluate(`${host}.querySelector('.chat-overview').hidden`), true, '오른쪽 패널이 열려 있으면 나오지 않는다');
    await panel(true); await panel(true, 'workspaces-panel');
    await waitFor(() => evaluate(`!${host}.querySelector('.chat-overview').hidden`), '개요 카드').catch(async error => { throw Error(error.message + ' ' + await evaluate(`${host}.querySelector('.chat-timeline').clientWidth`)); });
    assert.deepEqual((await evaluate('__rows()')).slice(0, 2), ['todo=1/3', 'files=1개 이상'], q(await evaluate('__rows()')));
    const clear = await evaluate(`(() => { const c = ${host}.querySelector('.chat-overview').getBoundingClientRect(); return [...${host}.querySelectorAll('.chat-turn')].every(t => t.getBoundingClientRect().right <= c.left); })()`);
    assert.equal(clear, true, '글을 덮지 않는다');
    await shots('t36-overview');
    await evaluate(`${host}.querySelector('.chat-overview header button').click(); 0`);
    await evaluate(`${chat}.stop(); 0`);
    await waitFor(() => evaluate(`${chat}.turns.at(-1).status !== 'streaming'`), '멈춤');
    await sleep(400);
    assert.equal(await evaluate(`${host}.querySelector('.chat-overview').hidden`), true, '닫은 대화에서는 다시 열지 않는다');
  } finally {
    await panel(prior.closed).catch(() => {}); await panel(prior.listClosed, 'workspaces-panel').catch(() => {});
    await evaluate(`(async () => { hermitTheme.set(${q(prior.theme)}); if (document.body.classList.contains('panel-maximized')) toggleMaximizedPanel(leaves().find(leaf => leaf.dataset.maximized)); delete window.__rows;
      localStorage.${prior.on === null ? `removeItem('hermit-talk-v1')` : `setItem('hermit-talk-v1', ${q(prior.on)})`};
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); } return 0; })()`).catch(() => {});
  }
};
