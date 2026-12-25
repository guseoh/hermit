// 재분석 V2 Phase 4(협업·구조): 전달 확인(전달됨 → 확인됨), 동적 위임(대화상자 → 같은 폴더 새 작업 · 위임 관계 · 전달 기록,
// 답이 없을 때 결과 반환은 보내지 않음), 파이프라인 타임라인(화면·`hermit pipeline` 읽기 조회), 터미널별 외부 제어(허용·차단),
// 결과 비교가 모듈로 옮겨진 뒤에도 openCompare가 전역에 있는지.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

module.exports = async ({ evaluate, waitFor, sleep, shot, assert, fs, path, profile, fixtures }) => {
  const info = await evaluate('api.statusInfo()');
  const hermit = async args => (await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & "${info.script}" ${args} *>&1 | Out-String -Width 200`],
  { encoding: 'utf8', env: { ...process.env, HERMIT_STATUS_FILE: info.file } }).catch(error => error)).stdout;
  assert.equal(await evaluate('typeof openCompare === "function" && window.openCompare === openCompare'), true, '결과 비교는 모듈에서 전역으로');

  const folder = path.join(profile, 'collab');
  fs.mkdirSync(folder, { recursive: true });
  // 검증 단계는 작업 트리 지문을 남기므로 Git 폴더여야 한다.
  require('node:child_process').execFileSync('git', ['-C', folder, 'init', '-q'], { stdio: 'ignore' });
  const opened = [];
  let runId = null;
  let delegateId = null;
  let pipelineId = null;
  try {
    // 1) 전달 확인: 셸 터미널에 보낸 것으로 기록 → 그 뒤 턴이 시작되면 확인됨.
    const pane = await evaluate(`openWorkspace(${JSON.stringify(folder)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
    opened.push(pane);
    await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(pane)})?.prompt`), 'shell ready', 30000);
    const delivery = await evaluate(`window.hermitDeliveries.record({ kind: 'verify', label: 'smoke', pane: panes.get(${JSON.stringify(pane)}) }).id`);
    const stateOf = () => evaluate(`window.hermitDeliveries.list().find(item => item.id === ${JSON.stringify(delivery)})?.state`);
    assert.equal(await stateOf(), 'sent');
    runId = await evaluate(`api.runReport({ kind: 'run-start', paneId: ${JSON.stringify(pane)}, agent: 'claude' }).then(result => result?.run?.id ?? null)`);
    assert.equal(await stateOf(), 'sent', '실행만 시작한 것은 받은 것이 아니다');
    await evaluate(`api.runReport({ kind: 'turn-start', paneId: ${JSON.stringify(pane)}, runId: ${JSON.stringify(runId)} }).then(() => true)`);
    await waitFor(async () => (await stateOf()) === 'accepted', 'delivery accepted after turn start');

    // 2) 터미널별 외부 제어: 에이전트가 도는 터미널은 기본으로 거절 → 이 터미널만 허용하면 받음 → 차단하면 거절.
    await evaluate('window.hermitStatusControl.set(true)');
    const short = pane.slice(0, 8);
    const has = text => `(() => { const b = panes.get(${JSON.stringify(pane)}).terminal.buffer.active; for (let i = b.length - 1; i >= 0 && i > b.length - 60; i--) if (b.getLine(i)?.translateToString(true).includes(${JSON.stringify(text)})) return true; return false; })()`;
    assert.match(await hermit(`send ${short} Write-Output nope`), /에이전트 터미널은 따로 허용해야/);
    assert.ok(await evaluate(`terminalMenuEntries(panes.get(${JSON.stringify(pane)})).some(entry => entry?.[0] === '이 터미널 외부 제어 허용')`), '터미널 메뉴에 항목');
    await evaluate(`window.hermitStatusControl.setPaneRule(${JSON.stringify(pane)}, 'allow').then(() => true)`);
    await hermit(`send ${short} Write-Output pane-rule-allowed`);
    await waitFor(() => evaluate(has('pane-rule-allowed')), 'allowed pane receives input', 15000);
    await evaluate(`window.hermitStatusControl.setPaneRule(${JSON.stringify(pane)}, 'deny').then(() => true)`);
    assert.match(await hermit(`send ${short} Write-Output nope`), /외부 제어를 차단했습니다/);
    await evaluate(`window.hermitStatusControl.setPaneRule(${JSON.stringify(pane)}, null).then(() => window.hermitStatusControl.set(false))`);

    // 3) 동적 위임: 대화상자 → 같은 폴더의 새 작업(위임 관계) · 위임 전달 기록. 답이 없으면 결과를 보내지 않는다.
    const source = fixtures[0];
    await evaluate(`window.hermitDelegate.open(findTaskById(${JSON.stringify(source.id)})); 0`);
    await waitFor(() => evaluate(`byId('workbench-tools-dialog').open && !!document.querySelector('.delegate-form textarea[data-field=goal]')`), 'delegate dialog');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.delegate-form textarea')].map(area => area.dataset.field)`), ['goal', 'files', 'constraints', 'verify']);
    await shot('9v-delegate-dialog');
    await evaluate(`(() => { document.querySelector('.delegate-form textarea[data-field=goal]').value = '스모크 위임: 변경 리뷰';
      document.querySelector('.delegate-form select').value = 'claude';
      document.querySelector('.delegate-form form').requestSubmit(); return true; })()`);
    await waitFor(() => evaluate(`tasks.some(task => task.delegateOf === ${JSON.stringify(source.id)})`), 'delegate task created', 30000);
    delegateId = await evaluate(`tasks.find(task => task.delegateOf === ${JSON.stringify(source.id)}).id`);
    assert.deepEqual(await evaluate(`(() => { const task = findTaskById(${JSON.stringify(delegateId)}); return [task.provider, task.cwd, task.delegateGoal]; })()`),
      ['claude', source.cwd, '스모크 위임: 변경 리뷰']);
    assert.deepEqual(await evaluate(`window.hermitDeliveries.forTask(${JSON.stringify(source.id)}).filter(item => item.kind === 'delegate').map(item => [item.fromTaskId, item.toTaskId, item.state])`),
      [[source.id, delegateId, 'sent']]);
    assert.equal(await evaluate(`window.hermitDelegate.returnResult(findTaskById(${JSON.stringify(delegateId)}))`), false, '답이 없으면 보내지 않는다');

    // 4) 파이프라인 타임라인: 검증만 있는 파이프라인이 끝나면 시작·완료가 사건으로 남고, 화면과 hermit pipeline에서 보인다.
    pipelineId = await evaluate(`hermitOrchestrator.startRun({ goal: 'smoke 타임라인', cwd: ${JSON.stringify(folder)}, steps: [{ kind: 'verify', title: '검증', command: 'exit 0', profileName: '통과 시험' }] }).then(r => r.id)`);
    const runOf = `hermitOrchestrator.getRuns().find(r => r.id === ${JSON.stringify(pipelineId)})`;
    await waitFor(() => evaluate(`${runOf}?.status === 'completed'`), 'timeline pipeline completes', 30000).catch(async error => {
      throw new Error(error.message + ' ' + await evaluate(`JSON.stringify((r => r && { status: r.status, steps: r.steps.map(s => [s.status, s.error, s.output?.slice(-200)]) })(${runOf}))`));
    });
    const texts = await evaluate(`hermitOrchestrator.timeline(${runOf}).map(row => row.text)`);
    assert.ok(texts.some(text => text.startsWith('1.검증 시작')) && texts.some(text => text.startsWith('1.검증 완료')) && texts.includes('파이프라인 완료'), JSON.stringify(texts));
    await evaluate('openOrchestration(); 0');
    // O4: 타임라인은 카드의 ⋯ 메뉴에서 연다. O7: 끝난 실행은 접힌 한 줄이므로 먼저 펼친다.
    await evaluate(`hermitOrchestrationView.reveal(${JSON.stringify(pipelineId)}); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('.orch-run[data-run-id="${pipelineId}"] .run-card-more')`), 'run card in orchestration view');
    await evaluate(`(() => { document.querySelector('.orch-run[data-run-id="${pipelineId}"] .run-card-more').click(); [...contextMenu.querySelectorAll('button')].find(b => b.textContent.startsWith('타임라인'))?.click(); return true; })()`);
    await waitFor(() => evaluate(`!!document.querySelector('.orch-run[data-run-id="${pipelineId}"] .orch-timeline summary')`), 'timeline in orchestration view');
    await evaluate(`(() => { const d = document.querySelector('.orch-run[data-run-id="${pipelineId}"] .orch-timeline'); d.open = true; d.dispatchEvent(new Event('toggle')); return true; })()`);
    await shot('9v-timeline');
    // 접은 직후, toggle 사건이 오기 전에 카드를 다시 그려도 도로 펼쳐지지 않는다(접은 타임라인은 카드에서 빠진다).
    assert.deepEqual(await evaluate(`(async () => { const find = () => document.querySelector('.orch-run[data-run-id="${pipelineId}"] .orch-timeline'), box = find(); let toggled = false; box.addEventListener('toggle', () => { toggled = true; });
      box.querySelector('summary').click(); await null; hermitOrchestrationView.reveal(${JSON.stringify(pipelineId)}); return { pressed: box.open, toggled, shown: !!find() }; })()`), { pressed: false, toggled: false, shown: false }, '접은 직후 다시 그려도 접힌 채로');
    await sleep(700); // 상태 스냅숏은 0.5초에 한 번 간다.
    const detail = await hermit(`pipeline ${pipelineId}`);
    assert.match(detail, /smoke 타임라인/);
    assert.match(detail, /\+ 1\. 검증 \(통과 시험\) completed/);
    assert.match(detail, /파이프라인 완료/);
  } finally {
    await evaluate(`(async () => {
      window.hermitStatusControl.set(false);
      ${runId ? `await api.runReport({ kind: 'run-end', paneId: ${JSON.stringify(opened[0])}, runId: ${JSON.stringify(runId)} }).catch(() => {});` : ''}
      ${pipelineId ? `hermitOrchestrator.removeRun(${JSON.stringify(pipelineId)});` : ''}
      ${delegateId ? `{ const task = findTaskById(${JSON.stringify(delegateId)}); const tab = task && sessionTabs.get(task.id); if (tab) await closeTab(tab, { confirm: false });
        tasks = tasks.filter(item => item.id !== ${JSON.stringify(delegateId)}); openTasks.delete(${JSON.stringify(delegateId)}); saveOpenTasks(); persist(); tasksSidebar(); }` : ''}
      for (const id of ${JSON.stringify(opened)}) { const p = panes.get(id); if (p) await closePane(p, { confirm: false }).catch(() => {}); }
      if (byId('workbench-tools-dialog').open) byId('workbench-tools-dialog').close();
      return true; })()`).catch(() => {});
    await sleep(300);
  }
};
