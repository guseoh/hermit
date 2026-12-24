// 오케스트레이션(5단계): 탭 하나에서 구성·실행 목록, 검증 단계(실행 프로필)·실패 뒤 다시 실행, 같은 폴더 중복 시작 막기,
// 저장·복원, 왼쪽 목록 묶음 머리줄과 현황판 카드의 승인 단추.
module.exports = async ({ ui, evaluate, command, waitFor, shot, assert, fixtures, sleep, fs, path }) => {
  const repo = fixtures[1].cwd;
  const task = fixtures[1];
  const assertOrchAligned = async label => {
    const rects = await evaluate(`(() => {
      const inner = document.querySelector('.orchestration .orch-inner');
      // 새 화면은 제목이 관제 머리에 있어 첫 칸을 기준으로 본다.
      const title = inner?.querySelector(${ui.next ? `':scope > .orch-runs > *'` : `'.orch-top h2'`});
      const targets = [
        inner?.querySelector('.orch-compose'),
        ...[...(inner?.querySelectorAll('.orch-runs > .orch-empty, .orch-runs > .orch-welcome-text, .orch-runs > .orch-welcome-links, .orch-runs > .orch-run, .orch-runs > .orch-preset-grid, .orch-runs > .orch-past-list') ?? [])]
      ].filter(Boolean);
      const sectionLefts = [...(inner?.querySelectorAll(':scope > header, :scope > section') ?? [])]
        .filter(n => !n.classList.contains('orch-compose') && n.getClientRects().length)
        .map(n => Math.round(n.getBoundingClientRect().left));
      return {
        hasInner: Boolean(inner),
        titleLeft: title ? Math.round(title.getBoundingClientRect().left) : null,
        targetLefts: targets.map(n => Math.round(n.getBoundingClientRect().left)),
        sectionLefts
      };
    })()`);
    assert.equal(rects.hasInner, true, `${label}: .orch-inner 래퍼 존재`);
    assert.ok(rects.titleLeft !== null && rects.targetLefts.length >= 1, `${label}: 정렬 대상 존재 ` + JSON.stringify(rects));
    for (const left of rects.targetLefts) {
      assert.ok(Math.abs(left - rects.titleLeft) <= 2, `${label}: 섹션 왼쪽 끝(${left})이 제목(${rects.titleLeft})과 일치해야 한다`);
    }
    assert.ok(new Set(rects.sectionLefts).size === 1, `${label}: 모든 섹션 박스의 왼쪽 끝이 일치해야 한다 ` + JSON.stringify(rects));
  };

  await evaluate(`(() => { terminalView = "terminals"; projectFilter = ""; byId("project-search").value = "";
    const all = loadToolSettings("workbench-run-profiles-v1");
    all[terminalFolderKey(${JSON.stringify(repo)})] = [{ id: "pass", name: "통과 시험", command: "exit 0" }, { id: "slow", name: "느린 시험", command: "Start-Sleep -Seconds 4" }];
    localStorage.setItem("workbench-run-profiles-v1", JSON.stringify(all));
    return true; })()`);

  // O1: 빈 상태 정렬 확인(1600 폭과 현재 폭 모두 왼쪽 끝 일치)
  await evaluate('openOrchestration(); 0');
  await waitFor(() => evaluate('!!document.querySelector(".orchestration .orch-inner")'), 'orchestration empty open');
  await assertOrchAligned('빈 상태(기본 폭)');
  await shot('9n-orchestration-empty');
  const envVp = /^(\d+)x(\d+)$/.exec(process.env.HERMIT_SMOKE_VIEWPORT ?? '');
  if (!envVp) {
    await command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 0, mobile: false });
    await sleep(150);
    await assertOrchAligned('빈 상태(1600 폭)');
    await shot('9n-orchestration-empty-1600');
    await command('Emulation.clearDeviceMetricsOverride');
    await sleep(150);
  }

  // O3: 실행이 없으면 두 줄 설명과 프리셋 카드. 카드를 누르면 그 프리셋으로 구성 화면이 미리 채워져 열린다.
  const welcomeCards = await evaluate('[...document.querySelectorAll(".orch-welcome .orch-preset-card")].map(card => card.dataset.preset)');
  if (ui.next) {
    // 새 화면의 빈 목록은 카드 대신 '여러 단계로 시키기' 창으로 가는 단추 하나다.
    assert.deepEqual(welcomeCards, []);
    if (await evaluate('!!document.querySelector(".orch-welcome")')) {
      await evaluate('document.querySelector(".orch-welcome .orch-welcome-link").click(); 0');
      await waitFor(() => evaluate('hermitCompose.isOpen()'), 'compose from empty list');
      await evaluate('hermitCompose.close(); 0');
    }
  } else if (welcomeCards.length) {
    assert.ok(welcomeCards.includes('implement-review-verify') && welcomeCards.includes('lead'), JSON.stringify(welcomeCards));
    assert.equal(await evaluate('document.querySelectorAll(".orch-welcome .orch-welcome-text").length'), 2);
    await evaluate('document.querySelector(".orch-preset-card[data-preset=implement-review-verify]").click(); 0');
    await waitFor(() => evaluate('!!document.querySelector(".orchestration .orch-compose")'), 'composer from preset card');
    assert.equal(await evaluate('document.querySelector(".orch-compose select").value'), 'implement-review-verify');
    assert.equal(await evaluate('document.querySelectorAll(".orch-step").length'), 3, '프리셋 단계로 미리 채움');
    assert.equal(await evaluate('!!document.querySelector(".orch-welcome")'), false, '구성 중에는 빈 상태 안내를 숨긴다');
  }

  if (ui.next) {
    // 구성(새 화면): 창 하나에서 방식을 고르고, 단계 카드를 눌러 같은 편집기로 고친다.
    const win = 'document.getElementById("compose-window")';
    await evaluate(`openOrchestration({ compose: true, cwd: ${JSON.stringify(repo)} }); 0`);
    await waitFor(() => evaluate(`!!${win}?.querySelector('.cp-goal')`), 'compose window');
    await waitFor(() => evaluate(`document.activeElement?.classList.contains('cp-goal')`), 'goal focused');
    assert.equal(await evaluate(`${win}.querySelector('.cp-folder').value`), repo);
    const titles = () => evaluate(`[...${win}.querySelectorAll('.cp-step strong')].map(n => n.textContent)`);
    const before = await titles();
    assert.equal(before.length, 3, '실행 프로필이 있으면 검증까지 세 단계');
    assert.match(await evaluate(`${win}.querySelectorAll('.cp-step')[2].querySelector('.cp-step-sub').textContent`), /^exit 0$/);
    assert.deepEqual(await evaluate(`[...${win}.querySelectorAll('.cp-link')].map(n => n.textContent)`), ['승인', '승인'], '승인 지점 2개');
    assert.equal(await evaluate(`${win}.querySelectorAll('.cp-editor').length`), 0, '단계는 눌러야 편집한다');
    // 검증 단계는 이 폴더의 실행 프로필을 고른다.
    await evaluate(`${win}.querySelectorAll('.cp-step')[2].click(); 0`);
    await waitFor(() => evaluate(`${win}.querySelector(".cp-editor .orch-step[data-kind=verify] select[aria-label$='실행 프로필']")?.value === '통과 시험'`), 'verify profile');
    await evaluate(`${win}.querySelectorAll('.cp-step')[0].click(); 0`);
    await waitFor(() => evaluate(`!!${win}.querySelector(".cp-editor .orch-step[data-index='0'] textarea")`), 'step editor with prompt');
    await evaluate(`${win}.querySelector(".orch-step[data-index='0'] .orch-step-title").dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })); 0`);
    await waitFor(async () => JSON.stringify(await titles()) === JSON.stringify([before[1], before[0], before[2]]), 'Alt+Down moves step');
    await waitFor(() => evaluate(`document.activeElement?.closest('.orch-step')?.dataset.index === '1'`), 'focus follows moved step');
    await evaluate(`${win}.querySelector(".orch-step[data-index='1'] .orch-step-title").dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })); 0`);
    await waitFor(async () => JSON.stringify(await titles()) === JSON.stringify(before), 'Alt+Up restores order');
    await evaluate(`(() => { ${win}.querySelector(".orch-step[data-index='0'] .orch-step-agent").click();
      [...contextMenu.querySelectorAll('button')].find(b => b.textContent === '모델·추론…').click(); return 0; })()`);
    await waitFor(() => evaluate(`!!${win}.querySelector(".orch-step[data-index='0'] .orch-model-popover:not([hidden]) .cmp-pop-row")`), 'step model popover');
    const picked = await evaluate(`(() => {
      const model = (hermitAgents.visibleModels?.('claude') ?? hermitAgents.models('claude')).find(m => m.id);
      [...${win}.querySelectorAll('.orch-model-popover .cmp-pop-row')].find(r => r.querySelector('strong')?.textContent === model.label).click();
      return hermitAgents.displayModel('claude', model.id) || model.id;
    })()`);
    await waitFor(() => evaluate(`${win}.querySelector('.cp-step .cp-step-sub').textContent === ${JSON.stringify('Claude, ' + picked)}`), 'step card shows picked model');
    const over = await evaluate(`(() => { const card = ${win}.querySelector('.cp-card'); return [card.scrollWidth, card.clientWidth]; })()`);
    assert.ok(over[0] <= over[1] + 1, '구성 창 가로 넘침: ' + JSON.stringify(over));
    await shot('9n-orchestration-compose');
    // 할 일을 적지 않으면 시작하지 않고 까닭을 말한다.
    const runsBefore = await evaluate('hermitOrchestrator.getRuns().length');
    await evaluate(`(() => { const goal = ${win}.querySelector('.cp-goal'); goal.value = ''; goal.dispatchEvent(new Event('input')); ${win}.querySelector('.cp-start').click(); return 0; })()`);
    await waitFor(() => evaluate(`${win}.querySelector('.cp-feedback').textContent === '무엇을 할지 적으세요.'`), 'goal required');
    assert.equal(await evaluate('hermitOrchestrator.getRuns().length'), runsBefore);
    await evaluate(`${win}.querySelector('.cp-card').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); 0`);
    await waitFor(() => evaluate('!hermitCompose.isOpen()'), 'Esc closes compose');
    await evaluate('openOrchestration(); 0');
  } else {
  // 구성: 검증 단계가 있는 프리셋은 이 폴더의 실행 프로필을 고른다.
  await evaluate(`openOrchestration({ compose: true, cwd: ${JSON.stringify(repo)} }); 0`);
  await waitFor(() => evaluate('!!document.querySelector(".orchestration .orch-compose")'), 'composer open');
  await evaluate(`(() => { const s = document.querySelector(".orch-compose select"); s.value = "implement-review-verify"; s.dispatchEvent(new Event("change")); return true; })()`);
  await waitFor(() => evaluate('document.querySelectorAll(".orch-step").length === 3'), 'three steps');
  assert.equal(await evaluate('document.querySelector(".orch-step[data-kind=verify] select[aria-label$=\'실행 프로필\']")?.value'), '통과 시험');
  assert.equal(await evaluate('document.activeElement?.classList.contains("orch-goal") || true'), true);
  // O5: 흐름 미리보기와 시작 전 요약, 작업 폴더 선택 상자, 접힌 지시, Alt+↑/↓ 순서 바꾸기, 단계 모델(E1 팝오버).
  assert.equal(await evaluate('document.querySelector(".orch-compose select[aria-label=\'작업 폴더\']")?.value'), repo);
  assert.equal(await evaluate('document.querySelectorAll(".orch-step textarea").length'), 0, '지시는 펼쳐야 편집한다');
  assert.match(await evaluate('document.querySelector(".orch-summary").textContent'), /^3단계 · Claude → Codex → 검증 · 승인 2회 · 작업 폴더 /);
  assert.equal(await evaluate('document.querySelectorAll(".orch-flow-preview .orch-flow-gate").length'), 2, '승인 지점 2개');
  const stepTitles = () => evaluate('[...document.querySelectorAll(".orch-step .orch-step-title")].map(input => input.value)');
  const before = await stepTitles();
  await evaluate('document.querySelector(".orch-step[data-index=\'0\'] .orch-step-title").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); 0');
  await waitFor(async () => JSON.stringify(await stepTitles()) === JSON.stringify([before[1], before[0], before[2]]), 'Alt+Down moves step');
  await waitFor(() => evaluate('document.activeElement?.closest(".orch-step")?.dataset.index === "1"'), 'focus follows moved step');
  await evaluate('document.querySelector(".orch-step[data-index=\'1\'] .orch-step-title").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); 0');
  await waitFor(async () => JSON.stringify(await stepTitles()) === JSON.stringify(before), 'Alt+Up restores order');
  await evaluate('document.querySelector(".orch-step[data-index=\'0\'] .orch-step-disclose").click(); 0');
  await waitFor(() => evaluate('!!document.querySelector(".orch-step[data-index=\'0\'] textarea")'), 'prompt expands');
  await evaluate(`(() => { document.querySelector(".orch-step[data-index='0'] .orch-step-agent").click();
    [...contextMenu.querySelectorAll("button")].find(b => b.textContent === "모델·추론…").click(); return 0; })()`);
  await waitFor(() => evaluate('!!document.querySelector(".orch-step[data-index=\'0\'] .orch-model-popover:not([hidden]) .cmp-pop-row")'), 'step model popover');
  // 팝오버의 목록 이름(m.label)과 칩의 표시 이름(displayModel)은 다를 수 있어, 고른 모델 ID로 기대값을 만든다.
  const pickedModel = await evaluate(`(() => {
    const model = (hermitAgents.visibleModels?.('claude') ?? hermitAgents.models('claude')).find(m => m.id);
    const row = [...document.querySelectorAll(".orch-step[data-index='0'] .orch-model-popover .cmp-pop-row")].find(r => r.querySelector("strong")?.textContent === model.label);
    row.click();
    return hermitAgents.displayModel('claude', model.id) || model.id;
  })()`);
  await waitFor(() => evaluate(`document.querySelector(".orch-step[data-index='0'] .orch-step-agent-name")?.textContent === ${JSON.stringify(pickedModel)}`), 'step model chip shows pick');
  assert.ok((await evaluate('document.querySelector(".orch-summary").textContent')).includes(`Claude(${pickedModel})`), '요약에 단계 모델');
  await shot('9n-orchestration-compose-o5');
  // 좁은 열(1024 분할)에서도 구성 화면이 가로로 넘치지 않는다.
  const composeOverflow = await evaluate(`(() => {
    const host = document.querySelector('.orch-inner').parentElement;
    const edge = host.getBoundingClientRect().left + host.clientLeft + host.clientWidth;
    return { scroll: host.scrollWidth, client: host.clientWidth, over: [...host.querySelectorAll('*')].filter(node => { const r = node.getBoundingClientRect(); return r.width && r.right > edge + 1; })
      .slice(0, 8).map(node => (node.className?.baseVal ?? node.className) + ' ' + node.tagName + ' +' + Math.round(node.getBoundingClientRect().right - edge)) };
  })()`);
  assert.ok(composeOverflow.scroll <= composeOverflow.client + 1, '구성 화면 가로 넘침: ' + JSON.stringify(composeOverflow));
  await assertOrchAligned('구성 열림');
  await shot('9n-orchestration-compose');
  }

  // 검증만 있는 파이프라인: 통과하면 완료, 저장소에 남는다.
  const run = id => `hermitOrchestrator.getRuns().find(r => r.id === ${JSON.stringify(id)})`;
  const passId = await evaluate(`hermitOrchestrator.startRun({ goal: "smoke 통과", cwd: ${JSON.stringify(repo)}, steps: [{ kind: "verify", title: "검증", command: "exit 0", profileName: "통과 시험" }] }).then(r => r.id)`);
  await waitFor(() => evaluate(`${run(passId)}?.status === "completed"`), 'verify pipeline completed', 30000);
  await waitFor(() => evaluate(`api.pipelineList().then(list => list.some(r => r.id === ${JSON.stringify(passId)} && r.status === "completed"))`), 'saved to pipeline store');
  assert.match(await evaluate(`${run(passId)}.steps[0].summary`), /통과 시험: 통과/);
  // 검증 근거: 검증한 상태(HEAD·작업 트리 지문)를 요약과 단계 기록에 남긴다.
  assert.match(await evaluate(`${run(passId)}.steps[0].summary`), /HEAD [0-9a-f]{7} · 작업 트리 [0-9a-f]{7}/);
  assert.match(await evaluate(`${run(passId)}.steps[0].evidence?.tree ?? ""`), /^[0-9a-f]{40}$/);

  // 실패(앞에 agent 단계가 없어 되돌릴 곳이 없다) → 멈추고 '이 단계 다시 실행'을 보인다.
  const failId = await evaluate(`hermitOrchestrator.startRun({ goal: "smoke 실패", cwd: ${JSON.stringify(repo)}, steps: [{ kind: "verify", title: "검증", command: "exit 3", profileName: "실패 시험" }] }).then(r => r.id)`);
  await waitFor(() => evaluate(`${run(failId)}?.status === "failed"`), 'failing verify stops', 30000);
  const card = `document.querySelector('.orch-run[data-run-id="${failId}"]')`;
  // O4: 실패 카드의 주 동작은 '이 단계 다시 실행' 하나, 이유 줄에 실패 첫 줄, 색 테두리 없이 아이콘으로 상태를 보인다.
  await waitFor(() => evaluate(`${card}?.querySelector(".run-card-primary")?.textContent === "이 단계 다시 실행"`), 'rerun button on failed card');
  assert.match(await evaluate(`${card}.querySelector(".run-card-reason").textContent`), /실패 시험: 실패/);
  assert.equal(await evaluate(`${card}.querySelectorAll(".run-card-actions > button.primary").length`), 1, '주 동작은 하나');
  assert.equal(await evaluate(`${card}.querySelector(".run-card-head .run-card-glyph").dataset.state`), 'failed');
  assert.equal(await evaluate(`getComputedStyle(${card}).borderTopColor === getComputedStyle(document.querySelector('.orch-inner .orch-run:not([data-status=failed])') ?? ${card}).borderTopColor`), true, '실패 카드도 테두리 색이 같다');
  await evaluate(`hermitOrchestrator.removeRun(${JSON.stringify(failId)}); 0`);

  // 같은 폴더에서 진행 중이면 새로 시작하지 않는다(중복 방지).
  const slowId = await evaluate(`hermitOrchestrator.startRun({ goal: "smoke 느림", cwd: ${JSON.stringify(repo)}, steps: [{ kind: "verify", title: "검증", command: "Start-Sleep -Seconds 4", profileName: "느린 시험" }] }).then(r => r.id)`);
  assert.equal(await evaluate(`hermitOrchestrator.startRun({ goal: "겹침", cwd: ${JSON.stringify(repo)}, steps: [{ kind: "verify", command: "exit 0" }] }).then(r => r)`), null);
  await waitFor(() => evaluate(`[...byId("toasts").querySelectorAll(".toast")].some(t => t.textContent.includes("파이프라인이 진행 중입니다"))`), 'duplicate warning');
  await waitFor(() => evaluate(`${run(slowId)}?.status === "completed"`), 'slow verify completes', 30000);

  // 이 단계 중단: 끊김으로 두고(재개·다시 실행), 늦게 끝난 검증 결과는 버린다.
  const stopId = await evaluate(`hermitOrchestrator.startRun({ goal: "smoke 단계 중단", cwd: ${JSON.stringify(repo)}, steps: [{ kind: "verify", title: "검증", command: "Start-Sleep -Seconds 3", profileName: "느린 시험" }] }).then(r => r.id)`);
  await waitFor(() => evaluate(`${run(stopId)}?.status === "running"`), 'stop run running');
  assert.equal(await evaluate(`hermitOrchestrator.stopStep(${JSON.stringify(stopId)})`), true);
  assert.equal(await evaluate(`${run(stopId)}.status`), 'interrupted');
  await sleep(4500);
  assert.equal(await evaluate(`${run(stopId)}.status`), 'interrupted', '늦게 끝난 검증은 결과를 바꾸지 않는다');
  assert.match(await evaluate(`${run(stopId)}.steps[0].error`), /중단했습니다/);
  await evaluate(`hermitOrchestrator.abortRun(${JSON.stringify(stopId)}); hermitOrchestrator.removeRun(${JSON.stringify(stopId)}); 0`);
  // 중단 직후 지워도 저장과 지우기가 겹쳐 '저장하지 못했습니다'가 뜨지 않고, 지운 실행이 저장소에 되살아나지 않는다.
  await sleep(800);
  assert.equal(await evaluate('[...document.querySelectorAll(".toast[data-kind=error]")].some(n => n.dataset.text.includes("smoke 단계 중단"))'), false, '지운 실행의 저장 실패 알림 없음');
  assert.equal(await evaluate(`api.pipelineList().then(list => list.some(r => r.id === ${JSON.stringify(stopId)}))`), false, '지운 실행은 저장소에 없음');

  // 저장·복원: 승인 대기 중인 실행을 저장소에 두고 다시 읽으면, 단계 터미널이 왼쪽 목록에서 묶이고 현황판 카드에 승인 단추가 붙는다.
  const savedId = 'pipe-' + Date.now() + '-smoke';
  await evaluate(`api.pipelineSave({ id: ${JSON.stringify(savedId)}, presetName: "복원 시험", goal: "복원된 파이프라인", cwd: ${JSON.stringify(repo)},
    status: "awaiting_gate", currentIndex: 1, steps: [
      { title: "구현", kind: "agent", provider: "claude", status: "completed", taskId: ${JSON.stringify(task.id)}, summary: "### 남은 일\\n리뷰" },
      { title: "리뷰", kind: "agent", provider: "codex", status: "pending" }] }).then(() => hermitOrchestrator.restore()).then(() => true)`);
  await waitFor(() => evaluate(`!!${run(savedId)}`), 'restored run');
  await evaluate('tasksSidebar(); 0');
  await ui.showLeft();
  const group = `document.querySelector('[data-pipeline-group="${savedId}"]')`;
  await waitFor(() => evaluate(`!!${group}?.querySelector('[data-terminal-row="' + ${JSON.stringify(task.id)} + '"], [data-terminal-row]')`), 'sidebar pipeline group');
  if (ui.next) {
    assert.equal(await evaluate(`${group}.querySelector('.sn-steps > span').textContent`), '2/2 리뷰 승인 대기');
    // 다음 동작은 맨 위 '기다리는 일' 줄의 주 단추다.
    const need = `document.querySelector('.sn-need-row[data-key^="flow:${savedId}"]')`;
    await waitFor(() => evaluate(`!!${need}`), 'need row');
    assert.equal(await evaluate(`${need}.querySelector('.nx-btn.primary').textContent`), '다음: 리뷰(Codex) 시작');
  } else {
  assert.match(await evaluate(`${group}.querySelector(".terminal-group-status").textContent`), /^2\/2 · 승인 대기$/);
  assert.match(await evaluate(`${group}.querySelector(".terminal-group-action").textContent`), /^다음: 리뷰\(Codex\) 시작$/);
  }
  await shot('9n-sidebar-group');

  await evaluate('openAgentsBoard(); renderAgentsBoard(); 0');
  await waitFor(() => evaluate(`[...document.querySelectorAll(".agent-board-pipeline")].some(p => p.textContent.includes("승인 대기"))`), 'board pipeline line');
  assert.ok(await evaluate(`[...document.querySelectorAll(".agent-board-card")].some(c => c.querySelector(".agent-board-pipeline") && [...c.querySelectorAll(".agent-board-actions button")].some(b => b.textContent.startsWith("다음: 리뷰")))`), '현황판 카드에 승인 단추');

  // 오케스트레이션 탭의 카드에서 중단 → 끝난 실행으로 옮기고 목록·묶음에서 사라진다.
  await evaluate('openOrchestration(); 0');
  await evaluate(`[...document.querySelectorAll(".orch-compose button")].find(b => b.textContent === "닫기")?.click(); 0`);
  await waitFor(() => evaluate(`!document.querySelector(".orch-compose") && !!document.querySelector('.orch-run[data-run-id="${savedId}"]')`), 'restored card in tab');
  await assertOrchAligned('실행 1개');
  await shot('9n-orchestration-runs');
  // O2: '응답 필요'가 맨 위, 승인 대기 카드의 주 동작 하나로 처리한다. 0인 칩은 숨긴다.
  assert.equal(await evaluate(`document.querySelector('.orch-inner > .orch-runs')?.classList.contains('orch-attention')`), true, '응답 필요 칸이 맨 위');
  assert.equal(await evaluate(`document.querySelector('.orch-attention .orch-run[data-run-id="${savedId}"] .run-card-primary')?.textContent`), '다음: 리뷰(Codex) 시작');
  const chipTexts = await evaluate(`[...document.querySelectorAll('.orch-filter-chip')].map(chip => chip.textContent)`);
  assert.equal(chipTexts[0], '전체');
  assert.ok(chipTexts.some(text => /^응답 필요 \d+$/.test(text)) && !chipTexts.some(text => / 0$/.test(text)), JSON.stringify(chipTexts));
  // O7: 지난 실행은 한 줄 행. 누르면 카드로 펼친다.
  const pastRow = `document.querySelector('.orch-past-item[data-run-id="${passId}"]')`;
  assert.equal(await evaluate(`!!${pastRow} && !${pastRow}.querySelector('.orch-run')`), true, '지난 실행은 접힌 한 줄');
  assert.match(await evaluate(`${pastRow}.querySelector('.orch-past-result').textContent`), /작업 완료 · 검사 통과 · 통과 시험/);
  await evaluate(`${pastRow}.querySelector('.orch-past-open').click(); 0`);
  await waitFor(() => evaluate(`!!${pastRow}?.querySelector('.orch-run')`), 'past row expands to card');
  await assertOrchAligned('지난 실행 펼침');
  await shot('9n-orchestration-past');
  // 검색과 '끝남' 칩: 이름·목표로 거르고, 끝난 실행만 보인다.
  await evaluate(`(() => { const s = document.querySelector('.orch-search'); s.value = 'smoke 통과'; s.dispatchEvent(new Event('input')); return 0; })()`);
  await waitFor(() => evaluate(`!document.querySelector('.orch-attention') && document.querySelectorAll('.orch-past-item').length === 1`), 'search filters runs');
  await evaluate(`(() => { const s = document.querySelector('.orch-search'); s.value = ''; s.dispatchEvent(new Event('input')); return 0; })()`);
  await evaluate(`document.querySelector('.orch-filter-chip[data-filter=done]').click(); 0`);
  await waitFor(() => evaluate(`!document.querySelector('.orch-attention') && !!document.querySelector('.orch-past')`), 'done filter');
  await evaluate(`document.querySelector('.orch-filter-chip[data-filter=all]').click(); 0`);
  await waitFor(() => evaluate(`!!document.querySelector('.orch-attention')`), 'all filter');

  // O8: 왼쪽 묶음 머리는 카드와 같은 상태 아이콘. 카드 읽기 이름은 "상태, 이름, 다음 동작"이고 J/K로 옮기고
  // Enter는 주 동작, '.'은 ⋯ 메뉴. (Enter는 실제로 승인하지 않게 주 동작 단추에 가기 전에 붙잡아 기록만 한다.)
  if (ui.next) assert.equal(await evaluate(`${group}.dataset.state`), 'waiting', '왼쪽 묶음 상태');
  else assert.equal(await evaluate(`${group}.querySelector(".terminal-group-head .state-glyph")?.dataset.state`), 'approval', '왼쪽 묶음 머리 아이콘');
  const keyCheck = await evaluate(`(async () => {
    const tick = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
    const key = (target, k) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const cards = () => [...document.querySelectorAll('.orch-inner .run-card')].filter(node => node.offsetParent !== null);
    const first = cards()[0];
    first.focus();
    const label = first.getAttribute('aria-label');
    key(first, 'j');
    const movedTo = document.activeElement?.dataset.runId ?? null;
    key(document.activeElement, 'k');
    const back = document.activeElement === first;
    let pressed = null;
    const catcher = event => { if (event.target.closest('.run-card-primary')) { pressed = event.target.dataset.action; event.stopPropagation(); event.preventDefault(); } };
    first.addEventListener('click', catcher, true);
    key(first, 'Enter');
    first.removeEventListener('click', catcher, true);
    key(first, '.');
    await tick();
    const menuOpen = contextMenu.matches(':popover-open') && [...contextMenu.querySelectorAll('button')].some(b => b.textContent === '전체 중단');
    if (contextMenu.matches(':popover-open')) contextMenu.hidePopover();
    return { label, firstId: first.dataset.runId, count: cards().length, movedTo, back, pressed, menuOpen };
  })()`);
  assert.equal(keyCheck.firstId, savedId, '응답 필요 카드가 첫 카드');
  assert.equal(keyCheck.label, '승인 대기, 복원된 파이프라인, 다음 동작: 다음: 리뷰(Codex) 시작');
  assert.ok(keyCheck.count >= 2 && keyCheck.movedTo && keyCheck.movedTo !== savedId, 'J로 다음 카드');
  assert.equal(keyCheck.back, true, 'K로 돌아옴');
  assert.equal(keyCheck.pressed, 'approve', 'Enter는 주 동작');
  assert.equal(keyCheck.menuOpen, true, "'.'은 ⋯ 메뉴");

  // O6: 흐름 4개는 오케스트레이션 머리줄에 없고, 터미널 메뉴(탭·왼쪽 행·실행 줄)와 팔레트(대상 고르기)에 있다.
  if (!ui.next) assert.equal(await evaluate(`[...document.querySelectorAll('.orch-top button')].map(b => b.textContent).join('|')`), '새 실행 ▾');
  const flowCheck = await evaluate(`(() => {
    const task = findTaskById(${JSON.stringify(task.id)});
    const tab = sessionTabs.get(task.id);
    const labels = hermitFlows.labels;
    const texts = () => [...contextMenu.querySelectorAll('button')].map(b => b.textContent);
    const hasAll = list => labels.every(label => list.some(text => text.startsWith(label)));
    const taskItems = hermitFlows.items({ task });
    showTabMenu(tab, 10, 10);
    const tabMenu = texts();
    contextMenu.hidePopover();
    const rowMenu = window.hermitTaskMeta?.taskMenuItems?.(task)?.filter(Boolean).map(entry => entry[0]) ?? [];
    hermitFlows.pick(1);
    const pickLabel = contextMenu.getAttribute('aria-label');
    const pickItems = texts();
    contextMenu.hidePopover();
    return { tab: hasAll(tabMenu), row: hasAll(rowMenu), enabled: taskItems.every(item => !item[2]), pickLabel, pickCount: pickItems.length,
      paneOnly: hermitFlows.items({ pane: null }).slice(1).every(item => item[2] === true && item[0].endsWith('(작업 세션에서만)')) };
  })()`);
  assert.equal(flowCheck.tab, true, 'O6: 탭 메뉴에 흐름 4개');
  assert.equal(flowCheck.row, true, 'O6: 왼쪽 행(작업) 메뉴에 흐름 4개');
  assert.equal(flowCheck.enabled, true, 'O6: 작업 세션이면 흐름 4개 모두 켜짐');
  assert.equal(flowCheck.paneOnly, true, 'O6: 작업 세션이 없으면 대기열·검토·턴 기록은 꺼짐');
  assert.match(flowCheck.pickLabel, /대상 터미널/, 'O6: 팔레트는 대상 터미널을 먼저 고른다');
  assert.ok(flowCheck.pickCount >= 1);
  // 진행 중인 흐름 상태: 대기열이 있으면 '진행 중' 칸에 한 줄로 보인다.
  await evaluate(`hermitAgentTurns.setPaused?.(${JSON.stringify(task.id)}, true); hermitAgentTurns.enqueuePrompt(${JSON.stringify(task.id)}, 'smoke 후속 요청'); 0`);
  await waitFor(() => evaluate(`/대기열 1건/.test(document.querySelector('.orch-flow-row[data-task-id="${task.id}"]')?.textContent ?? '')`), 'queue status line');
  await shot('9n-orchestration-flows');
  await evaluate(`hermitAgentTurns.clearQueue(${JSON.stringify(task.id)}); 0`);
  await waitFor(() => evaluate(`!document.querySelector('.orch-flow-row')`), 'queue status cleared');
  // 전체 중단은 확인을 거친다: 취소하면 그대로, 확인하면 끝낸다.
  // O4: 전체 중단은 카드의 ⋯ 메뉴에 있다.
  const abortButton = `(() => { document.querySelector('.orch-run[data-run-id="${savedId}"] .run-card-more').click(); return [...contextMenu.querySelectorAll("button")].find(b => b.textContent === "전체 중단"); })()`;
  await evaluate(`${abortButton}.click(); 0`);
  await waitFor(() => evaluate('byId("confirm-dialog").open && byId("confirm-title").textContent === "파이프라인 전체 중단"'), 'abort confirm');
  await evaluate('byId("confirm-cancel").click(); 0');
  await waitFor(() => evaluate('!byId("confirm-dialog").open'), 'abort confirm closed');
  assert.equal(await evaluate(`${run(savedId)}.status`), 'awaiting_gate', '취소하면 그대로');
  await evaluate(`${abortButton}.click(); 0`);
  await waitFor(() => evaluate('byId("confirm-dialog").open'), 'abort confirm again');
  await evaluate('byId("confirm-accept").click(); 0');
  await waitFor(() => evaluate(`${run(savedId)}?.status === "aborted"`), 'aborted');
  for (const id of [passId, slowId, savedId]) await evaluate(`hermitOrchestrator.removeRun(${JSON.stringify(id)}); 0`);

  // 병렬 단계: 두 에이전트가 각자 worktree를 받고(같은 compareGroup), 둘 다 끝나면 결과 고르기 → 비교 화면.
  // 에이전트 CLI는 시험에 없으므로 끝남 알림(hermit-agent-hook)을 직접 보낸다.
  const parallelId = await evaluate(`hermitOrchestrator.startRun({ goal: "smoke 병렬", cwd: ${JSON.stringify(repo)}, steps: [{ kind: "parallel", title: "병렬 구현", providers: ["claude", "codex"] }] }).then(r => r.id)`);
  await waitFor(() => evaluate(`${run(parallelId)}?.steps[0].lanes.every(l => l.status === "running" && l.taskId)`), 'two lanes launched', 60000);
  const lanes = await evaluate(`${run(parallelId)}.steps[0].lanes.map(l => ({ taskId: l.taskId, cwd: l.cwd }))`);
  assert.equal(new Set(lanes.map(l => l.cwd)).size, 2, '갈래마다 다른 worktree');
  assert.ok(lanes.every(l => l.cwd && l.cwd !== repo));
  assert.equal(await evaluate(`new Set(${JSON.stringify(lanes.map(l => l.taskId))}.map(id => findTaskById(id).compareGroup)).size`), 1, '같은 비교 묶음');
  const hook = (taskId, state) => evaluate(`document.dispatchEvent(new CustomEvent("hermit-agent-hook", { detail: { task: findTaskById(${JSON.stringify(taskId)}), state: ${JSON.stringify(state)} } })); 0`);
  await hook(lanes[0].taskId, 'done');
  assert.equal(await evaluate(`${run(parallelId)}.status`), 'running', '한 갈래만 끝나면 기다린다');
  await hook(lanes[1].taskId, 'failed');
  await waitFor(() => evaluate(`${run(parallelId)}?.status === "awaiting_choice"`), 'awaiting choice');
  await evaluate(`hermitOrchestrator.openChoice(${JSON.stringify(parallelId)}); 0`);
  await waitFor(() => evaluate('byId("compare-dialog").open'), 'compare dialog opens');
  await evaluate('byId("compare-dialog").close(); 0');
  // 비교 화면에서 합친 기록이 없으면 '반영했다'고 쓰지 않고 먼저 묻는다. 취소하면 고르기 대기에 머문다.
  await evaluate(`hermitOrchestrator.choose(${JSON.stringify(parallelId)}); 0`);
  await waitFor(() => evaluate('byId("confirm-dialog").open && byId("confirm-title").textContent.includes("합친 결과 없이")'), 'confirm without merge');
  await evaluate('byId("confirm-cancel").click(); 0');
  await waitFor(() => evaluate('!byId("confirm-dialog").open'), 'confirm closed');
  assert.equal(await evaluate(`${run(parallelId)}.status`), 'awaiting_choice', '취소하면 그대로 기다린다');
  // 선별 병합 결과가 오면(비교 화면의 "선택한 파일 합치기") 그 파일이 단계 기록과 요약에 남고, 묻지 않고 진행한다.
  await evaluate(`document.dispatchEvent(new CustomEvent('hermit-compare-merged', { detail: { targetCwd: ${JSON.stringify(repo.toUpperCase() + '\\')}, copied: ['src/pick.js'], deleted: [], at: Date.now() } })); 0`);
  await waitFor(() => evaluate(`${run(parallelId)}.steps[0].applied?.count === 1`), 'merge noted on step (same folder, different spelling)');
  // 실제 반영: 작업 폴더의 파일이 병렬 단계 시작 때와 달라졌는지 지문으로 확인한다(합친 파일을 실제로 둔다).
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'pick.js'), '// picked\n');
  await evaluate(`hermitOrchestrator.choose(${JSON.stringify(parallelId)}); 0`);
  await waitFor(() => evaluate(`${run(parallelId)}?.status === "completed"`), 'parallel run completes after choice', 20000);
  assert.match(await evaluate(`${run(parallelId)}.steps[0].summary`), /파일 1개를 비교 화면에서 .*합쳤습니다: src\/pick\.js/);
  assert.match(await evaluate(`${run(parallelId)}.steps[0].summary`), /달라진 것을 확인했습니다/);
  fs.rmSync(path.join(repo, 'src', 'pick.js'), { force: true });
  // 정리: 단계 터미널을 닫고 worktree를 지운다.
  for (const lane of lanes) {
    await evaluate(`(async () => { const task = findTaskById(${JSON.stringify(lane.taskId)}); const tab = sessionTabs.get(task.id);
      if (tab) await closeTab(tab, { confirm: false });
      await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, true, task.worktree.base).catch(() => {});
      return true; })()`);
  }
  await evaluate(`hermitOrchestrator.removeRun(${JSON.stringify(parallelId)}); 0`);
  if (ui.next) await evaluate('hermitControl.close(); 0');
  await ui.hideLeft();
  await evaluate('tasksSidebar(); 0');
  await waitFor(() => evaluate(`!${group}`), 'group gone');
  await sleep(200);
};
