// 안심시키지 않기: 위험한 까닭을 모두 적고, 답이 끝난 뒤 남은 일을 말하고, 끝난 PR 의견과 읽지 못한 것을 나눈다.
module.exports = async ({ ui, evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), chats: [...hermitAgentChat.activeChats.keys()], theme: hermitTheme.get().resolved })`);
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`;
  const open = () => evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(fixtures[0].cwd)} }).chatId`);
  const say = (id, text) => evaluate(`(() => { const t = ${chat(id)}.tab.host.querySelector('.composer-textarea'); t.value = ${q(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return 0; })()`);
  const command = 'rm -rf build && git push --force origin main && npm publish';
  const reasons = ['파일을 지웁니다', '원격 이력을 덮거나 지웁니다', '밖에 공개하거나 병합합니다'];
  // 글은 원문 그대로이고, 위험한 자리에는 색 말고 밑줄도 있다.
  const shown = (box, code) => evaluate(`(() => { const box = ${box}, pre = box?.querySelector(${q(code)}); return pre && { command: pre.textContent, marks: [...pre.querySelectorAll('mark')].map(m => [m.textContent, getComputedStyle(m).textDecorationLine, getComputedStyle(m).fontSize === getComputedStyle(pre).fontSize]),
    lines: [...box.querySelectorAll('.danger-lines > span')].map(n => n.textContent), tops: new Set([...box.querySelectorAll('.danger-lines > span')].map(n => Math.round(n.getBoundingClientRect().top))).size, wide: box.scrollWidth > box.clientWidth + 1 }; })()`);
  const expected = { command, marks: [['rm -rf', 'underline', true], ['git push --force', 'underline', true], ['npm publish', 'underline', true]], lines: [...reasons, '허락하면 명령 전체가 실행됩니다'], tops: 4, wide: false };
  const both = async name => { for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(200); await shot(name + '-' + theme); } };
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); window.hermitControl?.close?.(); 0`);
    // 1) 대화의 승인 카드와 전체 내용 창
    const a = await open();
    await say(a, '위험셋');
    await waitFor(() => evaluate(`${chat(a)}.status().state === 'waiting'`), 'a 대기');
    await sleep(200);
    assert.deepEqual(await shown(`${chat(a)}.tab.host.querySelector('.talk-ask')`, '.talk-ask-cmd'), expected);
    await both('t30-card');
    await evaluate(`[...${chat(a)}.tab.host.querySelectorAll('.talk-ask .talk-act')].find(b => b.offsetWidth && b.textContent.includes('전체 내용')).click(); 0`);
    await waitFor(() => evaluate(`!!${chat(a)}.tab.host.querySelector('.talk-review[open]')`), '전체 내용 창');
    assert.equal(await evaluate(`${chat(a)}.status().state`), 'waiting', '한 번 눌러 허락되지 않는다');
    assert.deepEqual(await shown(`document.querySelector('.talk-review[open]')`, '.talk-review-body pre'), expected);
    await shot('t30-review');
    await evaluate(`document.querySelector('.talk-review[open]').close(); 0`);
    // 터미널의 승인 상세 창도 같은 말을 한다.
    const pane = await evaluate(`newShellTab(${q(fixtures[0].cwd)}, workAreaFor()).then(p => { window.__t30 = p; Object.assign(p, { agentState: 'started', agentName: 'claude', hookState: 'waiting', runId: 't30-run' });
      liveRuns.set('t30-run', { id: 't30-run', agent: 'claude', status: 'waiting', waitKind: 'permission', waitSeq: 1, tools: [{ id: 't', name: 'Bash', command: ${q(command)}, done: false, request: { text: ${q(command)} } }], startedAt: Date.now(), cwd: ${q(fixtures[0].cwd)} });
      activateWorkAreaTab(p.tab); tasksSidebar(); hermitPaneHead.schedule?.(); return p.id; })`);
    const head = `__t30.tab.workArea.panel.querySelector('.pane-head')`;
    await waitFor(() => evaluate(`[...${head}.querySelectorAll('.ph-acts button')].at(-1)?.textContent === '내용 확인'`), '머리의 내용 확인');
    await evaluate(`[...${head}.querySelectorAll('.ph-acts button')].at(-1).click(); 0`);
    await waitFor(() => evaluate(`document.getElementById('approval-detail')?.open`), '상세 창');
    assert.deepEqual(await shown(`document.getElementById('approval-detail')`, '.ad-command'), expected);
    await both('t30-detail');
    await evaluate(`document.getElementById('approval-detail').close(); 0`);

    // 2) 답이 끝났어도 뒤에서 도는 일: 목록·머리·탭 설명이 같은 말을 한다. 상태와 작업 중 수는 그대로다.
    await waitFor(() => evaluate('!!__t30.shellReady'), '셸 준비');
    await evaluate(`liveRuns.delete('t30-run'); Object.assign(__t30, { hookState: 'done', runId: null }); 0`);
    await evaluate(`api.input(__t30.id, "Write-Host '  accept edits on / 2 background tasks'\\r").then(() => 0)`);
    await waitFor(() => evaluate(`(hermitAgentDetector.scanPane(__t30), tasksSidebar(), hermitPaneHead.schedule?.(), __t30.screenBackground === 2)`), '화면에서 읽는다');
    const b = await open();
    await say(b, '뒤에서');
    await waitFor(() => evaluate(`${chat(b)}.status().backgroundTasks === 1`), 'b의 남은 일');
    await sleep(200);
    const item = id => `terminalItems().find(item => item.id === ${q(id)})`;
    const where = async id => { await ui.showAll(); return evaluate(`(() => { tasksSidebar(); refreshTabGlyphs(); const it = ${item(id)}, row = document.querySelector('#side-next [data-key="row:' + it.id + '"]'); return { state: it.state, row: row?.querySelector('.sn-now')?.textContent ?? '', tab: [...panelTree.querySelectorAll('.work-tab')].find(t => t.workspaceTab === (it.pane?.tab ?? ${chat(b)}.tab))?.querySelector('.work-tab-select')?.title ?? '' }; })()`); };
    const talk = await where('chat:' + b), term = await where(pane);
    assert.ok(['done', 'idle'].includes(talk.state), talk.state);
    assert.match(talk.row, /^백그라운드 작업 1/); assert.match(talk.tab, /백그라운드 작업 1/);
    assert.match(term.row, /^백그라운드 작업 2/, q(term)); // 고르지 않은 줄이다
    assert.match(term.tab, /백그라운드 작업 2/);
    await evaluate(`activateWorkAreaTab(__t30.tab); hermitPaneHead.schedule?.(); window.openPanelOverlay?.('workspaces-panel'); 0`); await sleep(300);
    assert.match(await evaluate(`${head}.textContent`), /백그라운드 작업 2/);
    assert.match((await where('chat:' + b)).row, /^백그라운드 작업 1/, '고르지 않은 대화 줄에도 적는다');
    await both('t30-background');
    await evaluate(`window.closePanelOverlay?.(); hermitControl.open(); 0`); await sleep(400);
    await shot('t30-control');
    assert.match(await evaluate(`[...document.querySelectorAll('.ct-end')].map(n => n.textContent).join(' / ')`), /백그라운드 작업 1[\s\S]*백그라운드 작업 2|백그라운드 작업 2[\s\S]*백그라운드 작업 1/);
    await evaluate(`hermitControl.close(); 0`);

    // 3) PR 의견. GitHub는 부르지 않고 읽은 결과만 준다.
    const note = (id, more) => ({ id, author: 'kim', body: '의견 ' + id, path: 'a.js', line: 42, resolved: false, outdated: false, ...more });
    const feedback = (reviewComments, more) => ({ repository: 'a/b', branch: 'x', number: 30, url: 'https://example.invalid/30', title: '로그인 고치기', state: 'OPEN', head: 'c1', base: 'main', reviewDecision: '', mergeable: 'MERGEABLE', mergeState: 'CLEAN',
      checks: [{ name: 'test', workflow: 'CI', state: 'SUCCESS', failed: false, url: '' }], reviews: [], comments: [], reviewComments, ...more });
    const check = data => evaluate(`checkPullRequestFeedback(__t30task, async () => (${q(data)})).then(() => { hermitReviewHeader.render(); setReview('execution'); window.hermitRunPanel?.render?.(); return 0; })`);
    const rows = text => waitFor(() => evaluate(`[...document.querySelectorAll('#results-panel .rp-line')].some(n => n.textContent.includes(${q(text)}))`), text);
    await evaluate(`(() => { const t = window.__t30task = tasks.find(t => openTasks.has(t.id) && sessionTabs.get(t.id)); window.__t30seen = t.prSeen; delete t.prSeen; const tab = sessionTabs.get(t.id); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); selectPane(tab.activePane, true); openReview('results'); return 0; })()`);
    await check(feedback([note('1'), note('2', { resolved: true })]));
    await rows('코드 의견 1 · 해결됨 1');
    await check(feedback([note('1'), note('2', { resolved: true }), note('3', { outdated: true }), note('4', { resolved: true })]));
    await rows('코드 의견 2 · 지난 코드 1 · 해결됨 2'); await rows('아직 보내지 않은 리뷰 의견 1개');
    await both('t30-pull');
    // 보내기 전에 해결됐으면 보낼 것이 없다.
    await evaluate(`sendPullRequestFeedback(__t30task, { lookup: async () => (${q(feedback([note('3', { resolved: true })]))}) }).then(() => 0)`);
    assert.equal(await evaluate(`runtime(__t30task).prFeedback`), null);
    await check(feedback([], { reviewCommentsUnknown: true }));
    await rows('PR 의견을 읽지 못함');
    await shot('t30-pull-unread');
  } finally {
    await evaluate(`(async () => {
      document.querySelector('.talk-review[open]')?.close(); document.getElementById('approval-detail')?.close?.(); hermitControl.close?.(); window.closePanelOverlay?.(); hermitTheme.set(${q(prior.theme)});
      const t = window.__t30task; if (t) { Object.assign(runtime(t), { pullRequest: null, prFeedback: null, pullChecked: false }); t.prSeen = window.__t30seen; persist(); }
      liveRuns.delete('t30-run'); if (window.__t30) await closeTab(__t30.tab, { confirm: false });
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      ${prior.on === null ? `localStorage.removeItem('hermit-talk-v1')` : `localStorage.setItem('hermit-talk-v1', ${q(prior.on)})`};
      delete window.__t30; delete window.__t30task; delete window.__t30seen; return 0;
    })()`).catch(() => {});
  }
};
