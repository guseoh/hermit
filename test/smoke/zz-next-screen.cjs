// 새 화면(P2) 끝에서 끝까지: 틀·왼쪽 목록·패널 머리·오른쪽 실행 탭·메뉴·칸 이동·좁은 창, 그리고 이전 화면으로 돌아가기.
// 가장 중요한 약속: 상태가 바뀌어도 터미널 줄 수가 바뀌지 않는다(예전에는 진행 띠와 승인 바가 줄을 빼앗았다).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures, path }) => {
  const id = JSON.stringify(fixtures[1].id);
  const pane = 'sessionTabs.get(' + id + ').activePane';
  const runId = '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d';
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const was = await evaluate('hermitUi.get()');
  // 예전 에이전트 실행 줄을 켜 둔 사람도 새 화면에서는 줄을 빼앗기지 않는다.
  const strip = await evaluate('hermitAgentStrip.isEnabled()');
  const mark = text => evaluate(`new Promise(resolve => ${pane}.terminal.write("\\x1b]777;workbench-agent;${text}\\x07", resolve)).then(() => true)`);
  // 작업 중·승인 대기는 실제 훅으로 만든다.
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1').replace(/'/g, "''").replace(/\\/g, '\\\\');
  const runHook = event => evaluate(`api.input(${pane}.id, "$env:HERMIT_RUN_ID='${runId}'; & '${hook}' ${event}\\r").then(() => true)`);
  try {
    await size(1440, 900);
    await evaluate(`openTaskSession(tasks.find(t => t.id === ${id})).then(() => true)`);
    await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'session at prompt');
    // 옆 패널은 나란한 칸 수로 정해진다(재설계 6.1). 앞 시나리오가 나눠 둔 칸을 한 칸으로 모으고 잰다.
    const columns = await evaluate(`(() => { const before = leaves().length; for (const leaf of leaves().slice(1)) for (const tab of [...leaf.workArea.tabs]) moveWorkAreaTab(tab, leaves()[0]); return before; })()`);
    await evaluate('hermitAgentStrip.setEnabled(true); hermitUi.set("next"); setReview("execution"); activateWorkAreaTab(' + pane + '.tab); 0');
    await sleep(500);

    // 틀: 왼쪽 목록과 패널 머리가 보이고, 예전 목록과 도구 줄은 숨는다.
    const frame = await evaluate(`(() => { const seen = el => Boolean(el?.getClientRects().length); const top = document.getElementById('results-panel').getBoundingClientRect().top;
      return { side: seen(document.getElementById('side-next')), old: seen(document.getElementById('terminal-rows')), left: document.body.dataset.left,
        heads: [...document.querySelectorAll('.pane-head')].filter(seen).map(el => Math.round(el.getBoundingClientRect().height)),
        body: Math.round(document.getElementById('progress-view').getBoundingClientRect().top - top) }; })()`);
    assert.equal(frame.side, true, JSON.stringify({ ...frame, columns, now: await evaluate('panelColumns()') }));
    assert.equal(frame.old, false);
    assert.equal(frame.left, 'open');
    assert.ok(frame.heads.length && frame.heads.every(height => height === 32), JSON.stringify(frame));
    assert.ok(frame.body <= 72, '오른쪽 본문은 72px 안에서 시작한다: ' + frame.body);

    // 상태가 바뀌어도 줄 수는 그대로.
    const rows = () => evaluate(pane + '.terminal.rows');
    const kind = () => evaluate(`${pane}.tab.workArea.panel.querySelector('.pane-head').dataset.kind`);
    // 어긋나면 무엇이 높이를 바꿨는지 함께 남긴다.
    const layout = () => evaluate(`(() => { const p = ${pane}, panel = p.tab.workArea.panel; const h = el => Math.round(el.getBoundingClientRect().height);
      return JSON.stringify({ rows: p.terminal.rows, font: p.terminal.options.fontSize, panel: h(panel), section: h(p.section), xterm: h(p.terminal.element), kids: [...p.section.children, ...panel.children].filter(el => el.getClientRects().length).map(el => el.className + ':' + h(el)) }); })()`);
    const steady = async label => assert.equal(await rows(), before, label + ' ' + first + ' → ' + await layout());
    // 창 크기와 화면 구성을 막 바꿨으므로, 줄 수가 1초 동안 그대로인 뒤에 기준을 잡는다.
    let same = 0, last = await rows();
    await waitFor(async () => { const now = await rows(); same = now === last ? same + 1 : 0; last = now; return same >= 5; }, 'rows settled');
    const first = await layout();
    const before = await rows();
    await mark('started;claude;' + runId);
    await waitFor(async () => (await kind()) === 'starting' || (await kind()) === 'idle', 'agent in head');
    await runHook('claude-prompt');
    await waitFor(async () => (await kind()) === 'working', 'working head');
    await steady('작업 중 줄 수');
    await runHook('claude-notification');
    await waitFor(async () => ['approval', 'input'].includes(await kind()), 'waiting head');
    await steady('승인 대기 줄 수');
    await waitFor(() => evaluate(`!!document.querySelector('.sn-need')?.getClientRects().length && document.getElementById('status-attention').getClientRects().length > 0`), 'need box and status badge');
    assert.equal(await evaluate(`Boolean(document.querySelector('.approval-dock')?.getClientRects().length)`), false, '위쪽 승인 바는 뜨지 않는다');
    await shot('zz-next-waiting');
    await runHook('claude-prompt');
    await waitFor(() => evaluate(`![...document.querySelectorAll('.sn-need-row')].some(row => row.innerText.includes(${JSON.stringify(fixtures[1].name)}))`), 'need row gone');
    await steady('답한 뒤 줄 수');

    // 메뉴: 1차 12개까지, 예전 메뉴의 일은 하위 목록까지 합쳐 모두 있다.
    const menu = await evaluate(`(() => { const area = ${pane}.tab.workArea; showWorkspacePanelMenu(area.panel, area.panel.querySelector('.pane-head'));
      const root = document.querySelector('.context-menu'); const names = nodes => [...nodes].filter(n => n.tagName === 'BUTTON').map(n => n.firstChild.textContent);
      const result = { first: names(root.children), all: names(root.querySelectorAll('button')) }; root.hidePopover(); return result; })()`);
    assert.ok(menu.first.length <= 12, JSON.stringify(menu.first));
    for (const name of ['현재 화면', '선택 영역', '마지막 명령 출력', '전체 선택', '결과 보기', '최근 화면 미리보기', '출력 지우기', '다른 에이전트로 이어받기…', '작업 폴더 검색', '열린 탭 검색',
      '오른쪽으로 분할', '아래로 분할', '2열', '2×2', '이 패널 최대화', '파이프라인 시작…', '실행 목록 열기', '웹 미리보기 탭', '이 패널의 탭 모두', '모든 패널의 탭 모두', '현재 배치 저장', '저장된 배치 열기…'])
      assert.ok(menu.all.includes(name), name + ' in ' + JSON.stringify(menu.all));

    // 칸 이동(D6): 터미널에 포커스가 있어도 옆 칸으로 간다.
    await evaluate(`splitArea(${pane}.tab.workArea, 'right').then(() => true)`);
    await waitFor(() => evaluate('leaves().length >= 2'), 'split');
    const right = await evaluate('leaves().indexOf(workAreaFor().panel)');
    const arrow = async key => { for (const type of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39, modifiers: 3 }); };
    await arrow('ArrowLeft');
    await waitFor(async () => (await evaluate('leaves().indexOf(workAreaFor().panel)')) !== right, 'moved left');
    await arrow('ArrowRight');
    await waitFor(async () => (await evaluate('leaves().indexOf(workAreaFor().panel)')) === right, 'moved back');

    // 좁은 창: 왼쪽은 좁은 줄로, 더 좁으면 숨고, 넓히면 돌아온다.
    for (const [width, height, left] of [[1000, 700, 'rail'], [700, 600, 'hidden'], [1440, 900, 'open']]) {
      await size(width, height);
      await waitFor(async () => (await evaluate('document.body.dataset.left')) === left, width + 'px → ' + left);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, width + 'px 가로 넘침 없음');
    }
    await shot('zz-next-wide');

    // 새 화면에 없는 것의 설정은 숨고, 이전 화면에서는 다시 보인다.
    const settingRows = () => evaluate(`(() => { const names = ['둘째 줄', '활동 스파크라인', '에이전트 실행 줄 보이기', '진행 표시 강하게', '패널 머리'];
      return [...document.querySelectorAll('.settings-hub-row')].filter(row => names.includes(row.querySelector('strong')?.textContent)).map(row => getComputedStyle(row).display === 'none'); })()`);
    const hiddenRows = await settingRows();
    assert.ok(hiddenRows.length >= 5 && hiddenRows.every(Boolean), JSON.stringify(hiddenRows));

    // 이전 화면으로 돌아가면 예전 자리가 그대로 보인다.
    await evaluate('hermitUi.set("classic"); 0');
    await waitFor(() => evaluate(`Boolean(document.querySelector('#terminal-rows .terminal-row')?.getClientRects().length) && !document.getElementById('side-next')?.getClientRects().length && ![...document.querySelectorAll('.pane-head')].some(el => el.getClientRects().length)`), 'classic screen back');
    assert.ok((await settingRows()).every(hidden => !hidden));
  } finally {
    await mark('returned;0').catch(() => {});
    await evaluate(`hermitAgentStrip.setEnabled(${strip}); hermitUi.set(${JSON.stringify(was)}); 0`);
    await command('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
};
