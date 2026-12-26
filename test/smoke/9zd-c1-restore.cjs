// C1 다시 열기 계약과 스크롤백 보존(고도화 #26). 앱을 껐다 켜서 본다.
// 셸: 흐린 옛 기록과 구분선 '— 이전 세션 기록 · MM-DD HH:mm · 실행 중 아님 —'이 새 셸 바로 위 스크롤백에 있고, 새 셸은 그대로 쓴다.
// 에이전트: 자리 표시에 [대화 재개](검증된 ID)·[새로 시작]·[기록만 보기]. 자리 표시는 활성 수(터미널 목록)에 들지 않는다.
module.exports = async ({ evaluate, waitFor, sleep, shot, assert, fs, path, profile, restart }) => {
  const paneRef = id => `panes.get(${JSON.stringify(id)})`;
  const work = await evaluate('api.home()');
  const shell = await evaluate('newShellTab().then(pane => pane.id)');
  await waitFor(() => evaluate(`${paneRef(shell)}?.atPrompt === true`), 'shell prompt', 30000);
  const before = await evaluate(`${paneRef(shell)}.records.length`);
  await evaluate(`api.input(${JSON.stringify(shell)}, "1..30 | % { 'C1-OLD-' + $_ }\\r").then(() => 0)`);
  await waitFor(() => evaluate(`${paneRef(shell)}.records.length > ${before}`), 'old output', 30000);
  const shellHistoryId = await evaluate(`historyIdFor(${paneRef(shell)}.tab)`);

  // 에이전트였던 탭: 저장 파일과 자리 표시를 만들어 둔다(이 PC에 CLI가 없어도 계약을 볼 수 있게).
  const agentId = 'c1c1c1c1-0000-4000-8000-000000000001';
  const sessionId = 'c1c1c1c1-0000-4000-8000-0000000000aa';
  const agentSaved = { provider: 'claude', sessionId, cwd: work, name: 'C1 에이전트', launcher: 'claude' };
  await evaluate(`(() => { api.scrollbackSave([{ id: ${JSON.stringify(agentId)}, text: 'AGENT-OLD-1\\nAGENT-OLD-2', meta: ${JSON.stringify(agentSaved)} }], []);
    hermitHistory.placeholder({ type: 'shell', cwd: ${JSON.stringify(work)}, launcher: 'claude', historyId: ${JSON.stringify(agentId)} },
      { ...${JSON.stringify(agentSaved)}, savedAt: Date.now(), text: 'AGENT-OLD-1\\nAGENT-OLD-2' }, workAreaFor()); return 0; })()`);
  const saved = await evaluate('hermitHistory.flush()');
  assert.ok(saved >= 2, 'saved entries ' + saved);
  const index = JSON.parse(fs.readFileSync(path.join(profile, 'scrollback', 'index.json'), 'utf8'));
  assert.equal(index[agentId].sessionId, sessionId);
  assert.match(fs.readFileSync(path.join(profile, 'scrollback', shellHistoryId + '.txt'), 'utf8'), /C1-OLD-30/);

  await evaluate('saveWorkbenchLayout()');
  const layout = await evaluate('localStorage.getItem(workspaceLayoutKey)');
  const stateFile = path.join(profile, 'workbench-state.json');
  await waitFor(() => JSON.parse(fs.readFileSync(stateFile, 'utf8')).values['agent-workspace-layout-v3'] === layout, 'layout on disk');
  await restart();

  // ---- 셸: 옛 기록 아래 새 셸.
  const restored = await waitFor(() => evaluate(`[...panes.values()].find(p => p.tab.historyId === ${JSON.stringify(shellHistoryId)} && p.atPrompt)?.id ?? null`), 'restored shell', 60000);
  const lines = await evaluate(`(() => { const b = ${paneRef(restored)}.terminal.buffer.normal; const out = []; for (let i = 0; i < b.length; i++) { const line = b.getLine(i); if (line.isWrapped && out.length) out[out.length - 1] += line.translateToString(true); else out.push(line.translateToString(true)); } return { out, rowOf: [...Array(b.length).keys()].filter(i => !b.getLine(i).isWrapped), baseY: b.baseY }; })()`);
  // 꺾인 행을 이은 논리 줄 기준. rowOf[n]은 n번째 논리 줄이 시작하는 버퍼 행이다.
  const divider = lines.out.findIndex(line => /^— 이전 세션 기록 · \d\d-\d\d \d\d:\d\d · 실행 중 아님 —$/.test(line.trim()));
  assert.ok(divider > 0, 'divider line ' + JSON.stringify(lines.out.slice(0, 50)));
  assert.ok(lines.rowOf[divider] < lines.baseY, '구분선은 새 화면 위 스크롤백에 있다');
  const old30 = lines.out.findIndex(line => line.trim() === 'C1-OLD-30');
  assert.ok(old30 > 0 && old30 < divider, 'old output above divider');
  assert.equal(await evaluate(`!!${paneRef(restored)}.terminal.buffer.normal.getLine(${lines.rowOf[old30]}).getCell(0).isDim()`), true, '옛 기록은 흐리게');
  const count = await evaluate(`${paneRef(restored)}.records.length`);
  await evaluate(`api.input(${JSON.stringify(restored)}, "Write-Host C1-NEW\\r").then(() => 0)`);
  await waitFor(() => evaluate(`${paneRef(restored)}.records.length > ${count}`), 'new shell works', 30000);
  await evaluate(`activateWorkAreaTab(${paneRef(restored)}.tab, false); ${paneRef(restored)}.terminal.scrollToLine(Math.max(0, ${lines.rowOf[divider]} - 8)); 0`);
  await sleep(300);
  await shot('9zd-shell-history');
  await evaluate(`${paneRef(restored)}.terminal.scrollToBottom(); 0`);

  // ---- 에이전트: 자리 표시.
  const placeholder = `workAreaTabList().find(tab => tab.historyPlaceholder && tab.historyId === ${JSON.stringify(agentId)})`;
  await waitFor(() => evaluate(`!!${placeholder}`), 'agent placeholder restored', 30000);
  await evaluate(`activateWorkAreaTab(${placeholder}, false); 0`);
  assert.deepEqual(await evaluate(`[...${placeholder}.host.querySelectorAll('.history-placeholder-actions button')].map(b => b.textContent)`), ['대화 재개', '새로 시작', '기록만 보기']);
  assert.match(await evaluate(`${placeholder}.host.querySelector('.history-placeholder-divider').textContent`), /^— 이전 세션 기록 · \d\d-\d\d \d\d:\d\d · 실행 중 아님 —$/);
  assert.equal(await evaluate(`${placeholder}.host.textContent.includes('복원됨')`), false);
  assert.equal(await evaluate(`terminalItems().some(item => item.pane?.tab === ${placeholder} || item.tab === ${placeholder})`), false, '활성 수에 넣지 않는다');
  await shot('9zd-agent-placeholder');

  // [기록만 보기]: 긴 줄 보기 탭에 저장된 글.
  await evaluate(`${placeholder}.host.querySelectorAll('.history-placeholder-actions button')[2].click(); 0`);
  await waitFor(() => evaluate(`workAreaFor().current?.textViewer && workAreaFor().current.host.querySelector('.text-viewer-body').textContent.includes('AGENT-OLD-2')`), 'history viewer');
  assert.match(await evaluate(`workAreaFor().current.host.querySelector('.text-viewer-info').textContent`), /^이전 세션 기록 · /);
  await evaluate('closeWorkAreaItems([workAreaFor().current]).then(() => 0)');

  // [대화 재개]: 검증된 ID로 같은 에이전트를 연다(실행은 가로채 인자만 본다).
  await evaluate(`(() => { window.__c1Open = openWorkspace; window.__c1Args = null; window.openWorkspace = (...args) => { window.__c1Args = args; return Promise.resolve(null); }; ${placeholder}.host.querySelectorAll('.history-placeholder-actions button')[0].click(); return 0; })()`);
  await waitFor(() => evaluate('!!window.__c1Args'), 'resume call');
  assert.deepEqual(await evaluate('(() => { const a = window.__c1Args; window.openWorkspace = window.__c1Open; return [a[0], a[1], a[2]?.id]; })()'), [work, 'claude', sessionId]);

  // [새로 시작]: 자리 표시 자리에 에이전트 터미널을 열고, 같은 기록 ID와 옛 기록을 이어받는다.
  await evaluate(`${placeholder}.host.querySelectorAll('.history-placeholder-actions button')[1].click(); 0`);
  const fresh = await waitFor(() => evaluate(`[...panes.values()].find(p => p.tab.historyId === ${JSON.stringify(agentId)})?.id ?? null`), 'new agent terminal', 30000);
  assert.equal(await evaluate(`${paneRef(fresh)}.launcher`), 'claude');
  await waitFor(() => evaluate(`!${placeholder}`), '자리 표시는 새 터미널이 열리면 사라진다', 30000);
  await waitFor(() => evaluate(`(() => { const b = ${paneRef(fresh)}.terminal.buffer.normal; for (let i = 0; i < b.length; i++) if (b.getLine(i).translateToString(true).includes('AGENT-OLD-2')) return true; return false; })()`), 'agent history written');
  await evaluate(`closeTab(${paneRef(fresh)}.tab, { confirm: false }).then(() => closeTab(${paneRef(restored)}.tab, { confirm: false })).then(() => 0)`);
};
