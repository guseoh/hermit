// 2단계 터미널 목록: 스크래치 셸도 한 줄이고, 셸에서 직접 친 에이전트는 그 줄의 상태로 보인다.
// 입력 대기가 되어도 줄은 제자리이고(F-22) 위쪽 상자와 프로젝트 줄의 개수로 알리며, 줄을 누르면 그 터미널로 간다.
module.exports = async ({ ui, evaluate, waitFor, sleep, assert, fixtures, path, shot }) => {
  const runId = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1').replace(/'/g, "''");
  await evaluate('newDockTerminal(' + JSON.stringify(fixtures[0].cwd) + ').then(() => true)');
  const pane = 'scratchShellTabs()[0]?.activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'scratch shell at prompt');
  const write = text => evaluate(`new Promise(resolve => ${pane}.terminal.write(${JSON.stringify(text)}, resolve)).then(() => true)`);
  const row = `document.querySelector('${ui.list} [data-terminal-row="' + ${pane}.id + '"]')`;
  // 줄 이름(.terminal-agent)은 이제 터미널 제목(폴더 이름)이라, 에이전트 종류는 줄 아이콘(agent-tile)의 data-agent로 본다.
  // 새 화면의 줄은 상태 이름을 오른쪽 칸의 말풍선에 둔다.
  const rowText = () => evaluate(ui.next
    ? `(() => { const r = ${row}; return r && [r.dataset.state, r.querySelector('.agent-tile')?.dataset.agent, r.querySelector('.sn-when').title, !r.textContent.includes('스크래치')]; })()`
    : '(() => { const r = ' + row + '; return r && [r.dataset.state, r.querySelector(".agent-tile")?.dataset.agent, r.querySelector(".terminal-status").textContent, !(r.querySelector(".terminal-row-meta")?.textContent ?? "").endsWith("스크래치")]; })()');
  const projectKey = JSON.stringify(fixtures[0].cwd.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase());
  // 새 화면은 프로젝트 줄의 개수 대신 '기다리는 일' 상자에 그 터미널이 한 건으로 오른다(앞 시험이 남긴 다른 건과 섞이지 않게 이 터미널만 센다).
  const counts = ui.next ? `(() => { document.querySelector('#side-next .sn-need-more[aria-expanded=false]')?.click();
    const mine = document.querySelectorAll('#side-next .sn-need-row[data-kind=waiting][data-key*="' + ${pane}.id + '"]').length; return mine ? '? ' + mine : ''; })()` : `byId("project-rows").querySelector('[data-project-key="' + CSS.escape(${projectKey}) + '"] .project-row-counts')?.textContent ?? ""`;
  const same = expected => async () => JSON.stringify(await rowText()) === JSON.stringify(expected);
  try {
    // 스크래치 셸도 한 줄이다. 일반 탭이라 위치가 '스크래치'로 붙지 않는다(패널이 하나면 위치는 생략된다).
    await ui.showAll();
    await waitFor(same(['idle', 'shell', ui.next ? '유휴' : '입력 가능', true]), 'scratch shell row');

    // 셸에서 직접 친 에이전트: 뜨는 동안 '시작 중', 첫 요청 전에는 유휴다(F-04).
    await write('\x1b]777;workbench-agent;started;claude;' + runId + '\x07');
    await waitFor(same(['idle', 'claude', '유휴', true]), 'agent row idle before the first request');

    // 입력 대기 → 즉시 기호 ? 표시, 줄 순서는 그대로, 위쪽 상자와 프로젝트 줄에 개수
    const order = () => evaluate(`[...${ui.listEl}.querySelectorAll("[data-terminal-row], [data-space-head]")].map(n => n.dataset.terminalRow ?? n.dataset.spaceHead)`);
    const before = await order();
    await evaluate(`api.input(${pane}.id, "$env:HERMIT_RUN_ID='${runId}'; & '${hook.replace(/\\/g, '\\\\')}' claude-notification\\r").then(() => true)`);
    await waitFor(async () => (await rowText())?.[0] === 'waiting', 'waiting row');
    assert.equal(await evaluate(ui.next ? `!!${row}.querySelector('.sn-when svg') && '?'` : row + '.querySelector(".terminal-glyph").textContent'), '?');
    await sleep(1200);
    assert.deepEqual(await order(), before, '입력 대기가 되어도 목록 순서가 그대로다');
    assert.ok(await evaluate('hermitInbox.store.sortedItems().approval.some(item => item.sessionId === ' + pane + '.id && !item.resolved)'), '급한 일은 위쪽 상자에 있다');
    assert.match(await evaluate(counts), /\? 1/);
    await shot('9a-sidebar-runs');

    // 목록을 다시 그려도 보던 줄의 포커스가 남는다.
    await evaluate(`${row}.querySelector('${ui.main}').focus(); tasksSidebar(); true`);
    assert.equal(await evaluate('document.activeElement?.closest("[data-terminal-row]")?.dataset.terminalRow === ' + pane + '.id'), true);

    // 줄을 누르면 그 터미널(스크래치 셸 탭)로 간다. 다른 탭으로 옮겨 둔 뒤 누른다.
    await evaluate('(() => { const other = workAreaFor().tabOrder.find(t => t !== ' + pane + '.tab); if (other) activateWorkAreaTab(other, false); return true; })()');
    await evaluate(`${row}.querySelector('${ui.main}').click(); true`);
    await waitFor(() => evaluate('currentPane() === ' + pane + ' && byId("floating-terminal").hidden'), 'moved to the terminal');

    // 에이전트가 끝나면 셸 줄로 돌아간다.
    await write('\x1b]777;workbench-agent;returned;0\x07');
    await waitFor(async () => (await rowText())?.[1] === 'shell', 'back to shell row');
    assert.doesNotMatch(await evaluate(counts), /\?/);
  } finally {
    await evaluate(`api.input(${pane}.id, "Remove-Item Env:HERMIT_RUN_ID -ErrorAction SilentlyContinue\\r").catch(() => {}); closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })`);
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
  }
};
