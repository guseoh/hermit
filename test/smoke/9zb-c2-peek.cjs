// C2 Peek(고도화 #24): 왼쪽 패널 행에서 Space·눈 아이콘으로 지금 화면을 읽기 전용 카드로 본다.
// 마우스를 올려도 열지 않고, 1초에 네 번 다시 읽고, Enter는 이동, Esc는 닫고 행으로 포커스를 돌린다.
// 대기면 [이동해서 답하기]. 카드 안 허용·거절은 Claude 권한 요청일 때만.
module.exports = async ({ ui, evaluate, command, waitFor, sleep, shot, assert }) => {
  const id = await evaluate('newShellTab().then(pane => pane.id)');
  const pane = `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${pane}?.atPrompt === true`), 'shell prompt', 30000);
  await evaluate(`api.input(${JSON.stringify(id)}, "Write-Output peek-hello-1\\r").then(() => 0)`);
  await waitFor(() => evaluate(`${pane}.records.some(r => r.output.includes('peek-hello-1'))`), 'first output', 20000);
  await evaluate('terminalView = "terminals"; tasksSidebar(); 0');
  await ui.showAll();
  const rowMain = `${ui.row(id)}?.querySelector('${ui.main}')`;
  // 이전 화면은 줄의 눈 아이콘, 새 화면은 줄 메뉴의 '미리보기'로 연다.
  const peek = async () => {
    if (ui.next) assert.equal(await ui.rowMenu(id, '미리보기'), true, '줄 메뉴에 미리보기');
    else await evaluate(`document.querySelector('[data-terminal-row="${id}"] .terminal-row-peek').click(); 0`);
  };
  await waitFor(() => evaluate(`!!${rowMain}`), 'row for pane');
  const key = async (key, code, vk, text) => {
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };

  // 1) 마우스를 올려도 열지 않는다(T-D4).
  await evaluate(`${rowMain}.dispatchEvent(new PointerEvent('pointerenter')); ${rowMain}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); 0`);
  await sleep(300);
  assert.equal(await evaluate('!!document.querySelector(".peek-card")'), false);

  // 2) 행에서 Space: 카드가 열리고 화면 글이 보이며 포커스가 카드로 간다(행 단추의 클릭=이동은 일어나지 않는다).
  await evaluate(`${rowMain}.focus(); 0`);
  await key(' ', 'Space', 32, ' ');
  await waitFor(() => evaluate('!!document.querySelector(".peek-card")'), 'peek opens on Space');
  await sleep(150);
  const opened = await evaluate(`(() => { const card = document.querySelector('.peek-card');
    return { pane: card.dataset.paneId, focus: !!document.activeElement?.closest('.peek-card'), text: card.querySelector('.peek-screen').textContent.includes('peek-hello-1'),
      actions: [...card.querySelectorAll('.peek-actions button')].map(b => b.textContent), role: card.getAttribute('role'), label: card.getAttribute('aria-label') }; })()`);
  assert.equal(opened.pane, id);
  assert.equal(opened.focus, true, '포커스가 카드 안');
  assert.equal(opened.text, true);
  assert.deepEqual(opened.actions, ['이동', '닫기']);
  assert.equal(opened.role, 'dialog');
  assert.match(opened.label, /^미리보기: /);
  // 3) 4Hz 갱신: 새 출력이 카드에 따라온다.
  await evaluate(`api.input(${JSON.stringify(id)}, "Write-Output peek-hello-2\\r").then(() => 0)`);
  await waitFor(() => evaluate(`document.querySelector('.peek-card .peek-screen')?.textContent.includes('peek-hello-2')`), 'peek refreshes', 10000);
  assert.ok(await evaluate(`(() => { const card = document.querySelector('.peek-card').getBoundingClientRect(); const side = byId('workspaces-panel').getBoundingClientRect();
    return card.left >= side.right && card.right <= innerWidth && card.bottom <= innerHeight && card.top >= 0; })()`), '카드가 왼쪽 패널 오른쪽, 창 안');
  await shot('9zb-peek-open');
  // 4) Esc: 닫고 그 행으로 포커스를 돌린다(그사이 행을 새로 그렸어도).
  await key('Escape', 'Escape', 27);
  await waitFor(() => evaluate('!document.querySelector(".peek-card")'), 'peek closes on Esc');
  assert.equal(await evaluate(`document.activeElement?.closest('[data-terminal-row]')?.dataset.terminalRow`), id);

  // 5) 눈 아이콘 → Enter: 그 터미널로 이동한다. 먼저 다른 터미널을 지금 터미널로 둔다.
  const other = await evaluate(`[...panes.values()].find(p => p.id !== ${JSON.stringify(id)} && p.running && p.tab.workArea)?.id`);
  if (other) await evaluate(`goToTerminal(terminalItems().find(i => i.id === ${JSON.stringify(other)})); 0`);
  await evaluate('tasksSidebar(); 0');
  await peek();
  await waitFor(() => evaluate('!!document.querySelector(".peek-card")'), 'peek opens from eye icon');
  await key('Enter', 'Enter', 13, '\r');
  await waitFor(() => evaluate(`!document.querySelector(".peek-card") && currentPane()?.id === ${JSON.stringify(id)}`), 'enter goes to pane');
  assert.equal(await evaluate(`!!document.activeElement?.closest('.terminal-pane[data-pane-id="${id}"]')`), true, '터미널에 포커스');
  // 같은 행의 눈 아이콘을 다시 누르면 닫힌다. 바깥을 누르면 닫힌다.
  await peek();
  await waitFor(() => evaluate('!!document.querySelector(".peek-card")'), 'peek reopen');
  // 새 화면에는 다시 누를 아이콘이 없다. 카드에서 Space로 닫는다.
  if (ui.next) await key(' ', 'Space', 32, ' '); else await peek();
  assert.equal(await evaluate('!!document.querySelector(".peek-card")'), false, '연 것으로 다시 닫는다');
  await peek();
  await evaluate(`document.querySelector('.status-bar, #agent-usage, main').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); 0`);
  assert.equal(await evaluate('!!document.querySelector(".peek-card")'), false, '바깥을 누르면 닫힌다');

  // 6) 대기: Codex 질문은 [이동해서 답하기]만, Claude 권한 요청은 카드 안 허용·거절(승인 바와 같은 확인).
  const stage = agent => evaluate(`(() => { const p = ${pane}; p.agentState = 'started'; p.agentName = ${JSON.stringify(agent)}; p.hookState = 'waiting';
    p.runId = 'peek-run'; liveRuns.set('peek-run', { id: 'peek-run', agent: ${JSON.stringify(agent)}, status: 'waiting', waitKind: ${JSON.stringify(agent === 'claude' ? 'permission' : 'question')}, waitSeq: 3,
      detail: 'Bash(npm test)', tools: [{ id: 'u', name: 'Bash', done: false, request: { text: 'npm test' } }], startedAt: Date.now(), lastEventAt: Date.now() }); tasksSidebar(); return 0; })()`);
  const reset = () => evaluate(`(() => { const p = ${pane}; liveRuns.delete('peek-run'); p.runId = undefined; p.agentState = undefined; p.agentName = null; p.hookState = undefined;
    tasksSidebar(); hermitApprovalDock.sync(); return 0; })()`);
  try {
    await stage('codex');
    await peek();
    await waitFor(() => evaluate('!!document.querySelector(".peek-card")'), 'peek codex waiting');
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".peek-card .peek-actions button")].map(b => b.textContent)'), ['이동해서 답하기', '닫기']);
    await evaluate('hermitPeek.close(); 0');
    await stage('claude');
    await peek();
    await waitFor(() => evaluate('!!document.querySelector(".peek-card")'), 'peek claude waiting');
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".peek-card .peek-actions button")].map(b => b.textContent)'), ['허용', '거절', '이동해서 답하기', '닫기']);
    await shot('9zb-peek-claude-approval');
    // 이미 바뀐 요청(세대가 다름)이면 보내지 않는다.
    await evaluate(`liveRuns.get('peek-run').waitSeq = 4; document.querySelector('.peek-card [data-decision=${ui.next ? 'deny' : 'allow'}]').click(); 0`);
    await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("이미 바뀐 요청이라 보내지 않았습니다"))'), 'stale decision refused');
    assert.equal(await evaluate('!!document.querySelector(".peek-card")'), false, '보낸 뒤(또는 거른 뒤) 카드는 닫힌다');
    // 같은 세대면 허용 키를 그 터미널에 보낸다.
    await evaluate(`liveRuns.get('peek-run').waitSeq = 3; tasksSidebar(); 0`);
    await peek();
    await waitFor(() => evaluate('!!document.querySelector(".peek-card [data-decision=allow]")'), 'peek claude waiting again');
    await evaluate(`document.querySelector('.peek-card [data-decision=allow]').click(); 0`);
    if (ui.next) {
      // 새 화면은 요청 전체가 보이지 않는 자리에서 바로 허용하지 않는다. 상세 창에서 전체를 보고 답한다.
      await waitFor(() => evaluate(`document.querySelector('#approval-detail[open] .ad-command')?.textContent === 'npm test'`), '승인 상세 창');
      await evaluate(`document.querySelector('#approval-detail [data-decision=allow]').click(); 0`);
      // 보냈다는 알림은 따로 띄우지 않는다. 보낸 요청으로 적히고 창이 닫히는지 본다.
      await waitFor(() => evaluate(`hermitApprovals.dismissed.has(hermitApprovals.dismissKey(${JSON.stringify(id)}, 3)) && !document.querySelector('#approval-detail').open`), '허용을 보냄');
      await evaluate('hermitPeek.close(); 0');
    } else await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(t => t.textContent.includes("허용 응답을 보냈습니다"))'), 'allow sent');
  } finally {
    await reset();
  }
  await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => 0)`);
};
