// 이어 읽기, 검사에 실패한 PR, 흐름 그래프(8단계).
module.exports = async ({ evaluate, command, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, id = '11111111-2222-4333-8444-555555555588', chat = `hermitAgentChat.activeChats.get(${q(id)})`, line = `${chat}.tab.host.querySelector('.chat-timeline')`, jump = `${chat}.tab.host.querySelector('.chat-scroll-jump')`;
  const cwd = q(fixtures[0].cwd), runId = 'pipe-' + Date.now() + '-t25';
  const frame = () => evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))');
  const turns = Array.from({ length: 80 }, (_, n) => ({ id: 't-' + (n + 1), userText: `${n + 1}번째 요청`, at: Date.now() - (80 - n) * 60000, status: 'done', tools: [], assistantText: `${n + 1}번째 답\n\n` + '로그인 화면의 문구를 함께 봅니다. '.repeat(5 + (n * 7) % 40) }));
  const top = () => evaluate(`(() => { const l = ${line}, r = l.getBoundingClientRect(); return [...l.querySelectorAll('.chat-turn')].find(n => n.getBoundingClientRect().bottom > r.top + 1)?.dataset.turnId; })()`);
  // 읽던 줄: 화면 맨 위에 걸친 글 조각. 차례의 머리는 화면 위로 지나간 글의 줄 수가 바뀌면 함께 움직이므로 재지 않는다.
  const mark = turn => evaluate(`(() => { const top = ${line}.getBoundingClientRect().top; window.__t25line = [...${line}.querySelector('[data-turn-id="${turn}"]').querySelectorAll('*')].find(n => (!n.children.length || n.matches('p')) && n.getBoundingClientRect().bottom > top + 1); return !!__t25line; })()`);
  const offset = () => evaluate(`Math.round(__t25line.getBoundingClientRect().top - ${line}.getBoundingClientRect().top)`);
  const open = () => evaluate(`openAgentChatTab({ provider: 'claude', conversationId: ${q(id)}, cwd: ${cwd}, name: '이어 읽기' }); 0`);
  const stays = async (turn, message) => { await sleep(400); assert.equal(await top(), turn, message); };
  try {
    // ── 가운데를 읽다가 탭을 바꾸거나, 폭을 바꾸거나, 닫았다 열어도 같은 차례
    await evaluate(`api.conversationSave(${q({ id, title: '이어 읽기', provider: 'claude', cwd: fixtures[0].cwd, turns })}).then(() => 0)`);
    await open();
    await waitFor(() => evaluate(`${line}?.querySelectorAll('.chat-turn').length === 80`), 'restored');
    await frame();
    assert.equal(await evaluate(`(() => { const l = ${line}; return l.scrollHeight - l.scrollTop - l.clientHeight < 41; })()`), true, '저장한 자리가 없으면 맨 끝');
    assert.equal(await evaluate(`${jump}.hidden`), true);
    for (let i = 0; i < 12; i++) { await evaluate(`${line}.scrollTop -= 900; 0`); await frame(); }
    await sleep(400);
    const at = await top();
    assert.notEqual(at, 't-80');
    assert.equal(await evaluate(`${jump}.hidden`), true, '새 글도 하는 일도 없으면 단추가 없다');
    await evaluate(`newShellTab(${cwd}, ${chat}.tab.workArea).then(p => { window.__t25 = p; return 0; })`);
    await waitFor(() => evaluate(`!${line}.clientHeight`), 'chat hidden');
    // 떠난 사이 답이 하나 더 온다
    await evaluate(`(() => { const c = ${chat}; c.turns.push({ id: 't-81', userText: '떠난 사이', attachments: [], tools: [], startedAt: Date.now() - 65000, status: 'done', durationMs: 252000, assistantText: '새 답입니다.' }); c.renderTurnDom(c.turns.at(-1), { fromStream: true }); return 0; })()`);
    await evaluate(`activateWorkAreaTab(${chat}.tab); 0`);
    await stays(at, '탭을 바꿔도 같은 차례');
    assert.deepEqual(await evaluate(`[...${line}.querySelectorAll('[data-new-from]')].map(n => n.dataset.turnId)`), ['t-81'], '떠난 사이 온 첫 글에만 선');
    assert.deepEqual(await evaluate(`[${jump}.hidden, ${jump}.textContent]`), [false, '아래로 ↓ 완료 · 4분 12초']);
    assert.equal(await mark(at), true, '읽던 줄이 있다');
    const [wide, before] = [await evaluate(`${line}.clientWidth`), await offset()];
    await command('Emulation.setDeviceMetricsOverride', { width: 1180, height: 800, deviceScaleFactor: 1, mobile: false });
    await stays(at, '폭을 바꿔도 같은 차례');
    assert.notEqual(await evaluate(`${line}.clientWidth`), wide, '대화의 폭이 실제로 바뀐다');
    assert.ok(Math.abs(await offset() - before) <= 2, `탭에 돌아온 뒤 폭이 바뀌어도 보던 줄이 밀리지 않는다: ${await offset() - before}px`);
    await shot('t25-reading');
    await evaluate(`${chat}.turns.pop(); closeTab(${chat}.tab, { confirm: false })`);
    await waitFor(() => evaluate(`!${chat}`), 'chat closed');
    const saved = await evaluate(`localStorage.getItem('hermit-chat-places-v1')`);
    assert.ok(saved.includes(at) && !/요청|답|로그인/.test(saved), '글은 저장하지 않는다: ' + saved);
    await open();
    await waitFor(() => evaluate(`${line}?.querySelectorAll('.chat-turn').length >= 80`), 'reopened');
    await stays(at, '닫았다 열어도 같은 차례');
    // ── 맨 끝으로 가면 자리를 지운다
    await evaluate(`${line}.scrollTop = ${line}.scrollHeight; 0`); await sleep(400);
    assert.equal(await evaluate(`localStorage.getItem('hermit-chat-places-v1').includes(${q(id)})`), false);
    await shot('t25-reading-end');
    await command('Emulation.clearDeviceMetricsOverride');

    // ── 검사에 실패한 PR
    const pr = (head, more = {}) => evaluate(`(() => { const t = window.__t25task ??= tasks.find(t => openTasks.has(t.id)); runtime(t).pullRequest = ${q({ number: 12, repository: 'a/b', head, state: 'OPEN', ciState: 'fail', failed: ['lint', 'test'], title: '로그인 고치기', ...more })}; tasksSidebar(); return 0; })()`);
    const row = `document.querySelector('#side-next .sn-need-row[data-key^="pr:a/b#12"]')`;
    await evaluate(`window.openPanelOverlay?.('workspaces-panel'); 0`);
    await pr('c1'); await pr('c1');
    await evaluate(`document.querySelector('.sn-need-more[aria-expanded=false]')?.click(); 0`);
    await waitFor(() => evaluate(`!!${row}`), 'pr row');
    assert.match(await evaluate(`${row}.innerText`), /PR #12[\s\S]*검사 2개 실패[\s\S]*로그인 고치기/);
    assert.deepEqual(await evaluate(`[...${row}.querySelectorAll('button')].map(b => b.textContent)`), ['고칠 내용 붙여넣기', '실패 보기', '닫기']);
    assert.equal(await evaluate(`document.querySelectorAll('#side-next .sn-need-row[data-key^="pr:"]').length`), 1);
    assert.equal(await evaluate(`${row} === [...document.querySelectorAll('#side-next .sn-need-row')].at(-1)`), true, '맨 뒤');
    await shot('t25-pr');
    await evaluate(`[...${row}.querySelectorAll('button')].at(-1).click(); 0`);
    await waitFor(() => evaluate(`!${row}`), '치움');
    await pr('c1'); await sleep(200);
    assert.equal(await evaluate(`!!${row}`), false, '같은 커밋은 돌아오지 않는다');
    await pr('c2', { ciState: 'pending' }); await sleep(200);
    assert.equal(await evaluate(`!!${row}`), false, '검사 중은 넣지 않는다');
    await pr('c2');
    await evaluate(`document.querySelector('.sn-need-more[aria-expanded=false]')?.click(); 0`);
    await waitFor(() => evaluate(`!!${row}`), '새 커밋에서 다시 실패');
    await pr('c2', { state: 'MERGED' });
    await waitFor(() => evaluate(`!${row}`), '병합하면 사라짐');

    // ── 흐름 그래프
    const node = (nid, dependsOn, more) => ({ id: nid, title: '단계 ' + nid, instruction: 'x', provider: 'claude', scope: { write: [nid + '/**'] }, dependsOn, ...more });
    await evaluate(`api.pipelineSave(${q({ version: 3, kind: 'dag', id: runId, goal: '흐름 시험', cwd: fixtures[0].cwd, status: 'blocked', order: ['a', 'b', 'c', 'd'], levels: [['a'], ['b', 'c'], ['d']],
      nodes: [node('a', [], { status: 'done', attempt: 1 }), node('b', ['a'], { status: 'failed', attempt: 2, error: '빌드 실패' }), node('c', ['a'], { status: 'blocked', blockedReason: 'gate', gate: true }), node('d', ['b', 'c'], { status: 'pending' })] })}).then(() => hermitDag.restore()).then(() => 0)`);
    await evaluate(`window.closePanelOverlay?.(); hermitControl.open({ view: 'runs' }); 0`);
    const card = `document.querySelector('.run-card[data-run-id="${runId}"]')`;
    await waitFor(() => evaluate(`!!${card}?.querySelector('.run-graph')`), 'graph');
    await sleep(200);
    const pressed = () => evaluate(`${card}.querySelector('.run-graph-node[aria-pressed=true]').dataset.nodeId`);
    assert.equal(await pressed(), 'c', '막힌 단계를 먼저 고른다');
    assert.equal(await evaluate(`${card}.querySelectorAll('.run-graph-node').length`), 4);
    assert.equal(await evaluate(`${card}.querySelector('.run-card-steps')`), null, '같은 단계를 두 번 늘어놓지 않는다');
    await shot('t25-graph');
    await evaluate(`${card}.querySelector('.run-graph-node[data-node-id=c]').focus(); 0`);
    const key = async name => { for (const type of ['keyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowUp: 38, ArrowDown: 40 }[name] }); };
    await key('ArrowLeft');
    assert.equal(await pressed(), 'b');
    assert.match(await evaluate(`${card}.querySelector('.run-graph-facts').innerText`), /시도 2회[\s\S]*빌드 실패/);
    await key('ArrowDown');
    assert.equal(await pressed(), 'd');
    // 다시 그려도 고른 것과 포커스가 남는다
    await evaluate(`document.dispatchEvent(new CustomEvent('hermit-dag-change')); 0`); await sleep(300);
    assert.equal(await pressed(), 'd');
    assert.equal(await evaluate(`document.activeElement.dataset.nodeId`), 'd');
    // 좁으면 같은 단추가 목록이 된다
    await evaluate(`${card}.style.width = '200px'; 0`);
    await waitFor(() => evaluate(`${card}.querySelector('.run-graph-map').hasAttribute('data-list')`), '목록');
    assert.equal(await evaluate(`getComputedStyle(${card}.querySelector('.run-graph-map svg')).display`), 'none');
    assert.equal(await evaluate(`[...${card}.querySelectorAll('.run-graph-node')].every((n, i, all) => !i || n.getBoundingClientRect().top >= all[i - 1].getBoundingClientRect().bottom)`), true);
    await shot('t25-graph-list');
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
    await evaluate(`(async () => {
      const c = ${chat}, t = window.__t25task;
      if (t) { runtime(t).pullRequest = null; delete t.prHidden; }
      hermitControl.close(); window.closePanelOverlay?.();
      if (c) await closeTab(c.tab, { confirm: false });
      if (window.__t25 && panes.has(window.__t25.id)) await closeTab(window.__t25.tab, { confirm: false });
      await api.conversationDelete?.(${q(id)});
      await hermitDag.removeRun(${q(runId)});
      delete window.__t25; delete window.__t25line; delete window.__t25task; tasksSidebar();
      return 0;
    })()`).catch(() => {});
  }
};
