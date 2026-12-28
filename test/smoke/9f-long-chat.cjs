// 긴 대화(명세 7절 G-1): 화면 밖의 줄은 그리기를 건너뛴다. 그래도 열면 맨 끝이 보이고, 위로 훑는 동안 보던 줄이 튀지 않고, 위를 보는 동안 온 답이 끌어내리지 않는다.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, id = '11111111-2222-4333-8444-555555555577', chat = `hermitAgentChat.activeChats.get(${q(id)})`, line = `${chat}.tab.host.querySelector('.chat-timeline')`;
  const frame = () => evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))');
  // 줄마다 길이가 다르다. 어림한 높이와 다를 때 자리가 어긋나는지 본다.
  const turns = Array.from({ length: 200 }, (_, n) => ({ id: 't-' + (n + 1), userText: `${n + 1}번째 요청`, at: Date.now() - (200 - n) * 60000, status: 'done', tools: [],
    assistantText: `${n + 1}번째 답\n\n` + '로그인 화면의 문구를 함께 봅니다. '.repeat(1 + (n * 7) % 40) + (n % 3 ? '' : '\n\n```ts\n' + 'const a = 1;\n'.repeat(1 + n % 20) + '```') }));
  const gap = () => evaluate(`(() => { const l = ${line}; return Math.round(l.scrollHeight - l.scrollTop - l.clientHeight) + 0; })()`); // + 0: -0은 값으로 돌아오지 않는다
  // 닫힌 도구의 상세는 처음 펼칠 때 만든다. 실패는 바로 보여 준다.
  for (const n of [1, 2]) turns[n].tools = [{ id: 'read-' + n, name: 'Read', input: 'first.txt', output: '결과', done: true, isError: n === 2 }];
  // 지금 화면 가운데에 걸친 줄과 그 줄의 화면 위치
  const middle = () => evaluate(`(() => { const l = ${line}, r = l.getBoundingClientRect(), n = [...l.querySelectorAll('.chat-turn')].find(n => n.getBoundingClientRect().bottom > r.top + r.height / 2); return { id: n.dataset.turnId, top: Math.round(n.getBoundingClientRect().top - r.top) }; })()`);
  try {
    await evaluate(`api.conversationSave(${q({ id, title: '긴 대화', provider: 'claude', cwd: fixtures[0].cwd, turns })}).then(() => { openAgentChatTab({ provider: 'claude', conversationId: ${q(id)}, cwd: ${q(fixtures[0].cwd)} }); return 0; })`);
    await waitFor(() => evaluate(`${line}.querySelectorAll('.chat-turn').length === 200`), 'restored');
    await frame();
    assert.ok(await gap() <= 40, '맨 끝에서 연다: ' + await gap());
    const drawn = await evaluate(`[...${line}.querySelectorAll('.chat-turn')].filter(n => n.querySelector('.chat-md-host').checkVisibility({ contentVisibilityAuto: true })).length`);
    assert.ok(drawn < 40, '보이는 곳 둘레만 그린다: ' + drawn);
    const built = () => evaluate(`${line}.querySelectorAll('.chat-turn .chat-turn-foot').length`);
    assert.ok(await built() < 40, '보이지 않는 답의 도구와 바닥글은 미리 만들지 않는다');
    assert.equal(await evaluate(`${chat}.turns.length`), 200, '이전 대화 원본은 모두 남아 있다');
    assert.equal(await evaluate(`[...${line}.querySelectorAll('.chat-turn')].filter(n => n.offsetHeight < 60).length`), 0, '그리지 않은 줄도 자리를 차지한다');
    assert.equal(await evaluate(`[...${line}.querySelectorAll('.chat-foot-link')].filter(n => n.textContent === '인계').length`), 1, '다음 할 일은 마지막 답에만 있다');
    await shot('long-chat-end');

    // ── 위로 훑어도 보던 줄이 튀지 않는다
    for (let i = 0; i < 40; i++) {
      const before = await middle();
      await evaluate(`${line}.scrollTop -= 300; 0`); await frame();
      const top = await evaluate(`Math.round(${line}.querySelector('[data-turn-id="${before.id}"]').getBoundingClientRect().top - ${line}.getBoundingClientRect().top)`);
      assert.ok(Math.abs(top - before.top - 300) <= 2, `${i}번째에 ${top - before.top - 300}px 튀었다(${before.id})`);
    }
    // ── 위를 보는 동안 온 답은 끌어내리지 않는다
    const seen = await middle();
    await evaluate(`(() => { const c = ${chat}, t = c.turns.at(-1); t.assistantText += '\\n\\n' + '더 온 글 '.repeat(200); c.renderTurnDom(t, { fromStream: true }); return 0; })()`);
    await frame();
    assert.deepEqual(await middle(), seen);
    await shot('long-chat-middle');
    // ── '아래로'를 누르면 맨 끝이다
    await evaluate(`${chat}.tab.host.querySelector('.chat-scroll-jump').click(); 0`);
    await frame(); await sleep(100);
    assert.ok(await gap() <= 40, '맨 끝으로 간다: ' + await gap());
    // ── 맨 위도 닿는다
    await evaluate(`${line}.scrollTop = 0; 0`); await frame();
    await waitFor(() => evaluate(`${line}.querySelector('[data-turn-id="t-1"] .chat-turn-foot') != null`), '맨 처음 답 복원');
    assert.equal(await evaluate(`${line}.querySelector('[data-turn-id="t-1"] .chat-md-host').textContent.includes('1번째 답')`), true);
    assert.equal(await evaluate(`${line}.querySelectorAll('[data-turn-id="t-1"]').length`), 1);
    assert.equal(await evaluate(`[...${line}.querySelectorAll('.chat-turn')].every((n,i)=>n.dataset.turnId==='t-'+(i+1))`), true);
    assert.equal((await evaluate(`${line}.querySelector('.chat-turn .chat-user-text').getBoundingClientRect().top - ${line}.getBoundingClientRect().top`)) > 0, true);
    const steps = i => `${line}.querySelector('[data-turn-id="t-${i}"] .chat-work-block')`;
    await waitFor(() => evaluate(`!!${steps(3)}?.open`), '도구 오류 자동 펼침');
    assert.equal(await evaluate(`${steps(3)}.querySelectorAll('.chat-work-step').length`), 1);
    assert.deepEqual(await evaluate(`[${steps(2)}.open, ${steps(2)}.querySelectorAll('.chat-work-step').length]`), [false, 0]);
    await evaluate(`${steps(2)}.querySelector('summary').click(); 0`);
    await waitFor(() => evaluate(`${steps(2)}.querySelectorAll('.chat-work-step').length === 1`), '도구 상세 복원');
    await shot('long-chat-tools');
  } finally {
    await evaluate(`(async () => { const c = ${chat}; if (c) await closeTab(c.tab, { confirm: false }); await api.conversationDelete?.(${q(id)}); return 0; })()`);
  }
};
