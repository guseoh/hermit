// Task 05: 왼쪽 목록의 실행 표시 — 스크래치 셸에서 직접 친 에이전트가 프로젝트 아래 실행 행으로 보이고,
// 머리줄에 실행·대기 수가 붙으며, 입력 대기는 '확인 필요'에 올라 클릭하면 그 터미널로 간다.
module.exports = async ({ evaluate, waitFor, assert, fixtures, path, shot }) => {
  const runId = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1').replace(/'/g, "''");
  await evaluate('newDockTerminal(' + JSON.stringify(fixtures[0].cwd) + ').then(() => true)');
  const pane = 'dockTabs()[0]?.activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'scratch shell at prompt');
  const write = text => evaluate(`new Promise(resolve => ${pane}.terminal.write(${JSON.stringify(text)}, resolve)).then(() => true)`);
  const runRow = '#task-list .project-group [data-run-row="' + runId + '"]';
  const attentionRow = '#task-list .attention-group [data-run-row="' + runId + '"]';
  const projectKey = JSON.stringify(fixtures[0].cwd.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase());
  const count = `byId("task-list").querySelector('[data-project-key="' + CSS.escape(${projectKey}) + '"] .project-run-count')?.textContent ?? ""`;
  try {
    await write('\x1b]777;workbench-agent;started;claude;' + runId + '\x07');
    await waitFor(() => evaluate('!!document.querySelector(' + JSON.stringify(runRow) + ')'), 'run row in project');
    assert.equal(await evaluate('document.querySelector(' + JSON.stringify(runRow) + ' + " .task-tab-name").textContent'), '셸');
    assert.equal(await evaluate(count), '실행 1');

    // 입력 대기 → 확인 필요 + 머리줄 대기 수
    await evaluate(`api.input(${pane}.id, "$env:HERMIT_RUN_ID='${runId}'; & '${hook.replace(/\\/g, '\\\\')}' claude-notification\\r").then(() => true)`);
    await waitFor(() => evaluate('!!document.querySelector(' + JSON.stringify(attentionRow) + ')'), 'attention row');
    assert.equal(await evaluate(count), '실행 1 · 대기 1');
    await shot('9a-sidebar-runs');

    // 목록을 다시 그려도 보던 행의 포커스가 남는다.
    await evaluate('document.querySelector(' + JSON.stringify(runRow) + ' + " button").focus(); tasksSidebar(); true');
    assert.equal(await evaluate('document.activeElement?.closest("[data-run-row]")?.dataset.runRow'), runId);

    // 확인 필요 행을 누르면 그 터미널(스크래치)로 간다.
    await evaluate('setDrawer(false); document.querySelector(' + JSON.stringify(attentionRow) + ' + " button").click(); true');
    await waitFor(() => evaluate('!byId("floating-terminal").hidden && dockPane() === ' + pane), 'moved to run terminal');

    // 실행이 끝나면 행과 확인 필요가 사라진다.
    await write('\x1b]777;workbench-agent;returned;0\x07');
    await waitFor(() => evaluate('!document.querySelector(' + JSON.stringify(runRow) + ') && !document.querySelector(".attention-group")'), 'run rows removed');
    assert.equal(await evaluate(count), '');
  } finally {
    await evaluate(`api.input(${pane}.id, "Remove-Item Env:HERMIT_RUN_ID -ErrorAction SilentlyContinue\\r").catch(() => {}); closeWorkAreaItems(dockTabs()).then(() => { setDrawer(false); return true; })`);
    await waitFor(() => evaluate('dockTabs().length === 0'), 'scratch cleaned');
  }
};
