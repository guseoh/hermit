// U4 UI 스모크 및 캡처 시나리오:
// 채팅 작업 블록/바닥 줄, 컴포저 바(채팅·터미널·셸 숨김), 모델·세션 팝오버, 오른쪽 패널(결과/변경/고정), 좁은 폭(<400px / <260px).
module.exports = async ({ ui, evaluate, waitFor, sleep, shot, assert, fs, path, fixtures }) => {
  // 1) 채팅 탭: 사용자 입력 띠, 작업 블록(펼침/오류 끝 8줄/접힘), 턴 바닥 줄, 공용 컴포저 바, 모델·세션 팝오버
  await evaluate(`(() => {
    const cwd = ${JSON.stringify(fixtures[1].cwd)};
    // 가짜 capabilities·CLI 설정을 탭 생성 전에 먼저 주입해 비동기 IPC 응답이 테스트 캐시를 덮어쓰지 않게 한다.
    window.hermitComposerBar.capsCache.set('claude', {
      provider: 'claude', installed: true, version: '2.1.337',
      model: { supported: true, flag: '--model' },
      effort: { supported: true, flag: '--effort', values: ['low', 'medium', 'high', 'xhigh', 'max'] },
      permissionModes: { supported: true, flag: '--permission-mode', values: ['plan', 'acceptEdits', 'auto'] }
    });
    window.hermitComposerBar.cliConfigCache.set('claude', {
      at: Date.now(),
      data: { provider: 'claude', model: 'opus', effort: null, source: 'settings.json', found: true }
    });
    window.hermitSessions?.rememberAlias?.('claude', 'opus', 'claude-opus-5-5');
    const ctl = openAgentChatTab({ provider: 'claude', cwd });
    window.__u4Chat = ctl;
    window.hermitSessions?.setForTest?.(ctl.chatId, {
      provider: 'claude', sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      model: 'claude-sonnet-4-6', contextTokens: 64000, contextWindow: 200000,
      input: 18200, output: 1100, turns: 3, estimatedCostUsd: 0.42, updatedAt: Date.now() - 3000, sessionGuess: false
    });
    const t1 = {
      id: 't-u4-1', userText: '테스트 오류를 찾아 고쳐 줘', attachments: [],
      checkpoint: { ref: 'refs/workbench/checkpoints/test/1' },
      assistantText: '원인을 확인하고 수정했습니다.\\n\\n\`\`\`js\\nexport const ok = true;\\n\`\`\`',
      tools: [
        { id: 's1', name: 'Read', input: '{"file_path":"src/calc.js"}', output: '', done: true, isError: false, startedAt: 1000, endedAt: 1120 },
        { id: 's2', name: 'Bash', input: '{"command":"npm test"}', output: Array.from({ length: 12 }, (_, i) => 'FAIL line ' + (i + 1)).join('\\n'), done: true, isError: true, startedAt: 1200, endedAt: 2400 },
        { id: 's3', name: 'Edit', input: JSON.stringify({ file_path: 'src/calc.js', old_string: 'a', new_string: 'a\\nb' }), output: '', done: true, isError: false, startedAt: 2500, endedAt: 2600 }
      ],
      usage: { input: 18200, output: 1100 },
      status: 'done', startedAt: Date.now() - 12000, durationMs: 12000
    };
    ctl.turns.push(t1);
    ctl.renderTurnDom(t1, { forceScroll: true });
    ctl.composerBar.sync();
    return true;
  })()`);

  assert.equal(await evaluate('!!document.querySelector(".agent-chat-tab .chat-user-band")'), true, '사용자 입력 띠 표시');
  assert.equal(await evaluate('document.querySelector(".agent-chat-tab .chat-work-block")?.open'), true, '오류 단계가 있으면 작업 블록 자동 펼침');
  assert.equal(await evaluate('document.querySelector(".agent-chat-tab .chat-step-result[open] .chat-tool-out")?.textContent.split("\\n").length'), 8, '오류 출력 끝 8줄 자동 펼침');
  assert.ok(await evaluate('document.querySelector(".agent-chat-tab .chat-turn-foot")?.textContent.includes("입력 18.2k") && document.querySelector(".agent-chat-tab .chat-turn-foot")?.textContent.includes("이 턴 전으로")'), '턴 바닥 줄 표시');
  assert.equal(await evaluate('document.querySelector(".agent-chat-tab .composer-sel-chip.run-ctx")?.textContent.trim()'), '32%', '컨텍스트 게이지 32%');
  await shot('u4-chat-workblock');

  // 모델 팝오버 열기 (A3: 6칸 추론·매우 높음/최대 구분·기본='추가 인수 없음' + A4: CLI 기본값 실제 모델·목록 편집·방패 아이콘)
  await evaluate('document.querySelector(".agent-chat-tab .composer-sel-chip.run-model").click(); true');
  assert.equal(await evaluate('document.querySelector(".agent-chat-tab .composer-model-popover")?.hidden'), false, '모델 팝오버 열림');
  assert.deepEqual(
    await evaluate('[...document.querySelectorAll(".agent-chat-tab .cmp-effort-btn")].map(b => b.textContent)'),
    ['기본', '낮음', '중간', '높음', '매우 높음', '최대'],
    'A3: Claude 추론 6칸 분할 버튼'
  );
  assert.equal(await evaluate('document.querySelector(".agent-chat-tab .cmp-pop-preview")?.textContent'), '추가 인수 없음', 'A3/A4: 기본 선택 시 추가 인수 없음');
  assert.equal(await evaluate('document.querySelector(".agent-chat-tab .cmp-pop-preview")?.dataset.empty'), 'true', 'A4: 추가 인수 없음은 일반 글꼴');
  assert.ok(await evaluate('document.querySelector(".agent-chat-tab .composer-model-popover")?.textContent.includes("CLI 기본값 · Opus 5.5")'), 'A4: CLI 기본값 실제 모델 표시');
  assert.ok(await evaluate('!!document.querySelector(".agent-chat-tab .cmp-pop-edit-list")'), 'A4: 목록 편집 항목 존재');
  assert.ok(await evaluate('!!document.querySelector(".agent-chat-tab .composer-sel-chip.run-perm .composer-chip-ico svg")'), 'A4: 권한 칩 방패 아이콘');
  assert.equal(await evaluate('(() => { const pop = document.querySelector(".agent-chat-tab .composer-model-popover"); const tab = document.querySelector(".agent-chat-tab"); const pr = pop.getBoundingClientRect(), tr = tab.getBoundingClientRect(); const seg = pop.querySelector(".cmp-effort-seg"); const btns = [...seg.querySelectorAll(".cmp-effort-btn")]; return pr.left >= tr.left - 1 && pr.right <= tr.right + 1 && seg.scrollWidth <= seg.clientWidth + 1 && btns.every(b => b.scrollWidth <= b.clientWidth + 1) || {popover:[pr.left,pr.right],tab:[tr.left,tr.right],segment:[seg.clientWidth,seg.scrollWidth],buttons:btns.map(b=>[b.clientWidth,b.scrollWidth])}; })()'), true, 'A3: 1024px 분할 패널에서도 모델 팝오버와 추론 6칸이 잘리지 않는다');
  await shot('u4-model-popover');
  await evaluate('document.querySelector(".agent-chat-tab .composer-sel-chip.run-model").click(); true');

  // 세션 팝오버 열기(5시간·주간 한도 없음 확인 + A5 displayModel 버전 표시·원래 ID 툴팁)
  await evaluate('document.querySelector(".agent-chat-tab .composer-sel-chip.run-ctx").click(); true');
  assert.equal(await evaluate('byId("session-info-popover").hidden'), false, '세션 팝오버 열림');
  const spText = await evaluate('byId("session-info-popover").textContent');
  assert.ok(spText.includes('Sonnet 4.6'), 'A5: 세션 팝오버에 버전 포함 모델명 표시: ' + spText);
  assert.equal(await evaluate('byId("session-info-popover").querySelector(".sp-val.mono")?.title'), 'claude-sonnet-4-6', 'A5: 원래 모델 ID 툴팁');
  assert.ok(spText.includes('API 환산 어림값') && spText.includes('대화 기록'), spText);
  assert.ok(!spText.includes('주간') && !spText.includes('5시간'), '세션 팝오버에 5시간·주간 한도 금지');
  await shot('u4-session-popover');
  await evaluate('window.hermitSessionPopover.close(); true');

  // 채팅 탭 닫고 터미널 컴포저 검증(에이전트 패인 표시 vs 셸 패인 숨김)
  await evaluate('if (window.__u4Chat?.tab) removeWorkAreaTab(window.__u4Chat.tab); delete window.__u4Chat; true');

  await evaluate(`(() => {
    const taskTab = sessionTabs.get(${JSON.stringify(fixtures[1].id)});
    activateWorkAreaTab(taskTab, true);
    selectPane(taskTab.activePane, true);
    // 픽스처 터미널에는 진짜 에이전트가 뜨지 않아, 오래 돌면 'missing'이 되어 에이전트 터미널로 보이지 않는다. 이 단계에서만 실행 중으로 둔다.
    window.__u4PrevAgentState = taskTab.activePane.agentState;
    taskTab.activePane.agentState = 'started';
    hermitComposerDock.setOpen(true);
    hermitComposerDock.sync();
    return true;
  })()`);
  assert.equal(await evaluate('document.querySelector("#composer-dock .composer-selectors")?.hidden'), false, '에이전트 터미널에서는 선택 줄 노출');
  assert.equal(await evaluate('document.querySelector("#composer-dock .loc-folder")?.dataset.readonly'), 'true', '터미널 위치 칩은 읽기 전용');
  await shot('u4-terminal-composer');
  await evaluate(`(() => { const p = sessionTabs.get(${JSON.stringify(fixtures[1].id)})?.activePane; if (p) p.agentState = window.__u4PrevAgentState; delete window.__u4PrevAgentState; hermitComposerDock.sync(); return true; })()`);

  // 셸 패인에서는 선택 줄 숨김 확인
  const shellHidden = await evaluate(`(() => {
    const shell = [...panes.values()].find(p => p.launcher === 'shell' && p.tab?.workArea);
    if (!shell) return true;
    activateWorkAreaTab(shell.tab, true);
    selectPane(shell, true);
    hermitComposerDock.sync();
    return document.querySelector("#composer-dock .composer-selectors")?.hidden === true;
  })()`);
  assert.equal(shellHidden, true, '셸 패인에서는 컴포저 선택 줄 숨김');
  await evaluate('hermitComposerDock.setOpen(false); true');

  // 2) 오른쪽 패널: 40px 머리 + 고정 토글 + 통합 5칸 탭 줄(44px) + 결과 실패 카드 + 변경 탭
  await evaluate(`(() => {
    const taskTab = sessionTabs.get(${JSON.stringify(fixtures[1].id)});
    activateWorkAreaTab(taskTab, true);
    selectPane(taskTab.activePane, true);
    const p = taskTab.activePane;
    p.records = [
      { id: 'u4-r1', label: 'npm test', command: 'npm test', text: 'FAIL test/a.test.cjs\\nAssertionError: 1 !== 2', output: 'line1\\nline2\\nFAIL test/a.test.cjs\\nAssertionError: 1 !== 2', ok: false, exitCode: 1, duration: 2400, at: Date.now(), sourceCwd: p.cwd, selected: true },
      { id: 'u4-r2', label: 'git status -s', command: 'git status -s', text: 'M calc.js', output: 'M calc.js', ok: true, exitCode: 0, duration: 120, at: Date.now(), sourceCwd: p.cwd, selected: false }
    ];
    openReview('results');
    renderResults();
    window.hermitReviewHeader.render();
    return true;
  })()`);
  // 셸 재설계(shell.css)에서 오른쪽 탭 줄은 보조 막대 높이(--subbar-h)를 따른다.
  assert.equal(await evaluate('Math.round(document.querySelector("#results-panel .review-tabs").getBoundingClientRect().height) === Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("' + (ui.next ? '--review-tabs-h' : '--subbar-h') + '")))'), true, '통합 탭 줄 높이는 --subbar-h');
  await ui.showRecords();
  assert.equal(await evaluate('!!document.querySelector("#commands .result-card[data-status=failed] [data-send-to-agent=true]")'), true, '실패 카드에 에이전트 보내기 버튼 표시');

  // 패인 고정 확인
  await evaluate(`document.querySelector("#review-task-header ${ui.next ? '.review-target-pin' : '.review-pin-btn'}").click(); true`);
  assert.ok(await evaluate(ui.next ? '/^고정 · #\\d+$/.test(document.querySelector("#review-task-header .review-target-pick small")?.textContent) && document.querySelector(".review-target-pin").textContent === "고정 해제"'
    : 'document.querySelector("#review-task-header .review-follow-state")?.textContent.startsWith("고정됨: #")'), '고정 문구 표시');
  await shot('u4-right-panel-results');

  // 좁은 폭(<320px)에서는 탭 이름을 숨기고 아이콘만 보인다(dock-rail.mjs 이름 모드). 그래서 탭 줄이 넘치지 않는다.
  const savedW = await evaluate('document.body.style.getPropertyValue("--results-custom")');
  await evaluate('document.body.style.setProperty("--results-custom", "230px"); true');
  await sleep(120);
  await waitFor(() => evaluate('document.querySelector("#results-panel .review-tabs").dataset.labelMode === "icons"'), 'icon label mode');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#results-panel .review-tab-label")).display'), 'none', '좁으면 탭 이름 대신 아이콘만 보인다');
  assert.equal(await evaluate('(() => { const n = document.querySelector("#results-panel .review-tabs"); return n.scrollWidth <= n.clientWidth + 1; })()'), true, '아이콘 모드에서는 탭 줄이 넘치지 않는다');
  await shot('u4-right-panel-narrow');

  // 원복
  await evaluate(savedW ? `document.body.style.setProperty("--results-custom", ${JSON.stringify(savedW)}); true` : 'document.body.style.removeProperty("--results-custom"); true');
  await evaluate(`(() => {
    window.hermitReviewPin?.unpin();
    const taskTab = sessionTabs.get(${JSON.stringify(fixtures[1].id)});
    if (taskTab?.activePane) taskTab.activePane.records = [];
    renderResults();
    return true;
  })()`);
};
