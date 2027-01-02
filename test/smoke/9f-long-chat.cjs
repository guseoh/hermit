// 긴 대화(명세 7절 G-1): 화면 밖의 줄은 그리기를 건너뛴다. 그래도 열면 맨 끝이 보이고, 위로 훑는 동안 보던 줄이 튀지 않고, 위를 보는 동안 온 답이 끌어내리지 않는다.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, id = '11111111-2222-4333-8444-555555555577', chat = `hermitAgentChat.activeChats.get(${q(id)})`, line = `${chat}.tab.host.querySelector('.chat-timeline')`;
  const frame = () => evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))');
  // 줄마다 길이가 다르다. 어림한 높이와 다를 때 자리가 어긋나는지 본다.
  const turns = Array.from({ length: 200 }, (_, n) => ({ id: 't-' + (n + 1), userText: `${n + 1}번째 요청`, at: Date.now() - (200 - n) * 3600000, status: 'done', tools: [],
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
    const history = await evaluate(`(() => {
      const l = ${line}, groups = [...l.querySelectorAll('.chat-history-group')];
      const gap = parseFloat(getComputedStyle(l).rowGap);
      return [l.querySelectorAll(':scope > .chat-turn[data-pending]').length,
        groups.every(g => g.children.length && [...g.children].every(n => n.matches('.chat-turn')) &&
          // 가까운 묶음은 상자가 없다. 첫 글의 위에서 끝 글의 아래까지 잰다.
          (g.dataset.near ? g.lastChild.getBoundingClientRect().bottom - g.firstChild.getBoundingClientRect().top : g.offsetHeight) === g.children.length * 420 + (g.children.length - 1) * gap),
        l.querySelectorAll(':scope > .chat-turn:not([data-pending])').length];
    })()`);
    assert.ok(history[0] < 64, '멀리 있는 지난 글은 묶어서 화면 진입을 판정한다: ' + history[0]);
    assert.deepEqual(history.slice(1), [true, 12], '지난 글 높이와 간격, 끝 12개의 개별 배치를 유지한다');
    const days = await evaluate(`(() => {
      const day = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', year: 'numeric' });
      const lines = [], wrong = [];
      for (const n of ${line}.querySelectorAll('.chat-day, .chat-turn')) {
        if (n.matches('.chat-day')) { lines.push(n.textContent); continue; }
        const t = ${chat}.turns.find(t => t.id === n.dataset.turnId);
        if (day.format(new Date(t.startedAt || t.at)) !== lines.at(-1)) wrong.push(t.id);
      }
      return [lines.length >= 8, new Set(lines).size === lines.length, wrong];
    })()`);
    assert.deepEqual(days, [true, true, []], '묶어도 날짜 선은 하루에 하나, 그날 첫 글 앞에 있다');
    await shot('long-chat-end');

    // ── 위로 훑어도 보던 줄이 튀지 않는다
    for (let i = 0; i < 40; i++) {
      const before = await middle();
      await evaluate(`${line}.scrollTop -= 300; 0`); await frame();
      const top = await evaluate(`Math.round(${line}.querySelector('[data-turn-id="${before.id}"]').getBoundingClientRect().top - ${line}.getBoundingClientRect().top)`);
      assert.ok(Math.abs(top - before.top - 300) <= 2, `${i}번째에 ${top - before.top - 300}px 튀었다(${before.id})`);
    }
    // 한 프레임에 300px씩 빠르게 훑어도 같다. 묶음을 늦게 풀면 화면에 들어온 글이 그제야 커지며 튄다.
    const fast = await evaluate(`(async () => {
      const l = ${line}, r = l.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, jumps = [];
      const turn = () => (document.elementFromPoint(x, y) ?? l).closest('.chat-turn') ?? document.elementFromPoint(x, y + 40)?.closest('.chat-turn');
      let seen = 0;
      for (let i = 0; i < 60; i++) {
        const node = turn(), top = node?.getBoundingClientRect().top, from = l.scrollTop;
        l.scrollTop -= 300;
        const moved = from - l.scrollTop;
        await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
        if (!node) continue;
        seen++;
        const off = Math.round(node.getBoundingClientRect().top - top - moved);
        if (Math.abs(off) > 2) jumps.push([i, node.dataset.turnId, off]);
      }
      return [seen > 50, jumps];
    })()`);
    assert.deepEqual(fast, [true, []], '빠르게 훑어도 보던 줄이 튀지 않는다');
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
    const tool = await evaluate(`(() => {
      const c = ${chat}, t = c.turns[1], list = t.toolsList;
      const watch = new MutationObserver(() => {});
      watch.observe(list, { subtree: true, childList: true, attributes: true });
      t.assistantText += ' 새 글';
      c.renderTurnDom(t, { fromStream: true });
      const writes = watch.takeRecords().length;
      watch.disconnect();
      t.tools[0].output = '바뀐 결과';
      c.renderTurnDom(t);
      return [writes, t.toolsDetails.open, list.querySelector('.chat-tool-out').textContent];
    })()`);
    assert.deepEqual(tool, [0, true, '바뀐 결과'], '본문만 변하면 도구는 그대로 두고 실제 결과 변경은 반영한다');
    const paragraph = await evaluate(`(() => {
      const c = ${chat}, t = c.turns[1];
      const draw = text => { t.assistantText = text; c.renderTurnDom(t, { fromStream: true }); };
      draw('한 줄');
      const first = t.mdHost.firstChild;
      draw('한 줄 더');
      const plain = [first === t.mdHost.firstChild, t.mdHost.textContent];
      draw('한 줄 **더**');
      return [...plain, t.mdHost.querySelector('strong')?.textContent];
    })()`);
    assert.deepEqual(paragraph, [true, '한 줄 더', '더'], '일반 문단은 유지하고 뒤늦게 완성된 서식은 그린다');
    const widths = await evaluate(`(() => {
      const c = ${chat}, t = c.turns[1];
      return ['글', '글\\n\\n~~~js\\n1\\n~~~', '글'].map(text => {
        t.assistantText = text;
        c.renderTurnDom(t, { fromStream: true });
        return ['.chat-user-band', '.chat-md-para'].map(sel => getComputedStyle(t.el.querySelector(sel)).maxWidth);
      });
    })()`);
    assert.deepEqual(widths, [['90%', 'none'], ['840px', '840px'], ['90%', 'none']], '코드가 생기고 사라져도 이 답의 너비만 바뀐다');
  } finally {
    await evaluate(`(async () => { const c = ${chat}; if (c) await closeTab(c.tab, { confirm: false }); await api.conversationDelete?.(${q(id)}); return 0; })()`);
  }
};
