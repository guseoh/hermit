// 2단계: 차례를 기다리는 글을 그 자리에서 고치고 지금 보낸다. 목표마다 무엇으로 충족됐는지 본다.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), chats: [...hermitAgentChat.activeChats.keys()], theme: hermitTheme.get().resolved })`), run = `pipe-${Date.now()}-goals`;
  const sha = c => c.repeat(40);
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); window.hermitControl?.close?.(); 0`);
    const id = await evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(fixtures[0].cwd)} }).chatId`);
    const chat = `hermitAgentChat.activeChats.get(${q(id)})`, host = `${chat}.tab.host`;
    const key = (target, name, more = '') => evaluate(`${target}.dispatchEvent(new KeyboardEvent('keydown', { key: ${q(name)}, bubbles: true, cancelable: true ${more} })); 0`);
    const write = text => evaluate(`(() => { const t = ${host}.querySelector('.composer-textarea'); t.value = ${q(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    const say = async text => { await write(text); await key(`${host}.querySelector('.composer-textarea')`, 'Enter'); };
    const chips = () => evaluate(`[...${host}.querySelectorAll('.composer-chip-line')].map(n => n.textContent)`);
    const act = (n, label) => evaluate(`(() => { const b = [...${host}.querySelectorAll('.composer-chip.queue')][${n}].querySelector('button[title^="' + ${q(label)} + '"]'); if (!b) return false; b.click(); return true; })()`);
    const edit = `${host}.querySelector('.composer-queue-edit')`;
    const state = () => evaluate(`${chat}.status().state`);
    await say('멈춤');
    await waitFor(async () => (await state()) === 'working', '일하는 중');
    for (const text of ['하나', '둘']) { await write(text); await evaluate(`${host}.querySelector('.composer-queue-add-btn').click(); 0`); }
    await waitFor(async () => (await chips()).length === 2, '둘 기다림');
    // 고치기: 입력칸에 쓰던 글과 섞이지 않는다. Esc는 되돌린다.
    await write('쓰던 글');
    assert.equal(await act(0, '고치기'), true);
    await waitFor(() => evaluate(`document.activeElement === ${edit}`), '고치는 칸에 포커스');
    await evaluate(`${edit}.value = '버릴 글'; 0`); await key(edit, 'Escape');
    assert.deepEqual(await chips(), ['하나', '둘']);
    await act(0, '고치기'); await sleep(50);
    await evaluate(`${edit}.value = '하나 고침'; 0`);
    await shot('t31-edit-dark');
    assert.match(await evaluate(`${host}.querySelector('.composer-queue-head').textContent`), /고치는 중/);
    // 고치는 도중에 차례가 와도 옛 글은 나가지 않는다.
    await evaluate(`${chat}.talk.steer('끝내 줘').catch(() => {}); 0`);
    await waitFor(async () => (await state()) !== 'working', '앞 요청이 끝남'); await sleep(300);
    assert.equal(await evaluate(`${edit}?.value`), '하나 고침', '다시 그려도 고치던 글이 남는다');
    assert.equal(await evaluate(`${host}.textContent.includes('버릴 글')`), false);
    await key(edit, 'Enter');
    await waitFor(() => evaluate(`[...${host}.querySelectorAll('.chat-turn')].some(n => n.textContent.includes('하나 고침'))`), '고친 글이 나감');
    await waitFor(async () => !(await chips()).length && (await state()) !== 'working', '모두 나감');
    assert.equal(await evaluate(`${host}.querySelector('.composer-textarea').value`), '쓰던 글');
    // 지금 보내기: 일하는 중이면 끼워 넣고, 순서를 건너뛴다.
    await say('멈춤');
    await waitFor(async () => (await state()) === 'working', '다시 일하는 중');
    for (const text of ['나중에', '이쪽부터']) { await write(text); await evaluate(`${host}.querySelector('.composer-queue-add-btn').click(); 0`); }
    await waitFor(async () => (await chips()).length === 2, '둘 기다림');
    for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot('t31-queue-' + theme); }
    assert.equal(await act(1, '하던 일에 지금 끼워 넣기'), true);
    await waitFor(() => evaluate(`[...${host}.querySelectorAll('.talk-steer')].some(n => n.textContent.includes('이쪽부터'))`), '끼워 넣음');
    await waitFor(async () => !(await chips()).length && (await state()) !== 'working', '남은 것도 나감');

    // 목표마다 근거
    await evaluate(`api.pipelineSave(${q({ version: 3, kind: 'dag', id: run, goal: '로그인 고치기', cwd: fixtures[0].cwd, status: 'integrated', order: ['a'], levels: [['a']], nodes: [{ id: 'a', title: '고치기', instruction: 'x', provider: 'claude', status: 'done', attempt: 1, headSha: sha('e') }],
      goals: [{ id: 't', type: 'profilePassed', profile: '단위 시험' }, { id: 'd', type: 'artifactExists', path: 'docs/login.md' }, { id: 'l', type: 'manualReview', prompt: '로그인 화면' }], integration: { status: 'ready', headSha: sha('c'), branch: 'x', files: [] },
      goalEvidence: { at: Date.now(), profileResults: { '단위 시험': { verdict: '통과', headSha: sha('c'), at: Date.now() } }, artifactsHead: sha('c'), artifacts: { 'docs/login.md': { exists: true } }, manualReviews: { l: { approved: true, headSha: sha('b'), at: Date.now() } } } })}).then(() => hermitDag.restore()).then(() => { window.openOrchestration(); return 0; })`);
    const box = `document.querySelector('.run-card[data-run-id="${run}"] .run-goals')`;
    await waitFor(() => evaluate(`!!${box}`), '목표 상자');
    await evaluate(`${box}.open = true; ${box}.scrollIntoView({ block: 'center' }); 0`);
    const lines = await evaluate(`[...${box}.querySelectorAll('li')].map(n => [n.dataset.state, n.querySelector('small').textContent])`);
    assert.match(lines[0].join(), /^passed,단위 시험 통과 · 커밋 ccccccc · /);
    assert.match(lines[1].join(), /^passed,docs\/login\.md 있음 · 커밋 ccccccc/);
    assert.match(lines[2].join(), /^awaiting-review,사람이 확인함 · 커밋 bbbbbbb · .*그 뒤 코드가 바뀜$/, '지난 승인은 충족이 아니다');
    for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot('t31-goals-' + theme); }
    await evaluate(`[...document.querySelectorAll('.run-card[data-run-id="${run}"] button')].find(b => b.textContent.includes('실행 이력')).click(); 0`);
    await waitFor(() => evaluate(`document.querySelectorAll('.exec-map-dialog .goal-list li').length === 3`), '실행 지도의 목표');
    await shot('t31-map');
  } finally {
    await evaluate(`(async () => { document.querySelector('.exec-map-dialog')?.close(); hermitTheme.set(${q(prior.theme)}); await hermitDag.removeRun(${q(run)}); hermitControl.close?.();
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      ${prior.on === null ? `localStorage.removeItem('hermit-talk-v1')` : `localStorage.setItem('hermit-talk-v1', ${q(prior.on)})`}; return 0; })()`).catch(() => {});
  }
};
