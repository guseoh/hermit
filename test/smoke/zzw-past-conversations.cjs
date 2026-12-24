// 6단계 지난 대화: 목록·검색, 긴 대화에서 보이는 줄만 그리기, 도구 펼치기, 대화 안 찾기, 이어서 열기.
// Codex 기록은 이 PC의 실제 폴더일 수 있어 Claude만 본다(스모크는 CLAUDE_CONFIG_DIR을 빈 폴더로 준다).
module.exports = async ({ ui, evaluate, waitFor, assert, sleep, fixtures, fs, path, profile, shot }) => {
  const cwd = fixtures[0].cwd, folder = path.join(profile, 'claude-config', 'projects', 'smoke-past');
  const id = n => '0000000' + n + '-0000-4000-8000-000000000000', at = i => new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString();
  fs.mkdirSync(folder, { recursive: true });
  const write = (n, title, list) => fs.writeFileSync(path.join(folder, id(n) + '.jsonl'), [...list, { type: 'ai-title', aiTitle: title }].map(line => JSON.stringify(line)).join('\n') + '\n');
  const user = (i, text) => ({ type: 'user', uuid: 'u' + i, cwd, timestamp: at(i), message: { role: 'user', content: text } });
  const agent = (i, content) => ({ type: 'assistant', uuid: 'a' + i, timestamp: at(i), message: { role: 'assistant', model: 'claude-smoke', content } });
  const long = [];
  for (let i = 0; i < 1000; i++) {
    long.push(user(i, '질문 ' + i + (i === 400 ? ' 바늘찾기' : '')), agent(i, [{ type: 'text', text: '## 답 ' + i + '\n\n' + '여러 줄로 이어지는 설명입니다. '.repeat(1 + i % 9) + '\n\n- 하나\n- 둘' }]),
      { ...agent(i, [{ type: 'tool_use', id: 't' + i, name: i % 2 ? 'Bash' : 'Read', input: { command: 'echo ' + i } }]), uuid: 'b' + i },
      { type: 'user', uuid: 'r' + i, timestamp: at(i), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't' + i, content: '출력 ' + i, is_error: i === 999 }] } });
  }
  write(1, '긴 대화 스모크', long);
  write(2, '짧은 대화 스모크', [user(1, '<b>안녕</b>'), agent(1, [{ type: 'text', text: '<img src=x onerror="window.__xss=1"> 반갑습니다' }])]);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
  const type = (selector, text) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input')); return true; })()`);
  // 새 화면에서는 지난 대화가 '기록' 화면의 한 종류다. 읽는 자리(오른쪽)는 같은 것을 쓴다.
  const row = n => (ui.next ? `.rc-row[data-key="talk:claude${id(n)}"]` : `.transcripts-row[data-id="${id(n)}"]`);
  const [rowsAll, searchBox, view] = ui.next ? ['.rc-row[data-key^="talk:"]', '.rc-search', 'hermitRecords.view.reader'] : ['.transcripts-row', '.transcripts-search', 'hermitTranscripts.view'];
  const inView = expression => `(() => { const e = ${expression}; if (!e) return false; const r = e.getBoundingClientRect(), f = document.querySelector('.transcripts-reader').getBoundingClientRect(); return r.bottom > f.top && r.top < f.bottom; })()`;
  try {
    await evaluate(`hermitTranscripts.open({ provider: 'claude' }); true`);
    await waitFor(() => evaluate(`!!document.querySelector('${row(1)}') && !!document.querySelector('${row(2)}')`), 'conversation list');
    assert.equal(await evaluate(`document.querySelectorAll('${rowsAll}').length`), 2);

    // 검색
    await type(searchBox, '짧은');
    await waitFor(() => evaluate(`document.querySelectorAll('${rowsAll}').length === 1`), 'search');
    await click(row(2));
    await waitFor(() => evaluate(`document.querySelectorAll('.transcript-item').length === 2`), 'short conversation');
    assert.equal(await evaluate(`document.querySelector('.transcript-item[data-role=user] .transcript-body').textContent`), '<b>안녕</b>', '기록의 HTML은 글로 보인다');
    assert.equal(await evaluate(`window.__xss === undefined && !document.querySelector('.transcript-body img')`), true);
    // 새 화면은 좁으면 대화가 목록 자리를 덮는다. '목록으로'로 돌아간다.
    if (ui.next) await evaluate(`(() => { const back = hermitRecords.view.tab.host.querySelector('.rc-back'); if (back.getClientRects().length) back.click(); return true; })()`);
    await type(searchBox, '');
    await waitFor(() => evaluate(`!!document.querySelector('${row(1)}')`), 'search cleared');

    // 긴 대화: 끝부터 보이고, 보이는 줄만 만든다.
    await click(row(1));
    await waitFor(() => evaluate(inView(`[...document.querySelectorAll('.transcript-item[data-role=tools]')].at(-1)`) ), 'long conversation end');
    const count = await evaluate(`({ items: ${view}.state.items.length, nodes: document.querySelectorAll('.transcript-item').length })`);
    assert.equal(count.items, 3000);
    assert.ok(count.nodes < 80, '보이는 줄만 그린다 ' + JSON.stringify(count));
    if (shot) await shot('past-conversation-end');

    // 도구 펼치기
    await evaluate(`[...document.querySelectorAll('.transcript-tools-toggle')].at(-1).click(); true`);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.transcript-item[data-index="2999"] pre')].map(e => e.textContent)`), ['echo 999', '출력 999']);
    assert.ok(await evaluate(`!!document.querySelector('.transcript-item[data-index="2999"] .transcript-tools-failed')`));

    // 위로 조금씩 올려도 줄이 이어지고 겹치지 않는다. 한 번 올릴 때 화면은 그만큼만 움직인다.
    const jumps = await evaluate(`(async () => {
      const reader = document.querySelector('.transcripts-reader'), out = [];
      for (let i = 0; i < 25; i++) {
        const mark = [...document.querySelectorAll('.transcript-item')].find(e => e.getBoundingClientRect().bottom > reader.getBoundingClientRect().top + 40);
        const before = mark.getBoundingClientRect().top; reader.scrollTop -= 200;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
        if (mark.isConnected) out.push(Math.round(mark.getBoundingClientRect().top - before));
      }
      const rects = [...document.querySelectorAll('.transcript-item')].map(e => [Number(e.dataset.index), e.getBoundingClientRect()]);
      return { out, order: rects.every(([n, r], i) => !i || (n === rects[i - 1][0] + 1 && Math.abs(r.top - rects[i - 1][1].bottom) < 1)) };
    })()`);
    assert.ok(jumps.out.length > 20 && jumps.out.every(delta => Math.abs(delta - 200) <= 2), '스크롤이 튀지 않는다 ' + JSON.stringify(jumps));
    assert.equal(jumps.order, true, '줄이 순서대로 붙어 있다');

    // 대화 안에서 찾기: 멀리 있는 줄로 가서 표시한다.
    await type('.transcripts-find input', '바늘찾기');
    await waitFor(() => evaluate(inView(`document.querySelector('.transcript-item[data-index="1200"]')`)), 'find reveals');
    assert.equal(await evaluate(`document.querySelector('.transcripts-find small').textContent`), '1/1');
    assert.equal(await evaluate(`CSS.highlights.get('transcript-find-current').size`), 1);
    if (shot) await shot('past-conversation-find');
    // 접힌 도구 안의 글도 찾고 펼친다.
    await type('.transcripts-find input', '출력 77');
    await waitFor(() => evaluate(`document.querySelector('.transcripts-find small').textContent === '11/11'`), 'find in tools');
    assert.ok(await evaluate(`CSS.highlights.get('transcript-find-current').size >= 1`));

    // 이어서 열기: 원래 폴더·에이전트·대화 ID로 연다. 이미 열린 대화면 새로 띄우지 않는다.
    const resumed = await evaluate(`(async () => {
      const real = window.openWorkspace; let call = null;
      window.openWorkspace = async (...args) => { call = [args[0], args[1], args[2].id]; };
      try { ${ui.next ? `[...hermitRecords.view.tab.host.querySelectorAll('button')].find(b => b.textContent === '이어서 열기').click(); await new Promise(done => setTimeout(done, 300));` : 'await hermitTranscripts.view.resume();'} } finally { window.openWorkspace = real; }
      return call;
    })()`);
    assert.deepEqual(resumed, [cwd, 'claude', id(1)]);
  } finally {
    await evaluate(`(async () => { const holder = ${ui.next ? 'hermitRecords' : 'hermitTranscripts'}, v = holder.view; if (v) await closeWorkAreaItem(v.tab); return !holder.view; })()`).then(closed => assert.equal(closed, true, '닫으면 정리한다'));
    fs.rmSync(folder, { recursive: true, force: true });
    await sleep(100);
  }
};
