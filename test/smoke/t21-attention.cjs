// 답할 것: 대화의 승인을 왼쪽 목록에서 답하고, '다음 요청'이 그 순서로 돌고, 알림이 끊긴 터미널만 표시한다(5단계).
module.exports = async ({ ui, evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`;
  const open = (extra = {}) => evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(fixtures[0].cwd)}, ...${q(extra)} }).chatId`);
  const say = (id, text) => evaluate(`(() => { const t = ${chat(id)}.tab.host.querySelector('.composer-textarea'); t.value = ${q(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })); return 0; })()`);
  const wait = id => waitFor(() => evaluate(`${chat(id)}.status().state === 'waiting'`), '대기 ' + id);
  const row = id => `[...document.querySelectorAll('#side-next .sn-need-row')].find(node => node.dataset.key.startsWith('item:chat:' + ${q(id)}))`;
  const read = id => evaluate(`(() => { tasksSidebar(); const node = ${row(id)}; return node && { text: (node.querySelector('.sn-cmd, .sn-ask')?.textContent ?? ''), buttons: [...node.querySelectorAll('.sn-need-actions button')].map(b => b.textContent) }; })()`);
  const press = (id, label) => evaluate(`(() => { const b = [...${row(id)}.querySelectorAll('button')].find(b => b.textContent === ${q(label)}); b.click(); return 0; })()`);
  const showAll = () => evaluate(`(() => { tasksSidebar(); const more = document.querySelector('#side-next .sn-need-more'); if (more?.getAttribute('aria-expanded') === 'false') more.click(); return 0; })()`);
  const status = id => evaluate(`${chat(id)}.status().state`);
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); window.hermitControl?.close?.(); 0`); // 관제가 열려 있으면 왼쪽 목록이 한 줄로 접힌다
    const a = await open(), b = await open({ tui: true });
    await say(a, '묻기'); await wait(a);
    await say(b, '위험'); await wait(b);
    await showAll(); await sleep(150);
    assert.deepEqual(await read(a), { text: 'git status', buttons: ['거절', '이번만 허락', '요청 보기'] });
    assert.deepEqual(await read(b), { text: 'git push --force', buttons: ['거절', '전체 내용 확인', '요청 보기'] }, '위험한 명령은 목록에서 허락하지 않는다(TUI도 같다)');
    await evaluate(`window.openPanelOverlay?.('workspaces-panel'); 0`); await sleep(250);
    await shot('t21-needs');
    await evaluate(`window.closePanelOverlay?.(); 0`);

    // 다음 요청: 목록의 순서와 같고, 대화에 있으면 그 다음으로 간다. 답할 카드에 포커스가 간다.
    const order = await evaluate(`hermitSidePanel.needEntries(terminalItems()).map(entry => entry.item?.id ?? entry.key)`);
    assert.ok(order.indexOf('chat:' + a) < order.indexOf('chat:' + b), '오래 기다린 것이 먼저: ' + q(order));
    await evaluate(`hermitSidePanel.openNeed(hermitSidePanel.needEntries(terminalItems()).find(entry => entry.item?.id === 'chat:' + ${q(a)})); 0`);
    const next = order[(order.indexOf('chat:' + a) + 1) % order.length];
    assert.equal(await evaluate('focusNextAttention(1)'), next, '보고 있는 대화의 다음');
    await evaluate(`activateWorkAreaTab(${chat(b)}.tab); 0`);
    assert.equal(await evaluate('focusNextAttention(-1)'), order.at(order.indexOf('chat:' + b) - 1), '거꾸로');
    await evaluate(`activateWorkAreaTab(${chat(a)}.tab); document.activeElement.blur(); 0`);

    // 전체 내용 확인: 그 대화의 카드로 간다. 답은 아직 가지 않는다.
    await press(b, '전체 내용 확인');
    await waitFor(() => evaluate(`document.activeElement?.closest('.talk-ask, .talk-review') !== null && ${chat(b)}.tab.host.contains(document.activeElement)`), 'b의 카드에 포커스');
    assert.equal(await status(b), 'waiting');

    // 목록과 카드에서 거의 동시에 눌러도 한 번만 간다. 답이 다른 대화로 가지 않는다.
    const once = await evaluate(`(() => { const ctl = ${chat(a)}, ask = ctl.ask(); return [ctl.replyAsk('다른 번호', 'allow'), ctl.replyAsk(ask.id, 'allow'), ctl.replyAsk(ask.id, 'allow'), ctl.replyAsk(ask.id, 'deny')]; })()`);
    assert.deepEqual(once, [false, true, false, false]);
    await waitFor(async () => (await status(a)) !== 'waiting', 'a 끝남');
    assert.equal(await status(b), 'waiting', 'b는 그대로 기다린다');
    await showAll();
    await press(b, '거절');
    await waitFor(async () => (await status(b)) !== 'waiting', 'b 거절');

    // 질문: 답하기는 카드의 입력으로 간다.
    await say(a, '멈춰묻기'); await wait(a); await showAll(); await sleep(150);
    assert.deepEqual((await read(a)).buttons, ['답하기']);
    await press(a, '답하기');
    await waitFor(() => evaluate(`document.activeElement?.matches('.talk-ask input, .talk-ask textarea')`), '질문의 입력칸');

    // 지금 하는 일
    await say(b, '안멈춤');
    await waitFor(async () => (await status(b)) === 'working', 'b 일함');
    assert.equal(await evaluate(`hermitSidePanel.nowText({ ...terminalItems().find(item => item.id === 'chat:' + ${q(b)}), doing: { name: 'edit', file: 'C:/w/login.ts' } })`), 'login.ts 고치는 중');

    // 알림이 끊긴 터미널: 토큰이 틀린 쪽에만 표시가 나오고, 알림이 오면 사라진다.
    await evaluate(`(async () => { window.__t21 = [await newShellTab(${q(fixtures[0].cwd)}, workAreaFor()), await newShellTab(${q(fixtures[0].cwd)}, workAreaFor())]; return true; })()`);
    await evaluate(`(() => { for (const p of __t21) Object.assign(p, { agentName: 'claude', launcher: 'claude', agentState: 'started' }); __t21[0].hookRefused = { count: 2, at: Date.now() }; tasksSidebar(); return 0; })()`);
    await ui.showAll();
    const trouble = () => evaluate(`__t21.map(p => { tasksSidebar(); const row = document.querySelector('#side-next [data-key="row:' + p.id + '"]'); return [row ? Boolean(row.querySelector('.sn-now')?.textContent.includes('상태 알림을 받지 못함')) : null, Boolean(row?.querySelector('[data-act=hook-why]'))]; })`);
    assert.deepEqual(await trouble(), [[true, true], [false, false]]);
    await evaluate(`window.openPanelOverlay?.('workspaces-panel'); 0`); await sleep(250);
    await sleep(200);
    const seen = await evaluate(`(() => { const row = document.querySelector('#side-next [data-key="row:' + __t21[0].id + '"]'), now = row.querySelector('.sn-now'), b = row.querySelector('[data-act=hook-why]'), r = b.getBoundingClientRect();
      return { whole: now.scrollWidth <= now.clientWidth, seen: getComputedStyle(b).opacity === '1' && r.width > 0, apart: (() => { const text = document.createRange(); text.selectNodeContents(now); return text.getBoundingClientRect().right <= r.left + 1; })() || now.getBoundingClientRect().bottom <= r.top + 1 }; })()`);
    assert.deepEqual(seen, { whole: true, seen: true, apart: true }, '글이 잘리지 않고 단추가 보인다');
    await shot('t21-hook');
    await evaluate(`window.closePanelOverlay?.(); 0`);
    const report = await evaluate(`api.agentDiagnose({ activity: hermitAgentActivity() }).then(all => { const row = all.rows.find(r => r.id === 'claude'); return [row.installed, row.verdict.label, row.hook.troubled.length]; })`);
    assert.equal(report[2], 1);
    assert.notEqual(report[1], '정상');
    await evaluate(`__t21[0].hookAt = Date.now() + 1; tasksSidebar(); 0`);
    await ui.showAll(); // 돌아온 터미널은 쉬는 줄이라 다시 접힐 수 있다
    assert.deepEqual(await trouble(), [[false, false], [false, false]]);
  } finally {
    await evaluate(`(async () => {
      for (const p of window.__t21 ?? []) await closeTab(p.tab, { confirm: false });
      delete window.__t21;
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      ${prior.on === null ? `localStorage.removeItem('hermit-talk-v1')` : `localStorage.setItem('hermit-talk-v1', ${q(prior.on)})`};
      return 0;
    })()`).catch(() => {});
  }
};
