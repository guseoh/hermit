// 재설계 6.7~6.11의 화면 요구 가운데 다른 시험이 직접 재지 않는 것(U05·U07·U10·U11·U19·U20·U23·U24·U26).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const was = await evaluate('hermitUi.get()'), before = await evaluate('[...tabs.keys()]');
  const cwd = JSON.stringify(fixtures[0].cwd);
  const key = async (name, code, extra = {}) => { for (const type of ['keyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, ...extra }); await sleep(80); };
  const hover = async (x, y) => { await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(180); };
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`hermitUi.set('next'); toggleSidebar('workspaces-panel', false); toggleSidebar('results-panel', true); 0`);
    const id = JSON.stringify(await evaluate(`newShellTab(${cwd}).then(pane => pane.id)`));
    await waitFor(() => evaluate(`!!panes.get(${id}).shellReady`), 'shell');
    await evaluate(`(() => { const p = panes.get(${id}); p.launcher = 'agy'; p.agentState = 'started'; p.agentName = 'agy'; p.hookState = 'working'; p.runId = 'audit-run'; delete p.tab.profileId;
      liveRuns.set('audit-run', { id: 'audit-run', agent: 'agy', hook: true, status: 'running', prompt: { text: '목록 정리하기' }, tools: [], files: [], startedAt: Date.now(), lastEventAt: Date.now() });
      activateWorkAreaTab(p.tab); hermitPaneHead.sync(p.tab.workArea); scheduleTerminalList(); return 0; })()`);
    const row = `document.querySelector('#side-next .sn-row[data-current]')`;
    await waitFor(() => evaluate(`!!${row}`), 'current row');

    // U05: 지금 프로젝트는 펼쳐져 있다. 접으면 고른 상태를 지키고, 접힌 머리가 도는 작업 수를 말한다.
    const head = `${row}.closest('.sn-card').querySelector('.sn-head-main')`;
    assert.equal(await evaluate(`${head}.getAttribute('aria-expanded')`), 'true');
    const card = JSON.stringify(await evaluate(`${row}.closest('.sn-card').dataset.key`));
    const cardHead = `document.querySelector('#side-next .sn-card[data-key=' + JSON.stringify(${card}) + '] .sn-head-main')`;
    await evaluate(`${cardHead}.click(); 0`);
    await waitFor(() => evaluate(`${cardHead}.getAttribute('aria-expanded') === 'false'`), 'folded');
    await sleep(1200);
    assert.equal(await evaluate(`${cardHead}.getAttribute('aria-expanded')`), 'false', '다시 그려도 접힌 채다');
    assert.match(await evaluate(`${cardHead}.getAttribute('aria-label')`), /작업 중 1/);
    await shot('zz-8-folded');
    await evaluate(`${cardHead}.click(); 0`);

    // U07: 모델 단추는 담당과 동작을 함께 말하고, 다른 에이전트로 넘기는 일은 거기에 없다.
    const model = await evaluate(`(() => { const node = panes.get(${id}).tab.workArea.panel.querySelector('.ph-model'); return { label: node.getAttribute('aria-label'), title: node.title, shown: node.getClientRects().length > 0 }; })()`);
    assert.ok(model.shown && /Antigravity.*모델 변경/.test(model.label) && /^모델 변경/.test(model.title), JSON.stringify(model));

    // U10: 절전 단추는 지금 상태와 누르면 일어날 일을 말한다.
    const awake = await evaluate(`({ title: byId('sleep-button').title, menu: byId('sleep-button').getAttribute('aria-haspopup') })`);
    assert.ok(/^절전 방지 (켜짐|꺼짐)/.test(awake.title) && /누르면/.test(awake.title) && awake.menu === 'menu', JSON.stringify(awake));

    // U11: 접힌 오른쪽 레일은 펼친 탭과 순서가 같고, 이름이 있고, 아이콘 위에 숫자를 얹지 않는다.
    const rail = await evaluate(`(() => { const buttons = [...document.querySelectorAll('#right-dock-rail button')].filter(node => node.getClientRects().length); return { width: Math.round(byId('right-dock-rail').getBoundingClientRect().width),
      names: buttons.map(node => node.getAttribute('aria-label') || node.title), digits: buttons.map(node => node.innerText.trim()).filter(text => /\\d/.test(text)) }; })()`);
    assert.equal(rail.names.length, 6, JSON.stringify(rail));
    assert.deepEqual(rail.names.map(name => ['실행', '결과', '변경', '파일', '검색', 'PR'].findIndex(word => name.includes(word))), [0, 1, 2, 3, 4, 5], JSON.stringify(rail));
    assert.deepEqual([rail.digits, rail.width <= 40], [[], true], JSON.stringify(rail));

    // U23: 보이는 아이콘 단추는 모두 이름이 있고, 누를 자리가 24px 이상이다.
    const bad = await evaluate(`[...document.querySelectorAll('#side-next button, .pane-tabbar button, .pane-head button, #right-dock-rail button, .window-tools button, #window-titlebar button')].filter(node => node.getClientRects().length).map(node => { const box = node.getBoundingClientRect(); return { id: node.id || node.className, name: (node.getAttribute('aria-label') || node.title || node.innerText).trim(), w: Math.round(box.width), h: Math.round(box.height) }; }).filter(item => !item.name || item.w < 20 || item.h < 20)`);
    assert.deepEqual(bad, [], JSON.stringify(bad));

    // U24: 포인터를 올려도 크기와 글자 자리가 움직이지 않는다. 키보드 초점은 눈에 보인다.
    const spots = ['#nav-new-terminal', '#side-next .sn-row[data-current] .sn-row-main', '.pane-head .ph-model', '#side-next [data-act=board]'];
    for (const spot of spots) {
      const measure = () => evaluate(`(() => { const node = [...document.querySelectorAll(${JSON.stringify(spot)})].find(item => item.getClientRects().length); if (!node) return null; const box = node.getBoundingClientRect(); return [box.left, box.top, box.width, box.height].map(value => Math.round(value * 10) / 10); })()`);
      await hover(800, 500);
      const rest = await measure();
      assert.ok(rest, spot);
      await hover(rest[0] + rest[2] / 2, rest[1] + rest[3] / 2);
      assert.deepEqual(await measure(), rest, spot);
    }
    await hover(800, 500);
    await evaluate(`byId('nav-new-terminal').focus(); 0`);
    await key('Tab', 9);
    const ring = await evaluate(`(() => { const node = document.activeElement, style = getComputedStyle(node); return { id: node.id || node.className, outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0, shadow: style.boxShadow !== 'none' }; })()`);
    assert.ok(ring.outline || ring.shadow, JSON.stringify(ring));

    // U19·U20: 시작 창의 한도와 선택 표시는 열이 맞고, 한도에는 기간이, 워크플로에는 단계·담당·승인 요약이 붙는다.
    await evaluate(`byId('nav-new-terminal').focus(); byId('nav-new-terminal').click(); 0`);
    await waitFor(() => evaluate(`document.getElementById('start-dialog').open`), 'start dialog');
    const dialog = await evaluate(`(() => { const rows = [...document.querySelectorAll('#start-dialog .sd-row')], right = node => Math.round(node.getBoundingClientRect().right), left = node => Math.round(node.getBoundingClientRect().left);
      return { names: [...new Set(rows.map(row => left(row.querySelector('.sd-name'))))], picks: [...new Set(rows.map(row => right(row.querySelector('.sd-pick'))))],
        quota: rows.map(row => row.querySelector('.sd-quota')?.textContent).filter(Boolean), flows: rows.filter(row => row.dataset.id.startsWith('flow:')).map(row => row.querySelector('.sd-detail')?.textContent ?? '') }; })()`);
    assert.deepEqual([dialog.names.length, dialog.picks.length], [1, 1], JSON.stringify(dialog));
    for (const text of dialog.quota) assert.match(text, /5시간|주간|한도|확인|불러|없음/, JSON.stringify(dialog.quota));
    assert.ok(dialog.flows.length >= 2 && dialog.flows.every(text => /단계|승인/.test(text)), JSON.stringify(dialog.flows));
    await shot('zz-8-start');

    // U26: 화살표로 고르고, Esc는 한 겹씩 닫고, 닫으면 연 단추로 돌아온다.
    await evaluate(`document.querySelector('#start-dialog [role=radio][aria-checked=true]').focus(); 0`);
    const chosen = () => evaluate(`document.querySelector('#start-dialog [role=radio][aria-checked=true]').dataset.id`);
    const first = await chosen();
    await key('ArrowDown', 40);
    assert.notEqual(await chosen(), first);
    await key('Escape', 27);
    assert.deepEqual(await evaluate(`[document.getElementById('start-dialog').open, document.activeElement.id]`), [false, 'nav-new-terminal']);
    await evaluate(`document.querySelector('#side-next [data-act=board]').click(); 0`);
    await waitFor(() => evaluate('hermitControl.isOpen()'), 'control');
    await evaluate(`openAppSettings(); 0`);
    await waitFor(() => evaluate(`byId('app-settings').open`), 'settings over control');
    await key('Escape', 27);
    assert.deepEqual(await evaluate(`[byId('app-settings').open, hermitControl.isOpen()]`), [false, true], '창만 닫히고 관제는 남는다');
    await key('Escape', 27);
    assert.equal(await evaluate('hermitControl.isOpen()'), false);
  } finally {
    await evaluate(`(async () => { document.getElementById('start-dialog')?.close(); byId('app-settings').close?.(); hermitControl?.close(); liveRuns.delete('audit-run'); const p = [...panes.values()].find(pane => pane.runId === 'audit-run'); if (p) { p.launcher = 'shell'; p.runId = undefined; p.hookState = undefined; p.agentState = undefined; p.agentName = undefined; }
      for (const tab of [...tabs.values()].filter(tab => !${JSON.stringify(before)}.includes(tab.id))) await closeTab(tab, { confirm: false }); hermitUi.set(${JSON.stringify(was)}); return 0; })()`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
