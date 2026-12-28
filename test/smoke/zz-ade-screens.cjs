// P3 화면: 관제·기록·설정 나누기·할 일·템플릿이 열리고, 창 크기 다섯 가지에서 넘치거나 가리지 않는다(설계 H-13).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const id = JSON.stringify(fixtures[1].id);
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const seen = selector => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
  try {
    await size(1440, 900);
    await evaluate(`openTaskSession(tasks.find(t => t.id === ${id})).then(() => true)`);
    // 앞 시험의 분할 수에 따라 목록이 레일로 바뀌므로 프로젝트 보기를 직접 연다.
    await evaluate(`(() => {
      for (const leaf of leaves().slice(1)) for (const tab of [...leaf.workArea.tabs]) moveWorkAreaTab(tab, leaves()[0]);
      hermitSidePanel.setView('project');
      toggleSidebar('workspaces-panel', false);
      return true;
    })()`);
    await waitFor(() => seen('#side-next .sn-card'), 'side cards');

    // 관제: 보기 둘이 모두 그려진다. 탭을 쓰지 않고 겹쳐 연다(v3 6.3).
    for (const view of ['flow', 'runs']) {
      await evaluate(`hermitControl.open({ view: '${view}' }); 0`);
      await waitFor(async () => (await evaluate('hermitControl.view()')) === view, 'control ' + view);
    }
    assert.deepEqual(await evaluate('[allWorkAreaTabs().filter(tab => tab.controlView).length, document.querySelectorAll("#control-overlay").length]'), [0, 1]);
    await evaluate(`hermitControl.open({ view: 'flow' }); 0`);
    await sleep(300);
    await shot('zz-ade-control');

    // 기록: 알림은 대화상자가 아니라 이 화면의 한 종류다.
    await evaluate('hermitRecords.open({ kind: "notice" }); 0');
    await waitFor(() => evaluate('Boolean(hermitRecords.view)'), 'records view');
    assert.equal(await evaluate('Boolean(document.querySelector("dialog[open]"))'), false);
    await waitFor(() => seen('.rc-chip'), '기록 필터');
    assert.ok(await evaluate("document.querySelector('.rc-chip').getBoundingClientRect().height >= 24"));
    await shot('zz-ade-records');

    // 설정: 화면마다 카드가 한 번씩 나오고 한 화면은 1,500px을 넘지 않는다.
    await evaluate('openAppSettings(); 0');
    await waitFor(() => seen('#app-settings .settings-page-tab'), 'settings pages');
    const pages = await evaluate('hermitSettingsHub.pages');
    for (const page of pages) {
      await evaluate(`hermitSettingsHub.selectPage(${JSON.stringify(page)}); 0`);
      // 지침처럼 파일을 읽고 그리는 화면이 있어 내용이 나올 때까지 기다린다.
      const measure = () => evaluate(`(() => { const cards = [...document.querySelectorAll('#app-settings .settings-hub-card, #app-settings .app-settings-group, #app-settings .settings-hub-section-head, #app-settings .settings-hub-split')].filter(card => card.getClientRects().length);
        const box = cards.length ? [Math.min(...cards.map(card => card.getBoundingClientRect().top)), Math.max(...cards.map(card => card.getBoundingClientRect().bottom))] : [0, 0];
        return { cards: cards.length, height: Math.round(box[1] - box[0]) }; })()`);
      await waitFor(async () => (await measure()).cards > 0, page + ' 화면의 카드');
      const view = await measure();
      assert.ok(view.height <= 1500, page + ': ' + view.height + 'px');
    }
    await shot('zz-ade-settings');
    await evaluate('document.getElementById("app-settings").close?.(); 0');

    // 할 일을 적으면 왼쪽 카드에 나오고, 새 세션 메뉴에는 템플릿이 셸과 따로 나온다.
    await evaluate(`(() => { hermitTodos.edit(null, tasks.find(t => t.id === ${id}).cwd); const form = document.querySelector('.td-form'); form.querySelector('input').value = '할 일 시험'; form.querySelector('.primary').click(); return true; })()`);
    await waitFor(() => evaluate(`[...document.querySelectorAll('.sn-todo')].some(node => node.innerText.includes('할 일 시험'))`), 'todo row');
    await evaluate(`hermitProfiles.save({ name: '시험 템플릿', launcher: 'claude', prompt: '먼저 테스트.\\n\\n{할 일}' }); byId('nav-new-terminal').click(); 0`);
    // 새 작업 창에서는 템플릿과 할 일이 워크플로 묶음에 나오고 셸에는 섞이지 않는다.
    await waitFor(() => seen('#start-dialog'), 'start dialog');
    assert.match(await evaluate(`document.querySelector('#start-dialog [data-group=flows]').innerText`), /시험 템플릿[\s\S]*할 일 적어 두기/);
    assert.equal(await evaluate(`document.querySelector('#start-dialog [data-group=shells]').innerText.includes('시험 템플릿')`), false);
    await evaluate(`document.getElementById('start-dialog').close(); document.querySelector('.sn-todo').click(); 0`);
    await waitFor(() => seen('.context-menu'), 'todo menu');
    const first = await evaluate(`[...document.querySelector('.context-menu').children].filter(node => node.tagName === 'BUTTON').map(node => node.innerText)`);
    assert.ok(first.length <= 12, JSON.stringify(first));
    await evaluate(`[...document.querySelectorAll('.context-menu button')].find(node => node.innerText.includes('시험 템플릿')).click(); 0`);
    await waitFor(() => seen('.td-form textarea'), 'start dialog');
    assert.equal(await evaluate(`document.querySelector('.td-form textarea').value`), '먼저 테스트.\n\n할 일 시험');
    await evaluate('toolsDialog.close(); 0');

    // 창 크기 다섯 가지: 가로로 넘치지 않고, 보이는 단추와 탭이 창 밖으로 나가지 않는다.
    await evaluate(`hermitControl.open({ view: 'flow' }); 0`);
    for (const [width, height] of [[1920, 1080], [1366, 768], [1000, 700], [640, 640], [360, 320]]) {
      await size(width, height);
      await sleep(500);
      const out = await evaluate(`(() => { const lost = [...document.querySelectorAll('.pane-head button, #side-next button, .control button')].filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
        .filter(node => { const box = node.getBoundingClientRect(); if (box.right <= innerWidth + 1 && box.left >= -1) return false; for (let up = node.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up !== document.body && up !== document.documentElement) return false; return true; });
        return { wide: document.documentElement.scrollWidth - innerWidth, lost: lost.map(node => node.className + ':' + node.innerText.slice(0, 20)) }; })()`);
      assert.ok(out.wide <= 0, width + '×' + height + ' 가로 넘침 ' + out.wide);
      assert.deepEqual(out.lost, [], width + '×' + height);
    }
    await shot('zz-ade-small');
  } finally {
    await evaluate(`(() => { hermitTodos.list().filter(todo => todo.title === '할 일 시험').forEach(todo => hermitTodos.remove(todo)); hermitProfiles.list().filter(profile => profile.name === '시험 템플릿').forEach(profile => hermitProfiles.remove(profile.id));
      hermitControl.close(); return true; })()`).catch(() => {});
    await command('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
};
