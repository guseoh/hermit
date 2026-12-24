// #41 복귀·검증(고도화 §7 D2 → D1 → D4).
// D2: 검증만 있는 파이프라인 셋(프로필 없음·통과·실패)으로 '작업 완료'와 '검사 통과/실패/건너뜀(프로필 없음)'을 나눠 보이고, 보드의 검사 칩으로 거른다.
// D1: 알림 대상(run·단계·attempt)을 확인해 패인이 없으면 '마지막 실행 확인' 기록을 열고, 닫으면 원래 자리로. Alt+←로 이동 전 자리로.
// D4: 설정의 역할별 담당 표에 '다음 모델'(모델 순서) 칸.
const { execFileSync } = require('node:child_process');

module.exports = async ({ ui, evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'd41-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { windowsHide: true, stdio: 'pipe' }).toString().trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'd41@example.com');
  git('config', 'user.name', 'D41');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'first');

  const run = id => `hermitOrchestrator.getRuns().find(r => r.id === ${JSON.stringify(id)})`;
  const start = (goal, step) => evaluate(`hermitOrchestrator.startRun({ goal: ${JSON.stringify(goal)}, cwd: ${JSON.stringify(repo)}, steps: [${JSON.stringify(step)}] }).then(r => r.id)`);

  // D2: 프로필이 없으면 실패가 아니라 건너뜀으로 끝난다.
  const skipId = await start('d41 건너뜀', { kind: 'verify', title: '검증', command: '' });
  await waitFor(() => evaluate(`${run(skipId)}?.status === "completed"`), 'skipped verify completes', 30000);
  assert.deepEqual(await evaluate(`[${run(skipId)}.steps[0].status, ${run(skipId)}.steps[0].skippedReason]`), ['skipped', 'no-profile']);
  assert.equal(await evaluate(`hermitVerifyResult.verifyResult(${run(skipId)}).label`), '작업 완료 · 검사 건너뜀(프로필 없음)');
  const passId = await start('d41 통과', { kind: 'verify', title: '검증', command: 'exit 0', profileName: '통과 시험' });
  await waitFor(() => evaluate(`${run(passId)}?.status === "completed"`), 'passing verify completes', 30000);
  const failId = await start('d41 실패', { kind: 'verify', title: '검증', command: 'exit 3', profileName: '실패 시험' });
  await waitFor(() => evaluate(`${run(failId)}?.status === "failed"`), 'failing verify stops', 30000);
  assert.deepEqual(await evaluate(`(() => { const r = hermitVerifyResult.verifyResult(${run(failId)}); return [r.work, r.check]; })()`), ['done', 'failed'], '검증에서 멈춘 실행은 작업 완료 · 검사 실패');

  await evaluate('openOrchestration(); 0');
  const card = id => `document.querySelector('.orch-run[data-run-id="${id}"], .orch-past-item[data-run-id="${id}"]')`;
  await waitFor(() => evaluate(`!!${card(failId)} && !!${card(skipId)} && !!${card(passId)}`), 'runs on board', 20000);
  assert.match(await evaluate(`document.querySelector('.orch-run[data-run-id="${failId}"] .run-card-reason').textContent`), /^작업 완료 · 검사 실패 · 실패 시험/);
  assert.match(await evaluate(`document.querySelector('.orch-past-item[data-run-id="${skipId}"] .orch-past-result').textContent`), /작업 완료 · 검사 건너뜀\(프로필 없음\)/);
  const chips = await evaluate(`Object.fromEntries([...document.querySelectorAll('.orch-filter-chip')].map(chip => [chip.dataset.filter, chip.textContent]))`);
  assert.equal(chips['check-failed'], '검사 실패 1');
  assert.equal(chips['check-skipped'], '검사 건너뜀 1');
  assert.equal(chips['check-passed'], '검사 통과 1');
  await evaluate(`document.querySelector('.orch-filter-chip[data-filter=check-skipped]').click(); 0`);
  await waitFor(() => evaluate(`!!${card(skipId)} && !${card(passId)} && !${card(failId)}`), 'check-skipped filter');
  await shot('9zz-d41-check-filter');
  await evaluate(`document.querySelector('.orch-filter-chip[data-filter=all]').click(); 0`);
  await waitFor(() => evaluate(`!!${card(passId)} && !!${card(failId)}`), 'all filter');

  // D1: 셸에 있다가 알림을 누른 것처럼 연다. 검증 단계는 패인이 없으므로 '마지막 실행 확인' 기록을 열고, 닫으면 셸로 돌아온다.
  if (ui.next) await evaluate('hermitControl.close(); 0'); // 관제는 칸 위에 겹쳐 뜬다. 셸을 보던 때로 돌아간다.
  const id = await evaluate(`newShellTab(${JSON.stringify(repo)}).then(pane => pane.id)`);
  const pane = `panes.get(${JSON.stringify(id)})`;
  await waitFor(() => evaluate(`${pane}?.atPrompt === true`), 'shell prompt', 30000);
  await evaluate(`activateWorkAreaTab(${pane}.tab); ${pane}.terminal.focus(); 0`);
  const onShell = `(workAreaFor().current === ${pane}.tab && document.activeElement?.closest?.('.terminal-pane')?.dataset.paneId === ${JSON.stringify(id)})`;
  await waitFor(() => evaluate(onShell), 'shell focused');
  const attempt = await evaluate(`${run(skipId)}.steps[0].attempts`);
  await evaluate(`hermitReturnFlow.noteTarget('d41-task', { kind: 'pipeline', runId: ${JSON.stringify(skipId)}, stepIndex: 0, attempt: ${attempt} }); hermitReturnFlow.notificationOpen('d41-task'); 0`);
  await waitFor(() => evaluate(`byId('workbench-tools-dialog').open && byId('workbench-tools-title').textContent.startsWith('마지막 실행 확인')`), 'last run record');
  const rows = await evaluate(`Object.fromEntries([...document.querySelectorAll('.return-record-rows dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent]))`);
  assert.equal(rows['실행'], 'd41 건너뜀');
  assert.equal(rows['상태'], '건너뜀(프로필 없음)');
  assert.equal(rows['시도'], attempt + '회째');
  assert.match(await evaluate(`document.querySelector('.return-record-why').textContent`), /패인이 닫혀/);
  await shot('9zz-d41-last-run');
  await evaluate(`byId('workbench-tools-dialog').close(); 0`);
  await waitFor(() => evaluate(onShell), 'back to shell after record');

  // 이전 시도의 알림이면 그 시도라는 것을 알리고 기록을 연다.
  await evaluate(`hermitReturnFlow.noteTarget('d41-old', { kind: 'pipeline', runId: ${JSON.stringify(skipId)}, stepIndex: 0, attempt: ${attempt - 1} }); hermitReturnFlow.notificationOpen('d41-old'); 0`);
  await waitFor(() => evaluate(`byId('workbench-tools-dialog').open && /이전|${attempt - 1}회째 시도/.test(document.querySelector('.return-record-why')?.textContent ?? '')`), 'stale attempt record');
  await evaluate(`byId('workbench-tools-dialog').close(); 0`);
  await waitFor(() => evaluate(onShell), 'back to shell after stale record');

  // 지운 실행의 알림은 이동하지 않고 안내만.
  const gone = await evaluate(`hermitReturnFlow.open({ kind: 'pipeline', runId: 'pipe-gone', stepIndex: 0 })`);
  assert.equal(gone.ok, false);

  // Alt+←: 이동 전 자리를 남기고 다른 탭으로 갔다가 돌아온다. 돌아갈 곳이 없으면 키를 가로채지 않는다.
  await evaluate(`hermitReturnFlow.remember(); openOrchestration(); 0`);
  await waitFor(() => evaluate(ui.next ? `hermitControl.isOpen() && !${onShell}` : `workAreaFor().current?.name !== ${pane}.tab.name && !${onShell}`), 'moved away');
  const consumed = await evaluate(`(() => { const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`);
  assert.equal(consumed, true);
  await waitFor(() => evaluate(ui.next ? `${onShell} && !hermitControl.isOpen()` : onShell), 'Alt+Left returns');
  assert.equal(await evaluate('hermitReturnFlow.size'), 0);
  const passthrough = await evaluate(`(() => { const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`);
  assert.equal(passthrough, false, '돌아갈 곳이 없으면 셸이 키를 받는다');
  assert.ok((await evaluate('hermitKeybindings.notes.map(([keys]) => keys)')).includes('Alt+←'), '단축키 표에 안내');

  // D4: 역할별 담당 표의 '다음 모델' 칸이 정책에 모델 순서로 저장된다.
  await evaluate('openAppSettings(); window.hermitSettingsHub.selectTab("instructions"); 0');
  const chain = `document.querySelector('.agent-policy-table tr[data-role="implement"] .agent-policy-chain')`;
  await waitFor(() => evaluate(`!!${chain}`), 'model chain input');
  await evaluate(`(() => { const input = ${chain}; input.value = 'claude-sonnet-5-5, claude-haiku-5-5'; input.dispatchEvent(new Event('change')); return 0; })()`);
  assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem('hermit-agent-policy-v1')).roles.implement.models`), ['claude-sonnet-5-5', 'claude-haiku-5-5']);
  await waitFor(() => evaluate(`${chain}?.value === 'claude-sonnet-5-5, claude-haiku-5-5'`), 'chain rerendered');
  await evaluate(`${chain}.closest('.settings-hub-card')?.scrollIntoView(); 0`);
  await shot('9zz-d41-model-chain');
  await evaluate(`byId('app-settings').close(); localStorage.removeItem('hermit-agent-policy-v1'); 0`);

  for (const runId of [skipId, passId, failId]) await evaluate(`hermitOrchestrator.removeRun(${JSON.stringify(runId)}); 0`);
  await evaluate(`closeTab(${pane}.tab, { confirm: false }).then(() => 0)`);
};
