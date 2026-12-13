// 재분석 V2 Phase 5(선택 확장): 배치 프리셋 모양(2행·3열·3×2·왼쪽 큰 1+오른쪽 3), CLI 진단(경로 오류·설정 화면),
// 리뷰 산출물(검증 로그·캡처 보존, 코드 상태별 묶음, 수정 전후 캡처), 프리셋 가져오기(확인 뒤 합침),
// 에이전트 간 메시지(붙여 넣기 → 전달 확인 → 받은 턴이 끝나면 답장 가능, 답이 없으면 보내지 않음).
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, sleep, shot, assert, fs, path, profile, fixtures }) => {
  // 1) 배치 프리셋: 칸 수에 맞춘 분할 트리 모양(가로 h·세로 v).
  const shape = id => evaluate(`(() => {
    const slots = Array.from({ length: layoutPresets[${JSON.stringify(id)}].slots }, (_, i) => { const d = document.createElement('section'); d.dataset.slot = i; return d; });
    const walk = node => node.dataset.slot != null ? node.dataset.slot : (node.dataset.axis === 'horizontal' ? 'h' : 'v') + '(' + walk(node.firstElementChild) + ',' + walk(node.lastElementChild) + ')';
    return walk(presetTree(${JSON.stringify(id)}, slots)); })()`);
  assert.equal(await shape('rows'), 'v(0,1)');
  assert.equal(await shape('three'), 'h(0,h(1,2))');
  assert.equal(await shape('grid'), 'h(v(0,2),v(1,3))');
  assert.equal(await shape('grid6'), 'h(v(0,3),h(v(1,4),v(2,5)))');
  assert.equal(await shape('main-side3'), 'h(0,v(1,v(2,3)))');

  // 2) CLI 진단: 스모크는 에이전트 실행 파일을 없는 경로로 지정하므로 '경로 오류'로 가린다. 설정 화면에 줄이 보인다.
  const report = await evaluate(`api.agentDiagnose({ profiles: [{ name: '직접 고른 실행 파일', launcher: 'codex', executable: ${JSON.stringify(path.join(profile, 'missing-codex.exe'))} }], activity: window.hermitAgentActivity() })`);
  const codex = report.rows.find(row => row.id === 'codex');
  assert.equal(codex.verdict.state, 'path', JSON.stringify(codex.verdict));
  assert.match(codex.verdict.detail, /missing-codex\.exe 없음/);
  assert.ok(codex.methods.resume && codex.methods.auth && codex.methods.hook);
  await evaluate(`(() => { openAppSettings(); window.hermitSettingsHub.selectTab('instructions'); return true; })()`);
  await evaluate(`document.querySelector('.agent-diagnose .settings-hub-card-head button').click(); 0`);
  await waitFor(() => evaluate(`document.querySelectorAll('.agent-diagnose-row').length === 3`), 'diagnose rows', 60000);
  assert.equal(await evaluate(`document.querySelector('.agent-diagnose-row[data-agent=codex]').dataset.verdict`), 'path');
  await evaluate(`(() => { const row = document.querySelector('.agent-diagnose-row[data-agent=codex]'); row.open = true; row.closest('.agent-diagnose').scrollIntoView({ block: 'start' }); return true; })()`);
  await shot('9w-diagnose');
  await evaluate(`byId('app-settings').close(); 0`);

  // 3) 리뷰 산출물: Git 폴더의 작업에 검증 로그와 캡처 두 장(사이에 코드 변경) → 코드 상태 두 묶음, 수정 전후 캡처.
  const folder = path.join(profile, 'artifacts-work');
  fs.mkdirSync(folder, { recursive: true });
  execFileSync('git', ['-C', folder, 'init', '-q'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(folder, 'a.txt'), 'one');
  const task = { id: fixtures[0].id, name: '산출물 스모크', cwd: folder };
  const taskJs = JSON.stringify(task);
  await evaluate(`(async () => { const t = ${taskJs}; const ev = await api.workEvidence(t.cwd);
    await window.hermitArtifacts.saveVerification(t, { profile: '스모크 시험', result: '실패', command: 'exit 1', output: 'boom-log', tree: ev.tree, head: ev.head });
    const shot = await api.previewCapture({ x: 0, y: 0, width: 40, height: 30 });
    await window.hermitArtifacts.saveCapture(t, shot.path, 'before'); return true; })()`);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'two');
  await evaluate(`(async () => { const shot = await api.previewCapture({ x: 0, y: 0, width: 40, height: 30 });
    await window.hermitArtifacts.saveCapture(${taskJs}, shot.path, 'after'); return true; })()`);
  const listed = await evaluate(`api.artifactList(${JSON.stringify(task.id)})`);
  assert.deepEqual(listed.entries.map(entry => [entry.kind, entry.label]), [['capture', 'after'], ['capture', 'before'], ['verify', '스모크 시험']]);
  assert.notEqual(listed.entries[0].tree, listed.entries[1].tree, '코드를 바꾸면 다른 코드 상태');
  await evaluate(`window.hermitArtifacts.open(${taskJs}).then(() => true)`);
  await waitFor(() => evaluate(`document.querySelectorAll('.artifact-view .artifact-group').length === 2`), 'artifact groups');
  assert.match(await evaluate(`document.querySelector('.artifact-view .artifact-group summary').textContent`), /지금 코드/);
  await evaluate(`[...document.querySelectorAll('.artifact-view .artifact-row[data-kind=capture]')][0].querySelector('button').click(); 0`);
  await waitFor(() => evaluate(`document.querySelectorAll('.artifact-view .artifact-pair figure').length === 2`), 'before/after captures');
  assert.match(await evaluate(`document.querySelector('.artifact-view .artifact-pair figcaption').textContent`), /^수정 전/);
  await evaluate(`document.querySelector('.artifact-view .artifact-row[data-kind=verify] button').click(); 0`);
  await waitFor(() => evaluate(`document.querySelector('.artifact-view .artifact-log')?.textContent.includes('boom-log')`), 'verify log');
  await shot('9w-artifacts');
  await evaluate(`byId('workbench-tools-dialog').close(); 0`);
  for (const entry of listed.entries) await evaluate(`api.artifactRemove(${JSON.stringify(entry.id)})`);

  // 4) 프리셋 가져오기: 확인 대화상자에 개수 → 가져오기 → 파이프라인 프리셋과 배치가 저장소에 들어온다.
  const bundle = { format: 'hermit-presets', version: 1, exportedAt: new Date().toISOString(),
    pipelines: { presets: [{ id: 'user-smoke-share', name: '공유 스모크', steps: [{ kind: 'agent', title: '리뷰', provider: 'claude', instruction: 'x' }] }], roles: [] },
    layouts: { x: { cwd: folder, tree: { cwd: folder, launcher: 'shell' } } } };
  const importing = evaluate(`window.hermitPresetShare.importBundle({ file: 'smoke.json', text: ${JSON.stringify(JSON.stringify(bundle))} }).then(r => r.applied)`);
  await waitFor(() => evaluate(`byId('confirm-dialog').open`), 'import confirm');
  assert.match(await evaluate(`byId('confirm-details').textContent`), /파이프라인 프리셋 1개 추가.*터미널 배치 1개 추가/s);
  await evaluate(`byId('confirm-accept').click(); 0`);
  assert.equal(await importing, true);
  assert.ok(await evaluate(`hermitOrchestrator.presetStore.get().presets.some(p => p.id === 'user-smoke-share')`));
  assert.ok(await evaluate(`Object.values(loadToolSettings(layoutKey)).some(entry => entry.cwd === ${JSON.stringify(folder)})`));
  await evaluate(`(() => { hermitOrchestrator.removePreset('user-smoke-share'); const next = loadToolSettings(layoutKey); delete next[terminalFolderKey(${JSON.stringify(folder)})]; localStorage.setItem(layoutKey, JSON.stringify(next)); return true; })()`);

  // 5) 에이전트 간 메시지: Codex 작업 → Claude 작업 터미널에 붙여 넣음 → 받은 턴 시작·끝(실행 기록) → 답장 가능, 답이 없으면 보내지 않음.
  const [from, to] = fixtures;
  // 진짜 Claude처럼 받는 터미널이 bracketed paste 모드를 켠 상태로 둔다(여러 줄 붙여넣기는 이 모드를 기다린다).
  await evaluate(`new Promise(r => sessionTabs.get(${JSON.stringify(to.id)}).activePane.terminal.write('\x1b[?2004h', () => r(true)))`);
  const message = await evaluate(`window.hermitMessages.send(findTaskById(${JSON.stringify(from.id)}), findTaskById(${JSON.stringify(to.id)}), '스모크 질문: 응답 형식?', { expectReply: true }).then(m => m && { id: m.id, deliveryId: m.deliveryId })`);
  assert.ok(message?.deliveryId, '전달 기록이 남는다');
  const paneId = await evaluate(`sessionTabs.get(${JSON.stringify(to.id)})?.activePane?.id`);
  await waitFor(() => evaluate(`(() => { const b = panes.get(${JSON.stringify(paneId)}).terminal.buffer.active; for (let i = 0; i < b.length; i++) if (b.getLine(i)?.translateToString(true).includes('Hermit 메시지')) return true; return false; })()`), 'message pasted', 15000);
  assert.deepEqual(await evaluate(`window.hermitMessages.replyable(${JSON.stringify(to.id)})`), [], '받은 턴이 끝나기 전에는 답장할 수 없다');
  // 받은 턴: 붙여 넣은 글은 Esc로 지우고, 실제 agent-hook.ps1로 시작(claude-prompt) → 끝(claude-stop)을 알린다(94-runs와 같은 방식).
  // 렌더러는 턴 끝을 보고할 수 없다(훅만). 실행 기록은 prompt.ps1의 시작 마커로 연다.
  const runId = '7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918';
  const hook = path.join(__dirname, '..', '..', 'agent-hook.ps1').replace(/'/g, "''").replace(/\\/g, '\\\\');
  const runHook = event => evaluate(`api.input(${JSON.stringify(paneId)}, "$env:HERMIT_RUN_ID='${runId}'; & '${hook}' ${event}\\r").then(() => true)`);
  await evaluate(`api.input(${JSON.stringify(paneId)}, "\\x1b").then(() => true)`);
  await sleep(300);
  await evaluate(`new Promise(resolve => panes.get(${JSON.stringify(paneId)}).terminal.write("\\x1b]777;workbench-agent;started;claude;${runId}\\x07", resolve)).then(() => true)`);
  await waitFor(() => evaluate(`api.runsList().then(list => list.find(r => r.id === ${JSON.stringify(runId)})?.status === 'running')`), 'message run started');
  await runHook('claude-prompt');
  await waitFor(async () => (await evaluate(`window.hermitDeliveries.list().find(d => d.id === ${JSON.stringify(message.deliveryId)})?.state`)) === 'accepted', 'message accepted', 30000);
  assert.deepEqual(await evaluate(`window.hermitMessages.replyable(${JSON.stringify(to.id)})`), [], '받은 턴이 진행 중이면 아직 답장할 수 없다');
  await runHook('claude-stop');
  await waitFor(async () => (await evaluate(`window.hermitDeliveries.list().find(d => d.id === ${JSON.stringify(message.deliveryId)})?.state`)) === 'done', 'message done', 30000);
  assert.deepEqual(await evaluate(`window.hermitMessages.replyable(${JSON.stringify(to.id)}).map(m => m.id)`), [message.id]);
  assert.equal(await evaluate(`window.hermitMessages.reply(findTaskById(${JSON.stringify(to.id)}))`), false, '마지막 답이 없으면 보내지 않는다');
  await evaluate(`window.hermitMessages.show(findTaskById(${JSON.stringify(to.id)})); 0`);
  await waitFor(() => evaluate(`document.querySelectorAll('.message-row').length >= 1`), 'message history');
  assert.match(await evaluate(`document.querySelector('.message-row strong').textContent`), /받음 ← Codex sample · 메시지 · 실행됨.*답 기다림/);
  await shot('9w-messages');
  await evaluate(`byId('workbench-tools-dialog').close(); 0`);
  await evaluate(`new Promise(resolve => panes.get(${JSON.stringify(paneId)}).terminal.write("\\x1b]777;workbench-agent;returned;0\\x07\\x1b[?2004l", resolve)).then(() => true)`);
  await waitFor(() => evaluate(`api.runsList().then(list => list.find(r => r.id === ${JSON.stringify(runId)})?.status === 'ended')`), 'message run ended');
  await evaluate(`api.input(${JSON.stringify(paneId)}, "Remove-Item Env:HERMIT_RUN_ID -ErrorAction SilentlyContinue\\r").then(() => true)`);
  await waitFor(() => evaluate(`Boolean(panes.get(${JSON.stringify(paneId)})?.atPrompt)`), 'message pane back at prompt', 15000);
  await evaluate(`(() => { const p = panes.get(${JSON.stringify(paneId)}); if (p?.lastResult) p.lastResult.seen = true; return true; })()`);
  await sleep(200);
};
