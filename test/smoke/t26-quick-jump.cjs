// 빠른 이동의 첫 목록과 꾸미기의 적용 범위(9단계).
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, id = '11111111-2222-4333-8444-555555555599';
  const groups = () => evaluate(`(() => { const out = []; for (const node of document.querySelectorAll('#command-palette-list > *')) { if (node.classList.contains('palette-group')) out.push([node.textContent]); else if (node.classList.contains('palette-item')) out.at(-1)?.push(node.firstChild.textContent); } return out.filter(g => !g[0].startsWith('리더')); })()`);
  const key = name => evaluate(`document.querySelector('#command-palette input').dispatchEvent(new KeyboardEvent('keydown', { key: ${q(name)}, bubbles: true, cancelable: true })); 0`);
  const type = text => evaluate(`(() => { const i = document.querySelector('#command-palette input'); i.value = ${q(text)}; i.dispatchEvent(new Event('input')); return 0; })()`);
  const closed = () => waitFor(() => evaluate(`!byId('command-palette').matches(':popover-open')`), 'palette closed');
  try {
    await evaluate(`window.hermitControl?.close?.(); 0`);
    await evaluate(`openAgentChatTab({ provider: 'claude', conversationId: ${q(id)}, cwd: ${q(fixtures[0].cwd)}, name: 'T26 대화' }); 0`);
    await waitFor(() => evaluate(`!!hermitAgentChat.activeChats.get(${q(id)})`), 'chat');
    await evaluate(`newShellTab(${q(fixtures[0].cwd)}, workAreaFor()).then(p => { window.__t26 = p; return 0; })`);
    // 실패한 터미널 하나와 답을 기다리는 터미널 하나. 왼쪽 목록이 읽는 값에 직접 넣는다.
    await evaluate(`(() => { window.__t26items = terminalItems; const first = terminalItems().find(i => i.pane === __t26); window.terminalItems = () => __t26items().map(i => i.pane === __t26 ? { ...i, name: 'T26 터미널', state: 'waiting', waitKind: 'question', since: 1 } : i); return 0; })()`);
    await sleep(100);
    const expected = await evaluate(`hermitSidePanel.needEntries(terminalItems()).map(e => e.item ? hermitSidePanel.title(e.item) : e.title)`);
    assert.ok(expected.length >= 1, '기다리는 일이 있다');

    // ── 글자를 치기 전: 기다리는 일(왼쪽과 같은 순서) → 최근 작업 → 프로젝트 → 명령
    await evaluate(`openPalette(); 0`);
    const first = await groups(), names = first.map(g => g[0]);
    assert.deepEqual(names.slice(0, 3), ['기다리는 일', '최근 작업', '프로젝트']);
    assert.deepEqual(first[0].slice(1), expected, '왼쪽 목록과 같은 순서');
    assert.ok(first[1].length <= 6 && !first[1].slice(1).some(name => expected.includes(name)), '위에 있는 것은 최근에 다시 적지 않는다');
    assert.ok(first[1].includes('T26 대화'), '아직 메시지가 없는 대화도 방금 본 작업이다');
    assert.ok(first[2].length > 1);
    await shot('t26-palette');
    // Enter 한 번이면 왼쪽 목록의 첫 일로 간다
    await evaluate(`window.__went = null; window.__open = hermitSidePanel.openNeed; hermitSidePanel.openNeed = entry => { __went = entry.item ? hermitSidePanel.title(entry.item) : entry.title; }; 0`);
    await key('Enter'); await closed(); await sleep(50);
    assert.equal(await evaluate('__went'), expected[0]);
    await evaluate(`hermitSidePanel.openNeed = __open; 0`);
    assert.equal(await evaluate(`(localStorage.getItem('hermit-palette-recent-v1') ?? '').includes('T26')`), false, '간 곳은 최근 명령에 남지 않는다');

    // ── 보고 있는 것은 최근 작업에 없다
    await evaluate(`activateWorkAreaTab(hermitAgentChat.activeChats.get(${q(id)}).tab); 0`); await sleep(100);
    await evaluate(`openPalette(); 0`);
    const recent = async () => (await groups()).find(g => g[0] === '최근 작업') ?? [];
    assert.equal((await recent()).includes('T26 대화'), false);
    await key('Escape'); await closed();
    await evaluate(`window.terminalItems = __t26items; activateWorkAreaTab(__t26.tab); 0`); await sleep(100);
    await evaluate(`openPalette(); 0`);
    assert.equal((await recent()).includes('T26 대화'), true, '다른 것을 보면 다시 나온다');

    // ── 글자를 치면 예전의 검색 순서
    await type('설정');
    assert.equal((await groups()).some(g => ['기다리는 일', '최근 작업', '프로젝트'].includes(g[0])), false);
    await type('프로젝트 ' + await evaluate(`hermitSidePanel.projects(terminalItems())[0].label`));
    assert.deepEqual((await groups()).map(g => g[0]), ['열기']);
    await key('Escape'); await closed();

    // ── 꾸미기 화면은 어디까지 바뀌는지 적는다
    for (const [page, text] of [['look', '모든 터미널'], ['cli-theme', '고른 CLI 하나'], ['cli-tui', 'TUI로 볼 때만']]) {
      await evaluate(`openAppSettings(); hermitSettingsHub.selectPage(${q(page)}); 0`);
      await waitFor(() => evaluate(`document.querySelector('.settings-scope')?.textContent.includes(${q(text)}) && document.querySelector('.settings-scope').offsetHeight > 0`), '적용 범위 ' + page);
    }
    await sleep(300); await shot('t26-scope');
    await evaluate(`hermitSettingsHub.selectPage('font'); 0`); await sleep(100);
    assert.equal(await evaluate(`document.querySelector('.settings-scope').offsetHeight`), 0, '꾸미기가 아닌 화면에는 줄이 없다');
  } finally {
    await evaluate(`(async () => { if (window.__t26items) window.terminalItems = __t26items; if (window.__open) hermitSidePanel.openNeed = __open; byId('command-palette').matches(':popover-open') && byId('command-palette').hidePopover(); appSettings.open && appSettings.close(); const chat = hermitAgentChat.activeChats.get(${q(id)}); if (chat) await closeTab(chat.tab, { confirm: false }); if (window.__t26 && panes.has(__t26.id)) await closeTab(__t26.tab, { confirm: false }); delete window.__t26; delete window.__t26items; delete window.__open; delete window.__went; tasksSidebar(); return 0; })()`).catch(() => {});
  }
};
