// 대화 읽기(2026-12-31): 도구 앞뒤의 글이 한 줄로 붙지 않고, 도는 시간은 새 소식이 없어도 1초마다 흐른다.
// 글은 어절에서 꺾이고(내 요청도), 목록은 문단과 같은 크기로 읽히고, 긴 경로가 칸을 넘지 않는다.
module.exports = async ({ evaluate, command, sleep, waitFor, shot, assert, fixtures }) => {
  const q = JSON.stringify, cwd = fixtures[0].cwd;
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const after = ['## 원인', '작업 시간은 새 이벤트가 올 때만 다시 계산되어, 도구가 오래 도는 동안 숫자가 멈춰 있다가 한꺼번에 바뀝니다.', '',
    '- **표시 갱신**: `renderer/views/chat-turn-view.mjs`의 `syncTurnTools`가 그릴 때만 경과 시간을 셉니다. 목록 안에서 줄이 바뀌면 이렇게 보입니다.',
    '- **긴 경로**: `C:/work/powershell-workbench/renderer/views/settings/very-long-file-name-for-wrapping-check-in-a-narrow-pane.mjs`', '  - 하위 항목', '',
    '1. 첫째', '2. 둘째', '', '| 파일 | 하는 일 |', '|---|---|', '| `chat-turn-view.mjs` | 대화 차례 하나를 그립니다 |', '', '> 인용한 문장입니다.', '', '### 다음', '마지막 문단입니다.'].join('\n');
  await size(1440, 900);
  try {
    await evaluate(`(() => { const c = window.__read = openAgentChatTab({ provider: 'claude', cwd: ${q(cwd)} });
      const t = { id: 't-read', userText: '작업 시간이 실시간으로 변하지 않고 한 번에 바뀌는 문제를 고쳐줘. 관련 파일은 renderer/views/chat-turn-view.mjs 같아.\\n그리고 줄바꿈도 이상해.', attachments: [], checkpoint: null, assistantText: '', tools: [], status: 'streaming', startedAt: Date.now() - 42000, durationMs: 0 };
      c.turns.push(t); return 0; })()`);
    // 실제 사건 순서로 넣는다. 이어서 볼 때와 같은 길(resume)로 지금 턴을 잡는다.
    const send = event => evaluate(`(__read.onEvent(${q(event)}), 0)`);
    await send({ type: 'resume' });
    for (const text of ['먼저 관련 파일을 ', '확인하겠습니다.']) await send({ type: 'delta', text });
    await send({ type: 'tool-start', id: 'a', name: 'Read', input: q({ file_path: 'renderer/views/chat-turn-view.mjs' }) });
    await send({ type: 'tool-result', id: 'a', output: 'x\ny' });
    await send({ type: 'tool-start', id: 'b', name: 'Edit', input: q({ file_path: 'renderer/a.mjs', old_string: 'a', new_string: 'b\nc' }) });
    await send({ type: 'tool-result', id: 'b', output: 'ok' });
    for (let at = 0; at < after.length; at += 37) await send({ type: 'delta', text: after.slice(at, at + 37) });
    await send({ type: 'tool-start', id: 'c', name: 'Bash', input: q({ command: 'npm test -- --test-name-pattern="chat"' }) });
    const host = '__read.tab.host';
    await waitFor(() => evaluate(`${host}.querySelectorAll('.chat-md-heading').length === 2`), '도구 뒤의 제목이 제목으로 그려진다');
    assert.equal(await evaluate(`${host}.querySelector('.chat-md-para').textContent`), '먼저 관련 파일을 확인하겠습니다.');

    // 1) 새 사건이 없어도 요약·도는 도구·바닥의 시간이 흐른다. 노드는 그대로라 펼침·선택이 끊기지 않는다.
    const read = () => evaluate(`(() => { const h = ${host}, t = s => h.querySelector(s)?.textContent;
      window.__node ??= h.querySelector('.chat-work-summary-text');
      return { work: t('.chat-work-summary-text'), step: [...h.querySelectorAll('.chat-step-dur')].at(-1)?.textContent, foot: t('.chat-foot-time'), same: __node === h.querySelector('.chat-work-summary-text') }; })()`);
    const seconds = text => { const m = /(?:(\d+)분 )?(\d+)초$/.exec(text); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN; };
    const first = await read();
    // 새 사건은 보내지 않는다. 시계 눈금은 최대 1초 어긋나므로 넉넉히 보고, 실제 흐른 시간보다 앞서지 않는지도 본다.
    const at = Date.now();
    let later = first;
    while (Date.now() - at < 6000 && ['work', 'step', 'foot'].some(key => !(seconds(later[key]) - seconds(first[key]) >= 2))) { await sleep(250); later = await read(); }
    const passed = Math.ceil((Date.now() - at) / 1000) + 1;
    for (const key of ['work', 'step', 'foot']) {
      const moved = seconds(later[key]) - seconds(first[key]);
      assert.ok(moved >= 2 && moved <= passed, `${key}: ${first[key]} → ${later[key]} (${passed}초 안)`);
    }
    assert.match(later.work, /^작업 중 · 3단계 · /);
    assert.equal(later.same, true);

    // 2) 줄바꿈과 글자: 어절에서 꺾고, 목록·인용이 문단과 같은 크기, 좁은 칸에서도 옆으로 넘치지 않는다.
    const style = selector => evaluate(`(() => { const c = getComputedStyle(${host}.querySelector(${q(selector)})); return [c.fontSize, c.lineHeight, c.wordBreak]; })()`);
    const para = await style('.chat-md-para');
    assert.equal(para[2], 'keep-all');
    assert.deepEqual(await style('.chat-md-list li'), para);
    assert.deepEqual(await style('.chat-md-quote'), para);
    assert.equal((await style('.chat-user-text'))[2], 'keep-all');
    for (const [name, width] of [['wide', 1440], ['narrow', 860]]) {
      await size(width, 900);
      await sleep(400);
      assert.deepEqual(await evaluate(`[...${host}.querySelectorAll('.chat-md-host, .chat-user-text')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className)`), [], name + ': 글이 칸을 넘지 않는다');
      for (const [part, top] of [['top', 0], ['end', 99999]]) { await evaluate(`${host}.querySelector('.chat-timeline').scrollTop = ${top}; 0`); await shot(`t27-chat-${name}-${part}`); }
    }
    await size(1440, 900);

    // 3) 끝나면 시계가 멈추고 걸린 시간이 남는다.
    await send({ type: 'tool-result', id: 'c', output: 'ok' });
    await send({ type: 'done', durationMs: 61000 });
    await waitFor(() => evaluate(`!${host}.querySelector('.live-time')`), '끝나면 흐르는 시간이 없다');
    const done = await read();
    assert.match(done.work, /^작업 3단계 · 1분 1초/);
    assert.equal(done.foot, '1분 1초');
    await evaluate(`${host}.querySelector('.chat-timeline').scrollTop = 99999; 0`);
    await shot('t27-chat-done');

    // 4) 결과를 못 받은 도구도 요청이 끝나면 멈춘다. 도구가 그대로라고 건너뛰면 끝난 요청에서 시간이 계속 흐른다.
    await evaluate(`(__read.turns.push({ id: 't-read-2', userText: '하나 더', startedAt: Date.now() - 5000, status: 'streaming', assistantText: '', tools: [], attachments: [] }), 0)`);
    await send({ type: 'resume' });
    await send({ type: 'tool-start', id: 'd', name: 'Bash', input: q({ command: 'npm test' }) });
    const dur = `${host}.querySelector('[data-turn-id="t-read-2"] .chat-step-dur.live-time')`;
    await waitFor(() => evaluate(`!!${dur}`), '도는 도구의 시간이 흐른다');
    await send({ type: 'done', durationMs: 6000 });
    await waitFor(() => evaluate(`__read.turns.at(-1).status !== 'streaming'`), '요청이 끝난다');
    await sleep(300);
    assert.equal(await evaluate(`__read.turns.at(-1).tools[0].done === true`), false, '결과는 오지 않았다');
    assert.equal(await evaluate(`!!${dur}`), false, '결과를 못 받은 도구의 시간도 멈춘다');
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
    await evaluate(`(async () => { const c = window.__read; if (c) { c.turns.length = 0; await closeDocumentTab(c.tab); } delete window.__read; delete window.__node; return 0; })()`);
  }
};
