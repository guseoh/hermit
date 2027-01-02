// 1B 즉시 개선(재설계 v3): 찾기 칸·노트 도구·왼쪽 줄·탭 숫자·기록 필터·머리 너비와 탭 전환, 숨은 셸(F10).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, profile, restart }) => {
  const size = (width, height = 900) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const wasReview = await evaluate('localStorage.getItem("collapsed-results-panel")');
  try {
    await size(1440);
    // 화면만 1440px로 흉내 내면 창 단추 자리는 실제 창(CI는 1024px)으로 계산돼 수백 px이 된다. 실제 폭으로 고정한다.
    await evaluate('document.documentElement.style.setProperty("--caption-w", "138px"); 0');

    // ── S3: 접거나 겹치면 찾기는 아이콘, 탭 줄은 단추 묶음 앞에서 끝난다.
    const corner = `(() => { const tools = document.querySelector('.window-tools').getBoundingClientRect(), find = document.getElementById('window-palette-trigger').getBoundingClientRect();
      const bar = document.querySelector('.workspace-panel[data-corner-top-right=true] > .pane-tabbar')?.getBoundingClientRect(); return { find: Math.round(find.width), gap: bar ? Math.round(tools.left - bar.right) : null }; })()`;
    await evaluate('toggleSidebar("results-panel", true); 0');
    await sleep(400);
    const folded = await evaluate(corner);
    assert.equal(folded.find, 26, JSON.stringify(folded));
    assert.ok(folded.gap >= 0, '탭 줄이 오른쪽 단추 아래로 들어가지 않는다 ' + JSON.stringify(folded));
    await size(1000);
    await evaluate('openPanelOverlay("results-panel"); 0');
    await waitFor(() => evaluate('document.body.dataset.overlay === "right"'), 'overlay');
    // 스크래치 창 안의 Esc는 그 창의 것이다. 겹친 패널이 먼저 가로채면 '새 탭' 선택 화면이 닫히지 않는다.
    await evaluate(`(async () => { setDrawer(true); if (!dockTabs().length) { window.__escShell = await openProfileTerminal(await api.home(), undefined, null); } openScratchChooser(); return true; })()`);
    await waitFor(() => evaluate('scratchChoosing && !byId("empty-terminal").hidden'), 'scratch chooser over an overlay');
    await evaluate('byId("empty-terminal").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); 0');
    assert.deepEqual(await evaluate('[scratchChoosing, document.body.dataset.overlay]'), [false, 'right'], '스크래치 창의 Esc는 선택 화면만 닫는다');
    await evaluate('if (window.__escShell) closeTab(window.__escShell.tab, { confirm: false }); delete window.__escShell; setDrawer(false); 0');
    await sleep(300);
    const over = await evaluate(corner);
    assert.equal(over.find, 26, JSON.stringify(over));
    assert.ok(over.gap >= 0, JSON.stringify(over));
    await evaluate('closePanelOverlay(); 0');
    await size(1440);
    // 앞 시험이 칸을 나눠 두었으면 왼쪽 목록이 띠로 접힌다(너비 규칙). 한 칸에서 잰다.
    await evaluate(`(() => { for (const leaf of leaves().slice(1)) for (const tab of [...leaf.workArea.tabs]) moveWorkAreaTab(tab, leaves()[0]); return 0; })()`);
    await evaluate('toggleSidebar("results-panel", false); 0');
    await sleep(300);

    // ── S5~S7: 고른 줄은 담은 만큼만 높고, 변경 수는 화살표 유무와 상관없이 같은 자리.
    const shell = await evaluate('newShellTab().then(pane => pane.id)');
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(shell)})?.atPrompt === true`), 'shell prompt', 30000);
    await waitFor(() => evaluate(`!!document.querySelector('.sn-row[data-current]')`), 'selected row');
    const rows = await evaluate(`[...document.querySelectorAll('.sn-row[data-shape=selected]')].map(row => ({ lines: Number(row.dataset.lines), height: row.querySelector('.sn-row-main').offsetHeight,
      shown: 1 + ['.sn-now', '.sn-lane', '.sn-meta'].filter(name => row.querySelector('.sn-body > ' + name)).length }))`);
    assert.ok(rows.length, 'selected row');
    for (const row of rows) { assert.equal(row.lines, row.shown, JSON.stringify(row)); assert.equal(row.height, [32, 48, 62, 79][row.lines - 1], JSON.stringify(row)); }
    const heads = await evaluate(`[...document.querySelectorAll('.sn-card[data-space-head]')].map(card => ({ empty: !!card.dataset.empty, arrow: !!card.querySelector('.sn-chev'), slot: Math.round(card.getBoundingClientRect().right - card.querySelector('.sn-chev-slot').getBoundingClientRect().right) }))`);
    assert.ok(heads.length && heads.every(head => head.arrow === !head.empty), JSON.stringify(heads));
    assert.equal(new Set(heads.map(head => head.slot)).size, 1, JSON.stringify(heads));

    // ── S9: 한 자리와 세 자리 숫자 모두 아이콘 오른쪽.
    await evaluate('setReview("results"); 0'); // 고른 탭의 수는 숨으므로 다른 탭을 고르고 잰다
    for (const value of ['7', '128']) {
      const at = await evaluate(`(() => { const count = document.getElementById('review-changes-count') ?? document.querySelector('.review-tab-count'); const old = count.textContent; count.textContent = ${JSON.stringify(value)}; count.dataset.show = 'true';
        const icon = count.closest('button').querySelector('.review-tab-icon').getBoundingClientRect(), box = count.getBoundingClientRect(), button = count.closest('button').getBoundingClientRect(); count.textContent = old;
        return { gap: box.left - icon.right, inside: box.right <= button.right + 0.5 }; })()`);
      assert.ok(at.gap >= 0 && at.inside, value + ' ' + JSON.stringify(at));
    }

    // ── S16·S17: 창 크기가 같아도 분할선으로 머리 단계가 바뀌고, 빠르게 옮겨도 머리와 탭이 같은 세션이다.
    const second = await evaluate('newShellTab().then(pane => pane.id)');
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(second)})?.atPrompt === true`), 'second shell', 30000);
    // 셸 이름은 목록이 정한 뒤 다음 프레임에 머리로 온다. 그 사이를 재면 세션이 섞인 것처럼 보인다(CI에서 한 번 실패).
    await waitFor(() => evaluate(`(() => { const area = panes.get(${JSON.stringify(second)}).tab.workArea, pane = area.current.activePane; return !pane || area.panel.querySelector('.pane-head .ph-name')?.textContent === hermitSidePanel.title(paneItem(pane)); })()`), 'head settled');
    const mixed = await evaluate(`(() => { const area = panes.get(${JSON.stringify(second)}).tab.workArea, tabsHere = [...area.tabOrder], wrong = [];
      for (let i = 0; i < 12; i++) {
        const tab = tabsHere[i % tabsHere.length]; showWorkAreaTab(tab, area);
        const name = area.panel.querySelector('.pane-head .ph-name')?.textContent ?? '';
        const selected = area.strip.querySelector('.work-tab[data-active=true]');
        const expected = tab.activePane?.launcher === 'shell' ? hermitSidePanel.title(paneItem(tab.activePane)) : tab.task?.name ?? tab.name;
        if (area.current !== tab || selected?.workspaceTab !== tab || !name.includes(expected) ||
            (tab.activePane?.launcher === 'shell' && tabLabel(tab) !== expected)) wrong.push([name, tab.name, expected, tabLabel(tab)]);
      }
      return wrong; })()`);
    assert.deepEqual(mixed, []);
    await evaluate(`activateWorkAreaTab(panes.get(${JSON.stringify(second)}).tab, false); splitArea(panes.get(${JSON.stringify(second)}).tab.workArea, 'right'); 0`);
    await waitFor(() => evaluate('leaves().length >= 2'), 'split');
    const steps = [];
    for (const ratio of [80, 25]) {
      await evaluate(`(() => { const split = document.querySelector('#panel-tree .workspace-split'); split.dataset.resized = 'true'; setWorkspaceRatio(split, ${ratio}); return 0; })()`);
      await sleep(250);
      steps.push(await evaluate(`leaves().map(leaf => [leaf.querySelector('.pane-head').dataset.width, leaf.clientWidth < 340 ? 'xs' : leaf.clientWidth < 480 ? 's' : leaf.clientWidth < 680 ? 'm' : 'l'])`));
    }
    for (const step of steps.flat()) assert.equal(step[0], step[1], JSON.stringify(steps));
    assert.notDeepEqual(steps[0], steps[1]);

    // ── S4: 좁은 노트에서 넘친 도구는 메뉴로 가고 서식·원본 전환과 겹치지 않는다.
    await evaluate(`activateWorkAreaTab(panes.get(${JSON.stringify(second)}).tab, false); 0`);
    await evaluate(`(() => { const tab = buildNoteTab({ id: crypto.randomUUID(), name: '1B 노트', text: '글' }); attachWorkAreaTab(tab, workAreaFor()); activateWorkAreaTab(tab); window.__note1b = tab; return 0; })()`);
    const note = async ratio => {
      await evaluate(`setWorkspaceRatio(document.querySelector('#panel-tree .workspace-split'), ${ratio}); 0`);
      await sleep(350);
      return evaluate(`(() => { const host = __note1b.host, tools = host.querySelector('.note-rich-tools').getBoundingClientRect(), right = host.querySelector('.note-toolbar-right').getBoundingClientRect();
        const shown = [...host.querySelectorAll('.note-rich-tools > :not([hidden])')].map(node => node.getBoundingClientRect().right);
        return { width: host.clientWidth, hidden: host.querySelectorAll('.note-tool[data-tool][hidden]').length, more: !host.querySelector('.note-tool-more').hidden, clear: Math.max(...shown) <= tools.right + 0.5 && tools.right <= right.left + 0.5, fits: right.right <= host.getBoundingClientRect().right + 0.5 }; })()`);
    };
    await evaluate('toggleMaximizedPanel(__note1b.workArea.panel); 0');
    const wide = await note(50);
    await evaluate('toggleMaximizedPanel(__note1b.workArea.panel); 0');
    const tight = await note(75);
    assert.deepEqual([wide.hidden, wide.more, wide.clear, wide.fits], [0, false, true, true], JSON.stringify(wide));
    assert.ok(tight.hidden > 0 && tight.more && tight.clear && tight.fits, JSON.stringify(tight));
    const priority = await evaluate(`[...__note1b.host.querySelectorAll('.note-tool[data-tool]')].slice(0,4).map(item=>item.dataset.tool)`);
    assert.deepEqual(priority, ['bold','bulletList','code','link'], '폭이 줄어도 자주 쓰는 서식을 앞에 둔다');
    await evaluate(`__note1b.host.querySelector('.note-tool-more').click(); 0`);
    assert.equal(await evaluate(`contextMenu.querySelectorAll('button').length`), tight.hidden);
    await shot('zz-1b-note');
    await evaluate('contextMenu.hidePopover(); __note1b.discarded = true; __note1b.dirty = false; closeWorkAreaItems([__note1b]).then(() => 0)');

    // ── S11: 좁으면 선택 상자, 고른 종류는 그대로.
    await evaluate(`(async () => { if (leaves().length < 2) await newSplitTerminal(leaves()[0], 'right', tasks[0].cwd, 'shell'); setWorkspaceRatio(document.querySelector('#panel-tree .workspace-split'), 50); hermitRecords.open({ kind: 'all' }); return 0; })()`); // 앞 시험이 기록을 펼쳐 두었어도 목록에서 시작한다.
    await waitFor(() => evaluate(`!!document.querySelector('.rc-kind-pick')?.options.length`), 'records');
    // 창·분할 상태와 상관없이 목록 칸이 480px보다 좁아질 때까지 창을 줄인다.
    const listWidth = () => evaluate(`Math.round(document.querySelector('.rc-kind-pick').parentElement.getBoundingClientRect().width)`);
    for (let width = 1360; await listWidth() >= 480 && width >= 800; width -= 80) { await size(width); await sleep(250); }
    assert.ok(await listWidth() < 480, '목록 칸 ' + await listWidth() + 'px');
    assert.deepEqual(await evaluate(`[getComputedStyle(document.querySelector('.rc-kind-pick')).display, getComputedStyle(document.querySelector('.rc-kinds')).display]`), ['block', 'none']);
    await evaluate(`(() => { const pick = document.querySelector('.rc-kind-pick'); pick.value = 'request'; pick.dispatchEvent(new Event('change')); return 0; })()`);
    assert.equal(await evaluate(`document.querySelector('.rc-kinds [aria-pressed=true]').dataset.kind`), 'request');
    await shot('zz-1b-records');
    await evaluate(`closeWorkAreaItems([workAreaTabList().find(tab => tab.host?.classList.contains('records'))]).then(() => 0)`);

    // ── F10: 숨은 셸은 다시 켤 때 자리만 잡고, 처음 볼 때 한 번만 뜬다.
    await evaluate(`activateWorkAreaTab(panes.get(${JSON.stringify(second)}).tab, false); 0`);
    const hiddenTab = await evaluate(`historyIdFor(panes.get(${JSON.stringify(shell)}).tab)`);
    const shownTab = await evaluate(`historyIdFor(panes.get(${JSON.stringify(second)}).tab)`);
    await evaluate(`renameTab(panes.get(${JSON.stringify(shell)}).tab, '숨은 셸'); hermitHistory.flush(); saveWorkbenchLayout(); 0`);
    const layout = await evaluate('localStorage.getItem(workspaceLayoutKey)');
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(profile, 'workbench-state.json'), 'utf8')).values['agent-workspace-layout-v3'] === layout, 'layout on disk');
    await restart();
    await size(1440);
    await waitFor(() => evaluate(`window.hermitLayoutRestored === true && [...panes.values()].some(pane => pane.tab.historyId === ${JSON.stringify(shownTab)} && pane.atPrompt)`), 'visible shell', 60000);
    const spot = `workAreaTabList().find(tab => tab.shellEntry?.historyId === ${JSON.stringify(hiddenTab)})`;
    assert.equal(await evaluate(`!!${spot} && ![...panes.values()].some(pane => pane.tab.historyId === ${JSON.stringify(hiddenTab)})`), true, '숨은 셸은 프로세스가 없다');
    const before = await evaluate(`(() => { const tab = ${spot}; return { name: tab.name, order: tab.workArea.tabOrder.indexOf(tab), row: terminalItems().find(item => item.tab === tab)?.text, saved: describeWorkTab(tab) }; })()`);
    assert.deepEqual([before.name, before.row, before.saved.type, before.saved.historyId], ['숨은 셸', '열지 않음', 'shell', hiddenTab]);
    await evaluate(`(() => { const tab = ${spot}; activateWorkAreaTab(tab); tab.onShow(); tab.onShow(); return 0; })()`);
    await waitFor(() => evaluate(`[...panes.values()].some(pane => pane.tab.historyId === ${JSON.stringify(hiddenTab)} && pane.atPrompt)`), 'hidden shell opened', 60000);
    const after = await evaluate(`(() => { const found = [...panes.values()].filter(pane => pane.tab.historyId === ${JSON.stringify(hiddenTab)}); const tab = found[0].tab; return { count: found.length, name: tab.name, order: tab.workArea.tabOrder.indexOf(tab), current: tab.workArea.current === tab, left: !!${spot} }; })()`);
    assert.deepEqual(after, { count: 1, name: '숨은 셸', order: before.order, current: true, left: false });
    await shot('zz-1b-after');
  } finally {
    await evaluate(`document.documentElement.style.removeProperty('--caption-w'); toggleSidebar('results-panel', ${JSON.stringify(wasReview === 'true')}); 0`).catch(() => {});
    await command('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
};
