// 대화 연결로 도는 Codex 채팅(명세 6절 B-4): 묻는 것에 대화 안에서 답하고, 일하는 중에 끼워 넣고, 다음 차례에 둔다. 가짜 ACP 서버(fixtures/fake-acp.cjs)로 본다.
module.exports = async ({ evaluate, command, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, prior = await evaluate(`({ panel: byId('results-panel').dataset.collapsed === 'false', on: localStorage.getItem('hermit-talk-v1'), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const open = extra => evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(fixtures[0].cwd)}, ...${q(extra ?? {})} }).chatId`);
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`, host = id => `${chat(id)}.tab.host`;
  const all = (id, selector) => evaluate(`[...${host(id)}.querySelectorAll(${q(selector)})].filter(n => n.checkVisibility()).map(n => n.innerText.trim())`);
  const has = (id, selector, text = '') => async () => (await all(id, selector)).some(one => one.includes(text));
  const click = (id, selector, text = '') => evaluate(`(() => { const n = [...${host(id)}.querySelectorAll(${q(selector)})].find(n => n.checkVisibility() && n.innerText.includes(${q(text)})); if (!n) throw new Error('없음: ' + ${q(selector + ' ' + text)}); n.click(); return 0; })()`);
  const write = (id, text) => evaluate(`(() => { const t = ${host(id)}.querySelector('.composer-textarea'); t.focus(); t.value = ${q(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
  const key = async (name, code, vk, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: vk, modifiers }); };
  const enter = () => key('Enter', 'Enter', 13);
  const say = async (id, text) => { await write(id, text); await enter(); };
  const status = id => evaluate(`(({ state, waitKind }) => state + (waitKind ? ':' + waitKind : ''))(${chat(id)}.status())`);
  const last = id => evaluate(`${chat(id)}.turns.at(-1)?.status ?? null`); // 보고 있는 채팅은 끝나는 대로 본 것이 되어 상태가 idle이다. 결과는 턴에서 읽는다
  const idle = id => waitFor(async () => (await last(id)) === 'done', 'turn done');
  const inCard = () => evaluate(`document.activeElement?.closest('.talk-ask')?.dataset.ask ?? null`);
  try {
    // 앞 시험이 연 결과 패널이 좁은 분할의 입력과 답변을 덮지 않게 한다.
    if (prior.panel) await evaluate('toggleSidebar("results-panel",true);0');
    // 꺼 두면 지금 방식 그대로다.
    await evaluate(`localStorage.removeItem('hermit-talk-v1'); 0`);
    const old = await open();
    assert.equal(await evaluate(`${host(old)}.querySelector('.talk-tail')`), null);
    // 중단된 턴의 작업에는 초록 체크를 붙이지 않는다(끝까지 됐는지 모른다).
    await evaluate(`(() => { const c = ${chat(old)}, t = { id: 't-x', userText: '멈춘 일', attachments: [], assistantText: '', tools: [{ id: '1', name: 'command_execution', input: 'npm test', output: '', done: true }], status: 'aborted', startedAt: Date.now() }; c.turns.push(t); c.renderTurnDom(t); return 0; })()`);
    assert.equal(await evaluate(`${host(old)}.querySelector('.chat-work-block').dataset.state`), 'idle');
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); 0`);

    // ── 승인: 대화 안에서 묻고, 포커스를 빼앗지 않는다
    const id = await open();
    await say(id, '일하기');
    await waitFor(has(id, '.talk-ask'), 'approval card');
    const covered = () => evaluate(`(() => { const h = ${host(id)}, end = h.querySelector('.talk-ask').getBoundingClientRect().bottom; return Math.round(end - h.querySelector('.chat-timeline').getBoundingClientRect().bottom); })()`);
    await waitFor(async () => (await covered()) <= 0, 'card fully visible above the composer');
    assert.equal(await status(id), 'waiting:approval');
    assert.equal(await inCard(), null, '카드가 떠도 입력칸의 포커스를 빼앗지 않는다');
    const card = (await all(id, '.talk-ask'))[0];
    assert.match(card, /npm test/);
    assert.match(card, /고치기 전에 시험을 돌려 봅니다/);
    assert.doesNotMatch(card, /-Command/, '껍데기 명령은 떼고 보인다');
    assert.ok((await all(id, '.talk-line > summary')).some(line => line.includes('승인 기다림 · npm test')));
    await shot('talk-approval');
    // 키보드만으로: Alt+↑ 카드로, Esc 입력칸으로, 다시 카드에서 Y
    await key('ArrowUp', 'ArrowUp', 38, 1);
    assert.ok(await inCard(), 'Alt+↑로 카드에 간다');
    await key('Escape', 'Escape', 27);
    assert.equal(await inCard(), null, 'Esc로 입력칸에 돌아온다(옆에 겹쳐 뜬 패널이 있어도)');
    await evaluate(`document.querySelector('.workspace-panel:has(.agent-chat-tab .talk-ask) .pane-head [data-act="focus"]').click(); 0`);
    assert.ok(await inCard(), '머리줄의 답하기는 카드로 간다');
    await key('Escape', 'Escape', 27);
    await write(id, '쓰던 글');
    await key('y', 'KeyY', 89);
    assert.equal(await status(id), 'waiting:approval', '입력칸에서 누른 Y는 답이 아니다');
    await write(id, '');
    await key('ArrowUp', 'ArrowUp', 38, 1);
    await key('ㅛ', 'KeyY', 89); // 한글 자판
    await idle(id);
    assert.deepEqual(await all(id, '.talk-ask'), [], '답한 카드는 남지 않는다');
    assert.ok(await evaluate(`document.activeElement === ${host(id)}.querySelector('.composer-textarea')`), '답한 뒤에는 입력칸으로');
    // 한 일: 실패를 숨기지 않고, 펼친 줄은 그대로 있다
    const lines = await all(id, '.talk-line > summary');
    assert.ok(lines.some(line => /실패 1/.test(line)), lines.join(' / '));
    assert.ok(lines.some(line => /login\.ts 고침/.test(line) && /\+21/.test(line) && /−1/.test(line)), lines.join(' / '));
    assert.ok(await has(id, '.talk-more', '변경 전체 보기')());
    await click(id, '.talk-more', '변경 전체 보기');
    assert.equal(await evaluate(`${host(id)}.querySelectorAll('.talk-diff [data-row="add"]').length`), 21);
    await evaluate(`${host(id)}.querySelector('[data-piece="steps"] details:not([open]) > summary').click(); 0`);
    await waitFor(has(id, '.talk-step-target', 'login.ts'), 'steps opened');
    // 단계를 펼치거나 접은 직후, toggle 사건이 오기 전에 줄을 다시 그려도 방금 누른 대로 남는다(바깥 줄의 toggle이 줄을 다시 그린다).
    const pressStep = () => evaluate(`(async () => { const find = () => [...${host(id)}.querySelectorAll('[data-piece="steps"] details.talk-step')].find(n => n.checkVisibility()), step = find(); let toggled = false; step.addEventListener('toggle', () => { toggled = true; });
      step.querySelector('summary').click(); await null; step.closest('.talk-line').dispatchEvent(new Event('toggle'));
      const next = find(); return { pressed: step.open, redrawn: next !== step, toggled, open: next.open, filled: next.childElementCount > 1 }; })()`);
    assert.deepEqual(await pressStep(), { pressed: true, redrawn: true, toggled: false, open: true, filled: true }, '펼친 직후 다시 그려도 펼친 채로');
    assert.deepEqual(await pressStep(), { pressed: false, redrawn: true, toggled: false, open: false, filled: false }, '접은 직후 다시 그려도 접힌 채로');
    assert.match((await all(id, '.chat-turn'))[0], /만료된 토큰을 막았습니다/);
    await shot('talk-done');

    // ── 끼워 넣기와 다음 차례
    await say(id, '멈춤');
    await waitFor(has(id, '.composer-send-btn', '지금 끼워 넣기'), 'steer button');
    await write(id, '답');
    await click(id, '.composer-queue-add-btn', '다음 차례로');
    await waitFor(has(id, '.composer-queue-bar', '다음 차례 1'), 'queued');
    assert.equal(await evaluate(`getComputedStyle(${host(id)}.querySelector('.composer-queue-bar')).position`), 'relative', '입력칸의 바탕(:before)이 다음 차례 줄을 덮지 않는다');
    await write(id, '이쪽으로');
    await shot('talk-steer');
    assert.equal(await evaluate(`document.activeElement === ${host(id)}.querySelector('.composer-textarea')`), true, '끼워 넣기 전 입력 포커스');
    await enter();
    await waitFor(has(id, '.talk-steer', '이쪽으로'), 'steer shown');
    await waitFor(has(id, '.chat-turn', '받음: 이쪽으로'), 'steer answered');
    await waitFor(async () => (await all(id, '.chat-turn')).length === 3 && (await last(id)) === 'done', 'queued turn ran');
    assert.ok((await all(id, '.talk-steer')).some(text => text.includes('끼워 넣음')));
    assert.deepEqual(await all(id, '.composer-queue-bar'), []);
    // 끼워 넣지 못한 글은 잃지 않는다
    await say(id, '멈춤');
    await waitFor(has(id, '.composer-send-btn', '지금 끼워 넣기'), 'steer again');
    await say(id, '못넣기');
    await waitFor(has(id, '.talk-steer', '끼워 넣지 못함'), 'steer refused');
    await click(id, '.talk-steer .talk-link', '다음 차례로');
    await waitFor(has(id, '.composer-queue-bar', '다음 차례 1'), 'refused text queued');
    await evaluate(`document.querySelector('.workspace-panel:has(.agent-chat-tab .talk-tail) .pane-head [data-act="abort"]').click(); 0`); // 머리줄의 중단
    await waitFor(has(id, '.talk-end', '멈췄습니다'), 'stopped');
    assert.equal(await last(id), 'aborted');

    // ── 거절: 요청이 끝난다
    const no = await open();
    await say(no, '묻기');
    await waitFor(has(no, '.talk-ask'), 'second approval');
    await click(no, '.talk-ask-acts button', '거절');
    await waitFor(async () => (await all(no, '.talk-ask')).length === 0 && !['working', 'waiting:approval'].includes(await status(no)), 'denied');

    // ── 질문: 멈추지 않는 질문은 그렇게 적고, 쓰던 답은 지킨다
    const ask = await open();
    await say(ask, '질문');
    await waitFor(has(ask, '.talk-ask[data-kind="question"]'), 'question card');
    assert.match((await all(ask, '.talk-ask'))[0], /답을 기다리지 않고/);
    await click(ask, '.talk-act', '답하기');
    assert.ok(await has(ask, '.talk-ask-warn', '답해야')(), '꼭 답할 칸이 비면 보내지 않는다');
    assert.deepEqual(await evaluate(`(() => {
      const question = ${host(ask)}.querySelector('.talk-ask[data-kind=question]');
      const input = question.querySelector('.talk-option input'), error = document.getElementById(input.getAttribute('aria-describedby'));
      return [document.activeElement === input, input.getAttribute('aria-invalid'), input.closest('.talk-field').contains(error), question.querySelector('.talk-optional')?.open];
    })()`), [true, 'true', true, false]);
    await shot('talk-question-error');
    await evaluate(`${host(ask)}.querySelectorAll('.talk-option input')[1].click(); 0`);
    assert.equal(await evaluate(`${host(ask)}.querySelector('.talk-field [aria-invalid=true]') === null`), true);
    await evaluate(`${host(ask)}.querySelector('.talk-optional summary').click(); 0`);
    const labels = await all(ask, '.talk-field:not(fieldset) > label');
    assert.equal(labels.length, 2);
    assert.ok(labels.every(text => text.endsWith('(선택)')));
    assert.equal(await evaluate(`${host(ask)}.querySelector('.talk-field input[type=password]') !== null`), true, '비밀 값은 가린다');
    assert.equal(await evaluate(`${host(ask)}.querySelector('.talk-field input[type=password]').getClientRects().length > 0`), true);
    await shot('talk-question');
    await click(ask, '.talk-act', '답하기');
    await waitFor(has(ask, '.talk-asked', '나'), 'answer recorded');
    assert.deepEqual(await all(ask, '.talk-ask'), []);

    // ── 끊김: 성공으로 바꾸지 않는다. 다음 요청은 새로 붙어 보낸다
    const dies = await open();
    await say(dies, '죽기');
    await waitFor(async () => (await last(dies)) === 'error', 'lost link');
    assert.ok(await has(dies, '.talk-end[data-tone="error"]')());
    await say(dies, '답');
    await idle(dies);

    // ── 터미널 모양 채팅에서도 같은 카드가 나온다
    const tui = await open({ tui: true });
    await say(tui, '일하기');
    await waitFor(has(tui, '.talk-ask'), 'card in the terminal-style chat');
    assert.ok(await has(tui, '.tui-loader[data-wait]', '승인 대기')(), '기다리는 동안 실행 중이라고 하지 않는다');
    await shot('talk-tui');
    await click(tui, '.talk-act', '허락');
    await idle(tui);
    await say(tui, '질문');
    await waitFor(has(tui, '.talk-optional summary'), 'TUI 선택 항목');
    await click(tui, '.talk-act', '답하기');
    assert.ok(await has(tui, '.talk-field .talk-ask-warn', '답해야')());
    const expand = await evaluate(`(() => {
      const panel = ${chat(tui)}.tab.workArea.panel;
      if (leaves().length < 2 || panel.dataset.maximized) return false;
      toggleMaximizedPanel(panel); return true;
    })()`);
    await evaluate("toast('입력 중 새 알림', { timeout: 4000 }); 0");
    await sleep(250);
    await shot('talk-tui-question');
    const unobscured = await evaluate(`(() => {
      const box = ${host(tui)}.querySelector('.chat-composer').getBoundingClientRect();
      const showing = [...document.querySelectorAll('#toasts .toast:not([data-leaving])')].filter(n => n.checkVisibility());
      return box.width > 0 && showing.some(n => n.innerText.includes('입력 중 새 알림')) && showing.every(node => {
        const r = node.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
          (r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom);
      });
    })()`);
    if (expand) await evaluate(`toggleMaximizedPanel(${chat(tui)}.tab.workArea.panel); 0`);
    assert.equal(unobscured, true, '알림은 채팅 입력과 도구를 가리지 않는다');
    await evaluate(`${host(tui)}.querySelector('.talk-option input').click(); 0`);
    await click(tui, '.talk-act', '답하기');
    await waitFor(has(tui, '.talk-asked', '가'), 'TUI 질문 응답');

    // ── 설정: 켜고 끄는 자리
    await evaluate(`openAppSettings(); hermitSettingsHub.selectPage?.('models'); 0`);
    await sleep(150);
    await evaluate(`document.getElementById('settings-codex-talk').scrollIntoView({ block: 'center', behavior: 'instant' }); 0`);
    const setting = `document.querySelector('#settings-codex-talk input')`;
    await shot('talk-setting');
    assert.equal(await evaluate(`${setting}.checked`), true);
    await evaluate(`${setting}.click(); 0`);
    assert.equal(await evaluate(`localStorage.getItem('hermit-talk-v1')`), null);
    await evaluate(`${setting}.click(); 0`);
    assert.equal(await evaluate(`localStorage.getItem('hermit-talk-v1')`), '1');
    await evaluate(`document.getElementById('app-settings').close(); 0`);

    // ── 좁은 창에서도 답할 단추가 잘리지 않는다
    const narrow = await open();
    await say(narrow, '일하기');
    await waitFor(has(narrow, '.talk-ask'), 'narrow card');
    await evaluate(`${host(narrow)}.style.width = '340px'; 0`);
    await sleep(100);
    const cut = await evaluate(`(() => { const h = ${host(narrow)}, edge = h.getBoundingClientRect(); return [...h.querySelectorAll('.talk-ask-acts button, .composer-box-actions button')].filter(b => b.checkVisibility()).filter(b => { const r = b.getBoundingClientRect(); return r.right > edge.right + 1 || r.left < edge.left - 1; }).map(b => b.innerText); })()`);
    await shot('talk-narrow');
    assert.deepEqual(cut, []);
  } finally {
    await evaluate(`(() => {
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      if (${prior.panel} && byId('results-panel').dataset.collapsed === 'true') toggleSidebar('results-panel',false);
      ${prior.on === null ? `localStorage.removeItem('hermit-talk-v1')` : `localStorage.setItem('hermit-talk-v1', ${q(prior.on)})`};
      return 0;
    })()`).catch(() => {});
  }
};
