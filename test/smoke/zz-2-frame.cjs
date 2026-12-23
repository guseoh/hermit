// 2단계 화면 뼈대: 768px 80셀, 1~4열에서 단추가 가리지 않음, 탭을 더하거나 창이 낮아져도 터미널 높이가 그대로(S1),
// 좁은 칸의 새 탭 길(S2), 승인 상세 창(원문 전체를 모르면 허용이 없다).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const was = await evaluate('hermitUi.get()');
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const before = await evaluate('[...tabs.keys()]');
  const settle = async () => { await sleep(350); };
  // 칸마다: 셀 수, 터미널 높이, 화면 밖이나 다른 단추 밑에 깔린 단추.
  const measure = () => evaluate(`leaves().map(leaf => { const area = leaf.workArea, box = leaf.getBoundingClientRect();
    const buttons = [...leaf.querySelectorAll('.pane-tabbar button, .pane-head button')].filter(node => node.getClientRects().length && !node.closest('.work-tab'));
    const covered = buttons.filter(node => { const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.right > box.right + 1 || r.left < box.left - 1 || !hit || !(node === hit || node.contains(hit)); }).map(node => node.getAttribute('aria-label') || node.textContent);
    const has = selector => [...leaf.querySelectorAll(selector)].some(node => node.getClientRects().length);
    return { cols: area.current?.activePane?.terminal.cols, height: Math.round(area.current?.host.getBoundingClientRect().height ?? 0), covered, add: has('.pane-add'), menu: has('.pane-head [data-act=menu], .pane-bar-actions .icon-button'),
      ...(covered.length ? { why: { bar: leaf.querySelector('.pane-tabbar').clientWidth, kids: [...leaf.querySelector('.pane-tabbar').children].filter(node => node.getClientRects().length).map(node => node.className + ':' + Math.round(node.getBoundingClientRect().left - box.left) + '+' + node.offsetWidth), tools: Math.round(document.querySelector('#window-bar .window-tools').getBoundingClientRect().left - box.left), hits: buttons.map(node => { const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit ? hit.id || hit.className : null; }) } } : {}) }; })`);
  try {
    await size(1440, 900);
    // 화면 크기만 흉내 내면 창 단추 폭(100vw - titlebar-area-width)이 진짜 창과 어긋난다. Windows의 실제 값(138px)으로 고정한다.
    await evaluate('document.documentElement.style.setProperty("--caption-w", "138px"); hermitUi.set("next"); 0');
    const first = await evaluate(`newShellTab(${JSON.stringify(fixtures[0].cwd)}).then(pane => pane.id)`);
    const pane = `panes.get(${JSON.stringify(first)})`;
    await waitFor(() => evaluate(`${pane}.terminal.cols > 20 && !!${pane}.shellReady`), 'shell');
    await evaluate(`${pane}.terminal.options.fontSize = 14; scheduleFit(); 0`);

    await evaluate(`(() => { for (const leaf of leaves().slice(1)) for (const tab of [...leaf.workArea.tabs]) moveWorkAreaTab(tab, leaves()[0]); activateWorkAreaTab(${pane}.tab); return 0; })()`);
    assert.equal(await evaluate('leaves().length'), 1);

    // 1) 768px, 한 칸: 80셀 이상.
    await size(768, 720); await settle(); await evaluate('fitSidebars(); scheduleFit(); 0'); await settle();
    let now = await measure();
    assert.ok(now[0].cols >= 80, JSON.stringify(now) + await evaluate('document.body.dataset.left + document.body.dataset.dock'));
    await shot('zz-2-768');

    // 2) 1~4열: 단추 가림 0건, +와 ⋯는 늘 보인다.
    await size(1536, 900); await settle();
    const layouts = [];
    for (let columns = 1; columns <= 4; columns++) {
      if (columns > 1) { await evaluate(`splitArea(leaves().at(-1).workArea, 'right').then(() => true)`); await settle(); await settle(); }
      now = await measure();
      layouts.push(await evaluate('document.body.dataset.left + (document.body.classList.contains("collapsed-results-panel") ? "" : "+right")'));
      if (now.some(leaf => leaf.covered.length)) await shot('zz-2-covered');
      assert.equal(now.length, columns);
      for (const leaf of now) { assert.deepEqual(leaf.covered, [], columns + '열 ' + JSON.stringify(leaf)); assert.ok(leaf.add && leaf.menu, columns + '열 ' + JSON.stringify(leaf)); }
    }
    await shot('zz-2-4cols');
    // 좁은 칸의 아래쪽(344px쯤)에서도 같다.
    await evaluate(`splitArea(leaves().at(-1).workArea, 'down').then(() => true)`); await settle(); await settle();
    now = await measure();
    for (const leaf of now) { assert.deepEqual(leaf.covered, [], '4열 아래 칸 ' + JSON.stringify(now)); assert.ok(leaf.add && leaf.menu, '4열 아래 칸 ' + JSON.stringify(leaf)); }
    await shot('zz-2-4cols-lower');
    assert.equal(layouts.at(-1), 'rail', JSON.stringify(layouts));

    // 3) 아래 칸: 탭을 하나 더해도, 창이 560px를 넘나들어도 머리 몫의 높이가 그대로다.
    while (await evaluate('leaves().length') > 1) { await evaluate('closeTab(leaves().at(-1).workArea.current, { confirm: false }).then(() => true)'); await settle(); }
    await evaluate(`splitArea(leaves()[0].workArea, 'down').then(() => true)`); await settle(); await settle();
    const lower = async () => (await measure()).at(-1);
    const one = await lower();
    assert.ok(one.add && one.menu, '아래 칸의 단일 탭에도 +와 ⋯');
    await evaluate(`newShellTab(${JSON.stringify(fixtures[0].cwd)}, leaves().at(-1).workArea).then(() => true)`); await settle(); await settle();
    assert.equal((await lower()).height, one.height, '탭을 더해도 높이가 같다');
    await shot('zz-2-lower');
    const chrome = () => evaluate(`(() => { const leaf = leaves().at(-1); return Math.round(leaf.getBoundingClientRect().height - leaf.workArea.current.host.getBoundingClientRect().height); })()`);
    await size(1536, 560); await settle(); const at560 = await chrome();
    await size(1536, 559); await settle(); assert.equal(await chrome(), at560, '559/560px');

    // 4) ⋯ 메뉴의 '이 칸에 새 탭'.
    await size(1536, 900); await settle();
    const menu = await evaluate(`(() => { const area = leaves()[0].workArea; showWorkspacePanelMenu(area.panel, area.panel.querySelector('.pane-head')); const root = document.querySelector('.context-menu');
      const names = [...root.querySelectorAll('button')].map(node => node.firstChild.textContent); root.hidePopover(); return names; })()`);
    assert.ok(menu.includes('이 칸에 새 탭') && menu.includes('다른 종류 고르기…'), JSON.stringify(menu));

    // 5) 승인: 기록에 원문이 있으면 머리에서 바로, 되돌리기 어렵거나 원문을 모르면 상세 창에서만.
    const stage = (tools, seq) => evaluate(`(() => { const p = ${pane}; window.__sent = []; p.agentState = 'started'; p.agentName = 'claude'; p.hookState = 'waiting'; p.runId = 'frame-run';
      liveRuns.set('frame-run', { id: 'frame-run', agent: 'claude', status: 'waiting', waitKind: 'permission', waitSeq: ${seq}, waitDetail: 'Claude needs your permission to use Bash', tools: ${JSON.stringify(tools)}, startedAt: Date.now(), lastEventAt: Date.now() });
      activateWorkAreaTab(p.tab); tasksSidebar(); hermitPaneHead.schedule?.(); return 0; })()`);
    const head = `${pane}.tab.workArea.panel.querySelector('.pane-head')`;
    const headButtons = () => evaluate(`[...${head}.querySelectorAll('.ph-acts button')].map(node => node.textContent)`);
    const long = 'git push --force origin main && node scripts/release.cjs --channel beta --notes "' + 'a'.repeat(300) + '"';
    await stage([{ id: 't', name: 'Bash', command: long.slice(0, 159) + '…', done: false, request: { text: long } }], 1);
    await waitFor(async () => (await headButtons()).join() === '거절,내용 확인', 'review first');
    await size(520, 559); await settle();
    // 폭마다 답할 단추가 머리 안에 온전히 보인다.
    for (const width of [360, 420, 520, 640, 900]) {
      await size(width, 559); await settle();
      const cut = await evaluate(`(() => { const box = ${head}.getBoundingClientRect(); return [...${head}.querySelectorAll('.ph-acts button, [data-act=menu]')].filter(node => { const r = node.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !r.width || r.right > box.right + 1 || r.left < box.left - 1 || !node.contains(hit); }).map(node => node.textContent || 'menu'); })()`);
      if (cut.length) await shot('zz-2-cut');
      assert.deepEqual(cut, [], width + 'px ' + JSON.stringify(cut));
    }
    await size(520, 559); await settle();
    await evaluate(`[...${head}.querySelectorAll('.ph-acts button')].at(-1).click(); 0`);
    await waitFor(() => evaluate(`document.getElementById('approval-detail')?.open`), 'detail open');
    const detail = await evaluate(`(() => { const box = document.getElementById('approval-detail'); const inside = node => { const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; };
      return { command: box.querySelector('.ad-command').textContent, danger: box.querySelector('.ad-danger')?.textContent ?? '', folder: box.querySelector('.ad-facts').textContent, buttons: [...box.querySelectorAll('.ad-acts button')].map(node => node.textContent),
        visible: [...box.querySelectorAll('button')].every(inside), focus: document.activeElement.dataset.decision, over: document.documentElement.scrollWidth > innerWidth }; })()`);
    assert.equal(detail.command, long);
    assert.equal(await evaluate(`[...document.getElementById('approval-detail').childNodes].some(node => node.nodeType === 3)`), false, '빈 값이 글자로 새지 않는다');
    assert.match(detail.danger, /원격 이력/);
    assert.ok(detail.folder.includes(fixtures[0].cwd), detail.folder);
    assert.deepEqual([detail.buttons, detail.visible, detail.focus, detail.over], [['터미널에서 확인', '거절', '허용'], true, 'deny', false]);
    await shot('zz-2-approval');
    // 보는 사이에 요청이 바뀌면 허용을 눌러도 보내지 않고 새 내용을 보인다.
    await evaluate(`liveRuns.get('frame-run').tools = [{ id: 'u', name: 'Bash', done: false, request: { text: 'npm test' } }]; document.querySelector('#approval-detail [data-decision=allow]').click(); 0`);
    await waitFor(() => evaluate(`document.querySelector('#approval-detail .ad-note')?.textContent.includes('바뀌었습니다')`), 'changed notice');
    assert.equal(await evaluate(`document.querySelector('#approval-detail .ad-command').textContent`), 'npm test');
    await evaluate(`document.getElementById('approval-detail').close(); 0`);
    // 원문을 모르면 허용이 없다.
    await stage([], 2);
    await waitFor(async () => (await headButtons()).join() === '거절,내용 확인', 'unknown request');
    await evaluate(`[...${head}.querySelectorAll('.ph-acts button')].at(-1).click(); 0`);
    await waitFor(() => evaluate(`document.getElementById('approval-detail').open`), 'detail again');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('#approval-detail .ad-acts button')].map(node => node.textContent)`), ['터미널에서 확인', '거절']);
    await evaluate(`document.getElementById('approval-detail').close(); 0`);
    // 짧고 다 보이는 요청은 머리에서 바로.
    await size(1536, 900); await settle();
    await stage([{ id: 'v', name: 'Bash', command: 'npm test', done: false, request: { text: 'npm test' } }], 3);
    await waitFor(async () => (await headButtons()).join() === '허용,거절', 'short request');
    await shot('zz-2-approval-head');
  } finally {
    await evaluate(`(() => { document.getElementById('approval-detail')?.close(); liveRuns.delete('frame-run'); for (const p of panes.values()) if (p.runId === 'frame-run') { p.runId = undefined; p.agentState = undefined; p.agentName = null; p.hookState = undefined; } return 0; })()`);
    await evaluate(`Promise.all([...tabs.values()].filter(tab => !${JSON.stringify(before)}.includes(tab.id)).map(tab => closeTab(tab, { confirm: false }))).then(() => { hermitUi.set(${JSON.stringify(was)}); tasksSidebar(); return true; })`);
    await evaluate('document.documentElement.style.removeProperty("--caption-w"); 0');
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
