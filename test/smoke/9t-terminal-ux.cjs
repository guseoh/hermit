// 재분석 V2 Phase 2(터미널 UI/UX): 6개 분할에서 실패 터미널 찾아가기(다음 실패·읽음 동기화), 상태 거르기, 목록 부분 갱신,
// 목록 키보드 이동, 배치 되돌리기(PTY 그대로), 결과 복사(명령·출력·전체)·실패 범위, 붙여넣기 대상 표시, 125%·150% 배율.
module.exports = async ({ ui, evaluate, command, waitFor, sleep, shot, assert }) => {
  const created = await evaluate(`(async () => {
    const before = new Set(panes.keys());
    for (let guard = 0; leaves().length < 6 && guard < 8; guard++) await splitArea(leaves()[guard % leaves().length].workArea, guard % 2 ? 'down' : 'right');
    return [...panes.keys()].filter(id => !before.has(id));
  })()`);
  assert.ok(await evaluate('leaves().length') >= 6, '분할이 6개 이상');
  assert.ok(created.length >= 4, '새 셸이 넷 이상: ' + created.length);
  const pane = id => `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${JSON.stringify(created)}.every(id => panes.get(id)?.prompt)`), 'new shells ready', 30000);
  const leafOf = id => `leaves().indexOf(${pane(id)}.tab.workArea.panel)`;
  const [base, ok, failA, , failB] = created.length >= 5 ? created : [...created, created.at(-1)];

  let scaled = false;
  try {
    // 1) 서로 다른 분할의 셸 둘에서 명령을 실패시킨다(지금 터미널은 다른 곳).
    await evaluate(`(() => { const p = ${pane(base)}; activateWorkAreaTab(p.tab); selectPane(p, true); return true; })()`);
    for (const id of [failA, failB]) await evaluate(`api.input(${JSON.stringify(id)}, "cmd /c exit 3\\r").then(() => true)`);
    await waitFor(() => evaluate(`[${JSON.stringify(failA)}, ${JSON.stringify(failB)}].every(id => panes.get(id).lastResult?.ok === false)`), 'two failures recorded', 20000);
    assert.notEqual(await evaluate(leafOf(failA)), await evaluate(leafOf(failB)), '실패 둘은 다른 분할에 있다');
    await evaluate('tasksSidebar(); 0');

    // 2) 상태 거르기: 실패만 보면 줄이 모두 실패이고 둘이 들어 있다. 칩 개수도 맞다.
    // 새 화면은 거르기 칩 대신 '상태' 보기의 묶음으로 나눠 본다.
    const failedGroup = '#side-next .sn-card[data-key="state:failed"]';
    if (ui.next) { await evaluate('document.querySelector("#side-next .sn-seg [data-view=status]").click(); 0'); await waitFor(() => evaluate(`!!document.querySelector('${failedGroup}')`), '실패 묶음'); }
    else await evaluate('setTerminalStateFilter("failed"); 0');
    const failedRows = await evaluate(`[...document.querySelectorAll('${ui.next ? failedGroup : '#terminal-rows'} [data-terminal-row]')].map(row => [row.dataset.terminalRow, row.dataset.state])`);
    assert.ok(failedRows.every(([, state]) => state === 'failed'), JSON.stringify(failedRows));
    for (const id of [failA, failB]) assert.ok(failedRows.some(([row]) => row === id), id + ' in failed filter');
    assert.equal(await evaluate(ui.next ? `Number(document.querySelector('${failedGroup} .sn-title').textContent.match(/\\d+/)?.[0])` : 'Number(document.querySelector("#terminal-state-filter [data-filter=failed] .state-chip-count").textContent)'), failedRows.length);
    assert.equal(await evaluate(`document.querySelector('${ui.next ? '#side-next .sn-seg [data-view=status]' : '#terminal-state-filter [data-filter=failed]'}').getAttribute("aria-pressed")`), 'true');
    await shot('9t-filter-failed');
    if (ui.next) { await evaluate('document.querySelector("#side-next .sn-seg [data-view=project]").click(); 0'); await waitFor(() => evaluate('!document.querySelector("#side-next .sn-card[data-key^=state]")'), '프로젝트 보기'); }
    else await evaluate('setTerminalStateFilter("all"); 0');

    // 3) 다음 실패(Ctrl+Shift+J): 분할 어디에 있든 찾아가고, 보면 '봄'이 되어 목록·탭 기호가 같이 바뀐다.
    const visited = [];
    for (let i = 0; i < 12 && !(visited.includes(failA) && visited.includes(failB)); i++) {
      const id = await evaluate('focusNextAttention(1)');
      if (!id) break;
      visited.push(id);
      assert.equal(await evaluate('currentPane()?.id'), id, '찾아간 터미널이 지금 터미널');
      assert.equal(await evaluate(`${pane(id)}.tab.workArea.panel.dataset.focused`), 'true', '그 분할이 활성');
      await evaluate('tasksSidebar(); 0');
      assert.equal(await evaluate(`${ui.row(id)}?.dataset.current`), 'true', '목록 줄도 지금 터미널');
    }
    assert.ok(visited.includes(failA) && visited.includes(failB), '두 실패를 모두 찾아간다: ' + JSON.stringify(visited));
    await ui.showAll();
    for (const id of [failA, failB]) {
      assert.equal(await evaluate(`${pane(id)}.lastResult.seen`), true, '본 실패는 봄으로');
      assert.match(await evaluate(`${ui.row(id)}?.dataset.state ?? '줄 없음'`), /^(idle|done|working)$/);
    }

    // 4) 목록 부분 갱신: 바뀌지 않은 줄은 같은 DOM을 쓰고, 바뀐 줄만 다시 만든다.
    await evaluate(`(() => { window.__rowOk = ${ui.row(ok)}; window.__rowBase = ${ui.row(base)}; return true; })()`);
    if (ui.next) {
      const touched = await evaluate(`(() => { tasksSidebar(); const watch = new MutationObserver(() => {}); watch.observe(${ui.listEl}, { childList: true, subtree: true }); tasksSidebar(); tasksSidebar(); const n = watch.takeRecords().length; watch.disconnect(); return n; })()`);
      assert.equal(touched, 0, '변화가 없으면 줄을 새로 만들지 않는다');
    } else {
      const stats0 = await evaluate('({ ...hermitSidebarStats })');
      await evaluate('tasksSidebar(); tasksSidebar(); 0');
      const stats1 = await evaluate('({ ...hermitSidebarStats })');
      assert.equal(stats1.built, stats0.built, '변화가 없으면 새 줄을 만들지 않는다');
      assert.ok(stats1.reused > stats0.reused);
    }
    assert.equal(await evaluate('window.__rowOk.isConnected && window.__rowBase.isConnected'), true);
    await evaluate(`(() => { ${pane(ok)}.lastResult = { ok: false, at: Date.now(), duration: 5, seen: false, command: "x" }; tasksSidebar(); return true; })()`);
    if (ui.next) assert.deepEqual(await evaluate(`[window.__rowOk.isConnected, ${ui.row(ok)}.dataset.state]`), [true, 'failed'], '새 화면은 줄을 그대로 두고 바뀐 곳만 고친다');
    else assert.equal(await evaluate('window.__rowOk.isConnected'), false, '바뀐 줄은 새로');
    assert.equal(await evaluate('window.__rowBase.isConnected'), true, '나머지는 그대로');
    await evaluate(`(() => { ${pane(ok)}.lastResult.seen = true; tasksSidebar(); return true; })()`);

    // 5) 목록 키보드: 아래·End로 줄 사이를 옮긴다.
    await ui.showLeft();
    const keyMoves = await evaluate(`(() => {
      const rows = () => [...document.querySelectorAll('${ui.next ? '#side-next .sn-list :is(.sn-row-main, .sn-head-main, .sn-fold)' : '#terminal-rows .terminal-row-main'}')].filter(node => node.offsetParent);
      const press = key => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      rows()[0].focus(); press('ArrowDown'); const second = document.activeElement === rows()[1];
      press('End'); const last = document.activeElement === rows().at(-1);
      press('Home'); const first = document.activeElement === rows()[0];
      document.activeElement.blur(); return [second, last, first, rows().length];
    })()`);
    assert.deepEqual(keyMoves.slice(0, 3), [true, true, true], JSON.stringify(keyMoves));

    // 6) 배치 되돌리기: 프리셋을 적용한 뒤 알림의 '되돌리기'로 분할 모양과 패널별 탭이 돌아온다. PTY는 그대로.
    const layout = `({ leaves: leaves().length, map: leaves().map(leaf => orderedAreaTabs(leaf.workArea).map(tab => tab.activePane?.id ?? tab.name)), panes: [...panes.keys()].sort() })`;
    const beforeLayout = await evaluate(layout);
    assert.equal(await evaluate('applyLayoutPreset("columns")'), true);
    assert.equal(await evaluate('leaves().length'), 2);
    await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("배치를") && t.querySelector(".toast-action"))'), 'layout toast with undo');
    await evaluate('[...document.querySelectorAll(".toast")].find(t => t.textContent.includes("배치를")).querySelector(".toast-action").click(); 0');
    const afterLayout = await evaluate(layout);
    assert.deepEqual(afterLayout, beforeLayout, '되돌리면 같은 배치');
    assert.ok(await evaluate('leaves().every(leaf => leaf.workArea.current && leaf.getBoundingClientRect().width > 50)'));

    // 7) 결과 복사·실패 범위: 명령만·출력만·전체(Markdown).
    const marker = 'copy-me-' + Date.now();
    await evaluate(`(() => { const p = ${pane(ok)}; activateWorkAreaTab(p.tab); selectPane(p, true); api.input(p.id, "Write-Output ${marker}\\r"); return true; })()`);
    try { await waitFor(() => evaluate(`${pane(ok)}.records?.some(r => (r.output ?? '').includes("${marker}"))`), 'result recorded', 20000); }
    catch (e) { console.log('DIAG9T-REC', await evaluate(`(()=>{const p=${pane(ok)};const b=p.terminal.buffer.active;const tail=[];for(let i=Math.max(0,b.length-12);i<b.length;i++)tail.push(b.getLine(i)?.translateToString(true));return JSON.stringify({cols:p.terminal.cols,rows:p.terminal.rows,running:p.running,atPrompt:p.atPrompt,records:(p.records??[]).slice(-3).map(r=>({c:r.command,o:r.output})),tail});})()`)); throw e; }
    const copies = await evaluate(`(() => { const r = ${pane(ok)}.records.findLast(r => (r.output ?? '').includes("${marker}"));
      return { command: resultCopyText(r, 'command'), output: resultCopyText(r, 'output'), all: resultCopyText(r, 'all') }; })()`);
    assert.match(copies.command, new RegExp('Write-Output ' + marker));
    assert.equal(copies.output.trim(), marker);
    assert.match(copies.all, /^```powershell\n/);
    assert.match(copies.all, /성공/);
    assert.match(copies.all, new RegExp('```text\\n' + marker));
    await evaluate('openReview("results"); renderResults(); 0');
    await ui.showRecords();
    await evaluate('[...document.querySelectorAll("#commands .result-row")].at(-1).querySelector(".result-copy").click(); 0');
    await waitFor(() => evaluate('document.querySelector(".context-menu")?.matches(":popover-open")'), 'copy menu');
    const menu = await evaluate('[...document.querySelectorAll(".context-menu button")].map(b => b.textContent)');
    for (const label of ['명령 복사', '출력 복사', '전체 복사 (명령·상태·출력)']) assert.ok(menu.includes(label), label);
    await evaluate('[...document.querySelectorAll(".context-menu button")].find(b => b.textContent === "출력 복사").click(); 0');
    await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("출력을 복사했습니다"))'), 'copied toast');
    // 실패 범위: 실패한 결과만.
    await evaluate(`(() => { const p = ${pane(failA)}; activateWorkAreaTab(p.tab); selectPane(p, true); byId("results-scope").value = "failed"; renderResults(); return true; })()`);
    const statuses = await evaluate('[...document.querySelectorAll("#commands .result-row")].map(row => row.dataset.status)');
    assert.ok(statuses.length >= 1 && statuses.every(status => status === 'failed'), JSON.stringify(statuses));
    await evaluate('byId("results-scope").value = "session"; renderResults(); 0');

    // 8) 붙여넣기 대상 표시: 단추에 지금 붙여 넣을 터미널 이름이 보인다.
    await evaluate(`(() => { const p = ${pane(ok)}; activateWorkAreaTab(p.tab); selectPane(p, true); window.ptyBridge.refreshTargetLabels(); return true; })()`);
    const target = await evaluate('({ shown: byId("attach-terminal-results").querySelector(".paste-target").textContent, name: window.ptyBridge.targetName(window.ptyBridge.activePane()), id: byId("attach-terminal-results").dataset.targetPane })');
    assert.equal(target.id, ok);
    assert.equal(target.shown, ' → ' + target.name);
    assert.ok(target.name.length > 0);

    // 9) 125%·150% 배율: 1280×850 화면을 125%·150%로 쓰면 창의 CSS 크기가 1024×680·853×567이 된다. 그 크기를 흉내 내
    //    가로로 넘치지 않고 상태 칩·상태바가 보이는지 본다. 제목 표시줄 너비(env(titlebar-area-width))는 흉내에 따라오지 않으므로
    //    실제처럼 "창 너비 − 창 단추 영역"으로 맞춰 둔다.
    const controls = await evaluate('Math.round(innerWidth - byId("window-bar").getBoundingClientRect().width)');
    scaled = true;
    for (const [scale, width, height] of [[1.25, 1024, 680], [1.5, 853, 567]]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      await evaluate(`(() => { byId("window-bar").style.width = (innerWidth - ${controls}) + "px"; return true; })()`);
      await sleep(500);
      const fit = await evaluate(`(() => {
        const over = el => el ? Math.max(0, el.scrollWidth - el.clientWidth) : 0;
        const panel = byId("workspaces-panel"), filterHost = byId("terminal-state-filter");
        const chips = !filterHost || filterHost.hidden ? [] : [...filterHost.querySelectorAll(".state-chip")].filter(c => !c.hidden);
        const panelRect = panel.getBoundingClientRect();
        return { page: Math.max(0, document.documentElement.scrollWidth - innerWidth), statusbar: over(byId("agent-usage")),
          chipsInside: panel.hidden || panelRect.width < 40 || chips.every(chip => { const r = chip.getBoundingClientRect(); return r.width > 0 && r.right <= panelRect.right + 1; }),
          rowsOver: over(${ui.listEl}), oneLine: (() => { const tops = chips.map(el => Math.round(el.getBoundingClientRect().top)); return new Set(tops).size <= 1; })(), leaves: leaves().filter(leaf => leaf.getBoundingClientRect().width > 0).length };
      })()`);
      assert.equal(fit.page, 0, scale + ' 배율에서 페이지가 가로로 넘친다');
      assert.equal(fit.statusbar, 0, scale + ' 상태바 넘침');
      assert.equal(fit.rowsOver, 0, scale + ' 목록 넘침');
      assert.ok(fit.chipsInside, scale + ' 상태 칩이 패널 밖');
      assert.ok(fit.oneLine, scale + ' 상태 칩 줄이 두 줄로 넘어간다');
      await shot('9t-scale-' + Math.round(scale * 100));
    }
  } finally {
    if (scaled) {
      await command('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await evaluate('(() => { byId("window-bar").style.width = ""; return true; })()').catch(() => {});
    }
    await evaluate(`(async () => { setTerminalStateFilter("all"); localStorage.removeItem("hermit-terminal-state-filter-v1");
      for (const id of ${JSON.stringify(created)}) { const p = panes.get(id); if (p) await closePane(p, { confirm: false }).catch(() => {}); }
      return true; })()`).catch(() => {});
    await sleep(300);
  }
  // 분할 패널의 마지막 탭을 닫아 패널이 떨어져도 포커스는 남은 패널로 간다(닫힌 탭을 다시 골라 닫힌 아래 서랍으로 가던 회귀).
  const after = JSON.parse(await evaluate(`JSON.stringify({ focused: leaves().filter(leaf => leaf.dataset.focused === "true").length, docked: focusedPanel === terminalDock && byId("floating-terminal").hidden, stale: !!active && !tabs.has(active.id) })`));
  assert.deepEqual(after, { focused: 1, docked: false, stale: false }, "분할을 닫은 뒤 포커스 패널: " + JSON.stringify(after));
};
