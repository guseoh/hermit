// 2단계 화면 항목(재설계 6.7·6.8): 이름이 다음 동작을 말하고, 탭은 요청으로 부르고, 320px 검토 패널에서도 찾기와 탭이 제자리에 있다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const was = await evaluate('hermitUi.get()'), before = await evaluate('[...tabs.keys()]');
  const cwd = JSON.stringify(fixtures[1].cwd);
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const saved = await evaluate(`localStorage.getItem('hermit-next-width-right')`);
  try {
    await size(1600, 900);
    await evaluate(`document.documentElement.style.setProperty('--caption-w', '138px'); hermitUi.set('next'); 0`);
    const id = JSON.stringify(await evaluate(`newShellTab(${cwd}).then(pane => pane.id)`));
    await waitFor(() => evaluate(`!!panes.get(${id}).shellReady`), 'shell');

    await evaluate(`(() => { for (const leaf of leaves().slice(1)) for (const tab of [...leaf.workArea.tabs]) moveWorkAreaTab(tab, leaves()[0]); activateWorkAreaTab(panes.get(${id}).tab); return 0; })()`);
    await sleep(300);

    // U01·U02·U04: 패널 단추는 다음 동작, 팔레트는 명령 실행, ▾는 탭 종류 선택.
    await evaluate(`toggleSidebar('results-panel', false); toggleSidebar('workspaces-panel', false); 0`);
    const named = await evaluate(`({ left: byId('window-project-toggle').getAttribute('aria-label'), right: byId('show-changes').getAttribute('aria-label'), palette: document.querySelector('.window-palette-label').textContent, title: byId('window-palette-trigger').title,
      icons: [byId('window-project-toggle'), byId('show-changes')].map(node => node.querySelector('path[fill=currentColor]')?.getAttribute('d')), more: document.querySelector('.pane-add-more').getAttribute('aria-label') })`);
    assert.match(named.left, /^왼쪽 목록 접기/); assert.match(named.right, /^검토 패널 접기/);
    assert.equal(named.palette, '명령 실행'); assert.match(named.title, /^명령 실행.*Ctrl\+Shift\+P/);
    assert.ok(named.icons[0] && named.icons[1] && named.icons[0] !== named.icons[1], '채워진 면이 서로 다르다');
    assert.match(named.more, /^탭 종류 선택/);

    // U03: 이름을 정하지 않은 에이전트 탭은 요청 첫 줄로 부르고, 머리는 같은 이름을 되풀이하지 않는다. 직접 정한 이름이 먼저다.
    await evaluate(`(() => { const p = panes.get(${id}); p.launcher = 'claude'; p.agentState = 'started'; p.agentName = 'claude'; p.hookState = 'done'; p.runId = 'detail-run'; delete p.tab.profileId;
      liveRuns.set('detail-run', { id: 'detail-run', agent: 'claude', status: 'done', prompt: { text: '환불 재시도 넣기' }, tools: [], files: [], startedAt: Date.now(), lastEventAt: Date.now() });
      activateWorkAreaTab(p.tab); refreshTabGlyphs(); return 0; })()`);
    const tabName = () => evaluate(`document.querySelector('.work-tab[data-pane-id=' + JSON.stringify(${id}) + '] .work-tab-label').textContent`);
    await waitFor(async () => (await tabName()) === '환불 재시도 넣기', 'tab named by request');
    await waitFor(() => evaluate(`panes.get(${id}).tab.workArea.panel.querySelector('.pane-head').dataset.same === 'true'`), 'head does not repeat');
    assert.equal(await evaluate(`panes.get(${id}).tab.workArea.panel.querySelector('.ph-name').getClientRects().length`), 0);
    await shot('zz-2-details');
    await evaluate(`panes.get(${id}).tab.customName = '내가 지은 이름'; refreshTabGlyphs(); 0`);
    assert.equal(await tabName(), '내가 지은 이름');

    // U06: 변경은 단위를 붙인 파일 수로. 줄 수와 비교 대상은 말풍선에.
    await waitFor(() => evaluate(`/^변경 \\d+개$/.test(document.querySelector('#side-next .sn-diff')?.textContent ?? '')`), 'changed files');
    assert.match(await evaluate(`document.querySelector('#side-next .sn-diff').title`), /비교 대상: 마지막 커밋/);

    // U12·U14·S8: 검토 패널 320px.
    await evaluate(`localStorage.setItem('hermit-next-width-right', '320'); document.documentElement.style.setProperty('--results-custom', '320px'); openReview('results'); fitSidebars(); 0`);
    await waitFor(() => evaluate(`Math.round(byId('results-panel').getBoundingClientRect().width) === 320`), 'panel 320');
    await sleep(200);
    const lefts = () => evaluate(`[...document.querySelectorAll('#results-panel .review-tab-btn')].map(node => Math.round(node.getBoundingClientRect().left))`);
    // 변경 수 배지는 변경 탭을 처음 열 때 채워진다. 채워진 뒤부터는 탭을 바꿔도 자리가 같아야 한다.
    await evaluate(`openReview('changes'); 0`); await waitFor(() => evaluate(`!!byId('git-branch').textContent`), 'changes loaded'); await sleep(400);
    const first = await lefts();
    for (const tab of ['changes', 'files', 'github', 'execution']) {
      await evaluate(`openReview(${JSON.stringify(tab)}); 0`); await sleep(120);
      assert.deepEqual(await lefts(), first, tab + '으로 바꿔도 탭 자리가 그대로');
    }
    assert.equal(await evaluate(`(() => { const nav = document.querySelector('#results-panel .review-tabs'); return nav.scrollWidth <= nav.clientWidth + 1; })()`), true);
    // 늦게 온 숫자도 탭을 밀지 않는다: 320px과 기본 폭(360px)에서 결과·변경의 수를 비웠다 채워 본다. 기본 폭에서는 이름이 모두 보인다.
    const badge = text => evaluate(`(() => { for (const id of ['review-results-count', 'review-changes-count']) byId(id).textContent = ${JSON.stringify(text)}; for (const id of ['review-execution-count', 'review-github-count']) byId(id).textContent = ''; hermitDockLabelMode(); return 0; })()`);
    for (const width of [360, 320]) {
      await evaluate(`document.documentElement.style.setProperty('--results-custom', '${width}px'); 0`);
      await waitFor(() => evaluate(`Math.round(byId('results-panel').getBoundingClientRect().width) === ${width}`), 'panel ' + width);
      await sleep(150);
      await badge(''); const empty = await lefts();
      if (width === 360) assert.equal(await evaluate(`[...document.querySelectorAll('#results-panel .review-tab-label')].filter(node => node.getClientRects().length).length`), 6);
      await badge('12'); assert.deepEqual(await lefts(), empty, width + 'px');
    }
    await evaluate(`openReview('changes'); 0`);
    await waitFor(() => evaluate(`!!byId('git-branch').textContent`), 'changes');
    const bar = await evaluate(`(() => { const bar = document.querySelector('#changes-view > .changes-toolbar'), box = bar.getBoundingClientRect(), nodes = [...bar.children].filter(node => node.getClientRects().length);
      return { height: Math.round(box.height), rows: new Set(nodes.map(node => Math.round((node.getBoundingClientRect().top + node.getBoundingClientRect().bottom) / 2 / 6))).size, out: nodes.filter(node => node.getBoundingClientRect().right > box.right + 1).map(node => node.id || node.className), cut: byId('git-branch').scrollWidth > byId('git-branch').clientWidth + 1 }; })()`);
    assert.deepEqual([bar.out, bar.rows, bar.cut], [[], 1, false], JSON.stringify(bar));
    await shot('zz-2-changes-320');

    // 결과 찾기: 단추 → 한 줄 찾기 → Esc로 단추에 돌아온다.
    await evaluate(`(() => { const p = panes.get(${id}); p.records.push({ id: 'r1', command: 'npm test', label: 'npm test', output: 'ok', exitCode: 0, ok: true, at: Date.now(), startedAt: Date.now(), duration: 5 }); openReview('results'); renderResults(); return 0; })()`);
    const shown = name => evaluate(`!!byId(${JSON.stringify(name)}).getClientRects().length`);
    await waitFor(() => shown('results-search-open'), 'search button');
    assert.equal(await shown('results-search'), false);
    await evaluate(`byId('results-search-open').click(); 0`);
    assert.deepEqual([await shown('results-search'), await shown('results-scope'), await evaluate('document.activeElement.id')], [true, false, 'results-search']);
    await evaluate(`byId('results-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); 0`);
    assert.deepEqual([await shown('results-search-open'), await shown('results-scope'), await evaluate('document.activeElement.id')], [true, true, 'results-search-open']);
    await shot('zz-2-results-320');

    // U08: 노트 단추는 열린 노트로 간다. 새로 늘리지 않는다.
    await evaluate(`document.querySelector('#side-next [data-act=note]').click(); 0`);
    const notes = () => evaluate(`allWorkAreaTabs().filter(tab => tab.icon === 'note').length`);
    await waitFor(async () => (await notes()) >= 1, 'note');
    const count = await notes();
    await evaluate(`activateWorkAreaTab(panes.get(${id}).tab); document.querySelector('#side-next [data-act=note]').click(); 0`);
    await waitFor(() => evaluate(`workAreaFor().current.icon === 'note'`), 'back to the note');
    assert.equal(await notes(), count);

    // U26: 시작 창을 닫으면 연 단추로 초점이 돌아온다.
    await evaluate(`byId('nav-new-terminal').focus(); byId('nav-new-terminal').click(); 0`);
    await evaluate(`document.getElementById('start-dialog').close(); 0`);
    assert.equal(await evaluate('document.activeElement.id'), 'nav-new-terminal');
  } finally {
    await evaluate(`(async () => { document.getElementById('start-dialog')?.close(); liveRuns.delete('detail-run'); const p = [...panes.values()].find(pane => pane.runId === 'detail-run'); if (p) { p.launcher = 'shell'; p.runId = undefined; p.hookState = undefined; p.agentState = undefined; p.agentName = undefined; }
      for (const tab of allWorkAreaTabs().filter(tab => tab.icon === 'note')) removeWorkAreaTab(tab);
      for (const tab of [...tabs.values()].filter(tab => !${JSON.stringify(before)}.includes(tab.id))) await closeTab(tab, { confirm: false });
      const width = ${JSON.stringify(saved)}; if (width === null) localStorage.removeItem('hermit-next-width-right'); else localStorage.setItem('hermit-next-width-right', width);
      document.documentElement.style.removeProperty('--results-custom'); document.documentElement.style.removeProperty('--caption-w'); hermitUi.set(${JSON.stringify(was)}); return 0; })()`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
