// A hidden tab belongs to its existing leaf. Previewing or maximizing must not redirect input.
module.exports = async ({ ui, evaluate, waitFor, assert, command, fixtures, shot }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  // 새 화면은 칸이 480px보다 좁으면 모델 단추를 ⋯ 메뉴로 옮긴다. 세 칸으로 나눠도 단추가 보이게 넓힌다.
  const wide = () => ui.next ? command('Emulation.setDeviceMetricsOverride', { width: 2200, height: 1000, deviceScaleFactor: 1, mobile: false }) : command('Emulation.clearDeviceMetricsOverride', {});
  if (ui.next) await wide();
  const modelButton = pane => `${ui.model.host(pane)}.querySelector('${ui.model.trigger}')`, modelPop = pane => `${ui.model.host(pane)}.querySelector('${ui.model.pop}')`;
  const zoomButton = ui.next ? '.pane-head [data-act=zoom]' : '.pane-zoom-badge';
  // 고정 문구: 이전 화면은 둘째 줄, 새 화면은 대상 줄 안의 작은 글자다.
  const pinText = ui.next ? '#review-task-header .review-target-pick small' : '#review-task-header .review-follow-state';
  await evaluate(`(async () => {
    if (document.body.classList.contains('panel-maximized')) {
      const max = document.querySelector('.workspace-panel[data-maximized="true"]');
      if (max) toggleMaximizedPanel(max);
      else document.body.classList.remove('panel-maximized');
    }
    return true;
  })()`);
  // 앞선 시나리오(예: tg6 재시작)가 분할 패널을 여러 개 남겼으면 1개 패인 기준으로 정리해 Peek 미니맵 셀 폭을 확보한다.
  // 한 번의 evaluate는 12초를 넘기면 끊기므로(긴 전체 실행 끝에는 느려진다) 패널 하나씩, 터미널 하나씩 나눠 한다.
  // 탭 하나 닫기가 8초를 넘으면 무엇이 멈췄는지 남기고 다음으로 간다(긴 전체 실행 끝에서만 한 번 보였다).
  for (let guard = 0; guard < 60 && await evaluate('leaves().length > 1'); guard++) {
    const step = await evaluate(`(async () => {
      const extra = leaves().at(-1)?.workArea;
      const item = extra && [...extra.tabs][0];
      if (!item) return { done: true };
      const info = { name: item.name, kind: item.panes ? 'terminal' : item.diffEntry ? 'diff' : item.isAgentChat ? 'chat' : item.file ? 'note' : 'other',
        panes: item.panes ? [...item.panes].map(p => ({ running: p.running, exited: !!p.exited, launcher: p.launcher, remote: !!p.remote })) : [] };
      // worktree 작업 탭은 닫을 때 정리 확인 대화상자를 연다. 시험 정리에서는 탭만 닫는다(폴더는 둔다).
      const closing = item.task ? closeWorkTab(item.task, { confirm: false }) : closeWorkAreaItem(item, { confirm: false });
      const result = await Promise.race([Promise.resolve(closing).then(() => 'closed'), new Promise(r => setTimeout(() => r('stuck'), 8000))]);
      if (result === 'stuck') removeWorkAreaTab?.(item);
      return { ...info, result };
    })()`);
    if (step.done) break;
    if (step.result === 'stuck') console.log('note: 탭 닫기가 멈춤 ' + JSON.stringify(step));
  }
  await evaluate(`newShellTab(${cwd}, workAreaFor()).then(p => { window.__charcoalNew = { a: p }; return true; })`);
  await evaluate(`newSplitTerminal(__charcoalNew.a.tab.workArea.panel, 'right', ${cwd}, 'powershell').then(p => { __charcoalNew.b = p; return true; })`);
  await evaluate(`newSplitTerminal(__charcoalNew.b.tab.workArea.panel, 'down', ${cwd}, 'powershell').then(p => { __charcoalNew.c = p; return true; })`);
  await evaluate(`newShellTab(${cwd}, __charcoalNew.b.tab.workArea).then(p => { __charcoalNew.d = p; return true; })`);
  await evaluate(`(async () => {
    const { a, b, c, d } = __charcoalNew;
    delete window.__charcoalNew;
    window.__charcoal = { a, b, c, d, strip: hermitAgentStrip.isEnabled(), dock: hermitComposerDock.isOpen(),
      caps: hermitComposerBar.capsCache.get('codex'), pin: hermitReviewPin.getPane() };
    hermitReviewPin.toggle(c);
    selectTab(a.tab, true);
    tasksSidebar();
    return true;
  })()`);
  try {
    await waitFor(() => evaluate('currentSplitSnapshot.rects.length === leaves().length && currentSplitSnapshot.rects.every(r=>r.width && r.height)'), 'split layout');
    const preview = await evaluate(`(() => {
      const { a,b,c } = __charcoal;
      const card = hermitPeek.open(terminalItems().find(i=>i.pane === b));
      const cells = [...card.querySelectorAll('.peek-cell')];
      const cell = p => cells[leaves().indexOf(p.tab.workArea.panel)];
      const bounds = p => cell(p).getBoundingClientRect();
      return [cells.length === leaves().length, cell(a).dataset.input, cell(b).dataset.preview,
        bounds(b).top < bounds(c).top, bounds(b).left === bounds(c).left, bounds(a).height > bounds(b).height,
        card.querySelector('.peek-meta').textContent.includes('가려짐'), currentPane() === a];
    })()`);
    assert.deepEqual(preview, [true,'true','hidden',true,true,true,true,true]);
    await shot('v3-peek-split');
    assert.equal(await evaluate('hermitReviewPin.paneIndexOf(__charcoal.c) === leaves().indexOf(__charcoal.c.tab.workArea.panel)+1'),true);
    assert.deepEqual(await evaluate(`(async () => {
      hermitPeek.close();
      const { a,c } = __charcoal, panel = a.tab.workArea.panel;
      const before = leaves().map(p=>p.getBoundingClientRect().width);
      toggleMaximizedPanel(panel);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); // 새 화면의 패널 머리는 다음 프레임에 그린다
      const restore = panel.querySelector('${zoomButton}');
      const visible = !!restore.offsetWidth;
      restore.click();
      return [visible, !panel.dataset.maximized, hermitReviewPin.getPane() === c, currentPane() === a,
        leaves().every((p,i)=>p.getBoundingClientRect().width === before[i])];
    })()`), [true,true,true,true,true]);
    await evaluate(`(() => {
      const {a} = __charcoal;
      hermitAgentStrip.setEnabled(true);
      hermitComposerDock.setOpen(false);
      Object.assign(a,{agentName:'codex', agentState:'started', nextEffort:'low'});
      hermitComposerBar.capsCache.set('codex',{model:{supported:true},effort:{supported:true,values:['low','high']}});
      ${ui.model.sync('a')};
      ${modelButton('a')}.click();
      return true;
    })()`);
    const pop = modelPop('__charcoal.a');
    await waitFor(() => evaluate(`!${pop}.querySelector('.cmp-pop-title').textContent.includes('조회 중')`), 'catalog', 30000);
    const point = await evaluate(`(() => {
      const r = ${pop}.querySelector('[data-effort=high]').getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2,button:'left',clickCount:1};
    })()`);
    await command('Input.dispatchMouseEvent',{type:'mousePressed', ...point});
    assert.equal(await evaluate(`${pop}.querySelector('[data-thumb=true]').dataset.effort`),'high');
    for (const type of ['keyDown','keyUp']) await command('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await command('Input.dispatchMouseEvent',{type:'mouseReleased', ...point});
    assert.deepEqual(await evaluate(`[${pop}.matches(':popover-open'),${pop}.querySelector('[data-thumb=true]').dataset.effort,
      __charcoal.a.nextEffort, !!__charcoal.a.modelReservation, !!${pop}.querySelector('.cmp-model-actions')]`),
      [true,'low','low',false,false]);

    // S5 V07: 세션 상세 미조회 vs 0 구분, 6개 폭 경계(399/400/599/600/799/800), 컴포저 병합 + 미조회 컨텍스트 접근점
    await evaluate(`(() => {
      const { a } = __charcoal;
      const p = ${modelPop('a')};
      if (p?.matches(':popover-open')) ${modelButton('a')}.click();
      return true;
    })()`);
    const s5Pop = await evaluate(`(() => {
      const { a } = __charcoal;
      const anchor = ${ui.next ? `a.tab.workArea.panel.querySelector('.pane-head [data-act=menu]')` : `a.section.querySelector('.agent-strip-more')`};
      const rowsOf = () => Object.fromEntries([...byId('session-info-popover').querySelectorAll('.sp-row')].map(r => [r.querySelector('.sp-key')?.textContent, r.querySelector('.sp-val')?.textContent]));
      hermitSessionPopover.open({ anchor, mode: 'terminal', provider: 'claude', session: { provider: 'claude', model: 'claude-sonnet-4-6' } });
      const missingRows = rowsOf();
      const missingHasBar = !!byId('session-info-popover').querySelector('.sp-bar-track');
      hermitSessionPopover.close();

      hermitSessionPopover.open({ anchor, mode: 'terminal', provider: 'claude', session: { provider: 'claude', model: 'claude-sonnet-4-6', input: 0, cacheRead: 128, estimatedCostUsd: 0, contextTokens: 42000 } });
      const zeroRows = rowsOf();
      const zeroHasBar = !!byId('session-info-popover').querySelector('.sp-bar-track');
      return { missingRows, missingHasBar, zeroRows, zeroHasBar };
    })()`);
    assert.equal(s5Pop.missingRows['이 세션'], '—', 'S5: 턴 누락은 0턴이 아니라 —');
    assert.equal(s5Pop.missingRows['입력 / 출력'], '—');
    assert.equal(s5Pop.missingRows['API 환산 어림값'], '—');
    assert.equal(s5Pop.missingHasBar, false, 'S5: 컨텍스트 미조회 시 막대 숨김');
    assert.equal(s5Pop.zeroRows['이 세션'], '—');
    assert.equal(s5Pop.zeroRows['입력 / 출력'], '0 / —');
    assert.equal(s5Pop.zeroRows['캐시 읽기 / 쓰기'], '128 / —');
    assert.equal(s5Pop.zeroRows['API 환산 어림값'], '≈$0.00');
    assert.equal(s5Pop.zeroRows['컨텍스트'], '42k 토큰');
    assert.equal(s5Pop.zeroHasBar, false, 'S5: 창 크기 미확인 시 비율 막대 숨김');
    await shot('s5-popover-zero-vs-missing');

    const s5SmallCost = await evaluate(`(() => {
      const { a } = __charcoal;
      const anchor = ${ui.next ? `a.tab.workArea.panel.querySelector('.pane-head [data-act=menu]')` : `a.section.querySelector('.agent-strip-more')`};
      hermitSessionPopover.close();
      hermitSessionPopover.open({ anchor, mode: 'terminal', provider: 'claude', session: { provider: 'claude', model: 'claude-sonnet-4-6', turns: 0, input: 100, output: 0, estimatedCostUsd: 0.005, contextTokens: 42000, contextWindow: 200000 } });
      const rows = Object.fromEntries([...byId('session-info-popover').querySelectorAll('.sp-row')].map(r => [r.querySelector('.sp-key')?.textContent, r.querySelector('.sp-val')?.textContent]));
      const barWidth = byId('session-info-popover').querySelector('.sp-bar-fill')?.style.width || '';
      hermitSessionPopover.close();
      return { rows, barWidth };
    })()`);
    assert.equal(s5SmallCost.rows['이 세션'], '0턴');
    assert.equal(s5SmallCost.rows['입력 / 출력'], '100 / 0');
    assert.equal(s5SmallCost.rows['API 환산 어림값'], '≈<$0.01');
    assert.equal(s5SmallCost.rows['컨텍스트'], '42k / 200k (21%)');
    assert.equal(s5SmallCost.barWidth, '21%');

    // S5 폭 경계(399/400/599/600/799/800) + 399px 권한 메뉴·상태 문구 + 컴포저 병합 미조회 컨텍스트 진입
    await evaluate(`(() => {
      const { a, c } = __charcoal;
      Object.assign(a, { agentName: 'claude', agentState: 'started', nextModel: 'opus', nextEffort: 'high' });
      Object.assign(c, { agentName: 'codex', agentState: 'started' });
      hermitSessions.setForTest(a.id, { provider: 'claude', model: 'claude-sonnet-4-6', contextTokens: 84000, contextWindow: 200000, turns: 12, input: 4000, output: 9000, estimatedCostUsd: 0.42 });
      hermitAgentStrip.syncAll();
      return true;
    })()`);
    if (ui.next) {
      // 새 화면의 패널 머리: 폭 단계마다 넘치지 않고, 480px부터 모델 단추가 있고, 고른 모델이 아직 적용되지 않았다는 말이 남는다.
      const checks = await evaluate(`(async () => {
        const { a } = __charcoal, panel = a.tab.workArea.panel, head = panel.querySelector('.pane-head'), prev = panel.style.cssText, out = [];
        const seen = node => Boolean(node?.getClientRects().length);
        for (const w of [339, 340, 479, 480, 679, 680]) {
          panel.style.flex = 'none'; panel.style.width = w + 'px';
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          hermitPaneHead.sync(a.tab.workArea);
          const pending = head.querySelector('.ph-pending');
          out.push({ w, client: panel.clientWidth, step: head.dataset.width, height: Math.round(head.getBoundingClientRect().height), overflow: Math.max(0, head.scrollWidth - head.clientWidth), model: seen(head.querySelector('.ph-model')), menu: seen(head.querySelector('[data-act=menu]')), pending: seen(pending) ? pending.textContent : null, tip: head.querySelector('.ph-model').title });
        }
        // 좁으면 권한 메뉴가 ⋯ 옆에 열린다.
        panel.style.width = '399px';
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        hermitPaneHead.sync(a.tab.workArea);
        const more = head.querySelector('[data-act=menu]').getBoundingClientRect();
        const opened = hermitPaneHead.runAction(a, 'permission');
        await new Promise(r => setTimeout(r, 40));
        const box = contextMenu.getBoundingClientRect(), shown = contextMenu.matches(':popover-open');
        if (shown) contextMenu.hidePopover();
        panel.style.cssText = prev;
        hermitPaneHead.sync(a.tab.workArea);
        return { out, opened, shown, near: box.left <= more.right + 1 && box.right >= more.left - 200 && Math.abs(box.top - more.bottom) < 60 };
      })()`);
      for (const row of checks.out) {
        assert.equal(row.step, row.client < 340 ? 'xs' : row.client < 480 ? 's' : row.client < 680 ? 'm' : 'l', JSON.stringify(row));
        assert.deepEqual([row.height, row.overflow, row.model, row.menu], [32, 0, row.client >= 480, true], JSON.stringify(row));
        assert.equal(row.pending, row.client >= 480 ? '다음 시작 때 적용' : null, JSON.stringify(row));
        assert.match(row.tip, /다음 시작 때 적용/);
      }
      assert.deepEqual([checks.opened, checks.shown, checks.near], [true, true, true], JSON.stringify(checks));
    } else {
    const widthChecks = await evaluate(`(async () => {
      const { a } = __charcoal;
      const strip = a.section.querySelector('.agent-strip');
      const prevStyle = a.section.style.cssText;
      const out = [];
      for (const w of [399, 400, 599, 600, 799, 800]) {
        a.section.style.flex = 'none';
        a.section.style.width = w + 'px';
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        hermitAgentStrip.syncPane(a);
        const rect = strip.getBoundingClientRect();
        const badge = strip.querySelector('.agent-strip-switch-status');
        out.push({
          w,
          narrow: strip.dataset.narrow,
          density: strip.dataset.density,
          height: Math.round(rect.height),
          overflow: Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)),
          badgeVisible: badge ? (!badge.hidden && getComputedStyle(badge).display !== 'none' && badge.offsetWidth > 0) : false
        });
      }
      // 399px에서 더보기 -> 권한 메뉴가 (8,12)가 아닌 moreBtn 근처에 열리는지 확인
      a.section.style.flex = 'none';
      a.section.style.width = '399px';
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      hermitAgentStrip.syncPane(a);
      const more = strip.querySelector('.agent-strip-more');
      const moreRect = more.getBoundingClientRect();
      more.click();
      const permItem = [...contextMenu.querySelectorAll('button[role=menuitem]')].find(b => b.textContent.startsWith('권한 모드'));
      permItem?.click();
      await new Promise(r => setTimeout(r, 40));
      const permMenuRect = contextMenu.getBoundingClientRect();
      const permAnchoredNearMore = permMenuRect.left > 20 || Math.abs(permMenuRect.left - moreRect.left) < 160;
      if (contextMenu.matches(':popover-open')) contextMenu.hidePopover();
      a.section.style.cssText = prevStyle;
      hermitAgentStrip.syncPane(a);
      return { out, permAnchoredNearMore, permMenuLeft: Math.round(permMenuRect.left), moreLeft: Math.round(moreRect.left) };
    })()`);
    for (const row of widthChecks.out) {
      assert.equal(row.height, 24, `S5 ${row.w}px 높이 24px`);
      assert.equal(row.overflow, 0, `S5 ${row.w}px 가로 넘침 없음`);
      assert.equal(row.narrow, String(row.w < 400), `S5 ${row.w}px narrow`);
      assert.equal(row.density, row.w < 600 ? 'compact' : row.w < 800 ? 'medium' : 'full', `S5 ${row.w}px density`);
      assert.equal(row.badgeVisible, true, `S5 ${row.w}px 변경 상태 문구 유지`);
    }
    assert.equal(widthChecks.permAnchoredNearMore, true, `S5 399px 권한 메뉴가 moreBtn 근처에 앵커됨 (menu=${widthChecks.permMenuLeft}, more=${widthChecks.moreLeft})`);
    }

    // 컴포저 병합 시 활성 패인 실행줄 숨김 + 비활성 패인 실행줄 유지 + 컨텍스트 미조회 세션 상세 접근
    const mergedCheck = await evaluate(`(async () => {
      const { a, c } = __charcoal;
      hermitSessions.setForTest(a.id, { provider: 'claude', model: 'claude-sonnet-4-6', turns: 2, input: 300, output: 120 });
      selectTab(a.tab, true);
      hermitComposerDock.setOpen(true);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      hermitComposerDock.sync();
      hermitAgentStrip.syncAll();
      const aStripHidden = a.section.querySelector('.agent-strip').hidden;
      const cStripHidden = c.section.querySelector('.agent-strip').hidden;
      const ctxChip = document.querySelector('#composer-dock .run-ctx');
      const ctxVisible = !!ctxChip && !ctxChip.hidden && ctxChip.offsetWidth > 0;
      const ctxLabel = ctxChip?.textContent?.trim() || '';
      ctxChip?.click();
      const popOpen = !byId('session-info-popover').hidden;
      if (${ui.next}) return { heads: [a, c].map(p => Boolean(p.tab.workArea.panel.querySelector('.pane-head').getClientRects().length)), strips: [...document.querySelectorAll('.agent-strip')].filter(n => n.getClientRects().length).length, ctxVisible, ctxLabel, popOpen };
      return { aStripHidden, cStripHidden, ctxVisible, ctxLabel, popOpen };
    })()`);
    assert.deepEqual(mergedCheck, ui.next ? { heads: [true, true], strips: 0, ctxVisible: true, ctxLabel: '—', popOpen: true } : { aStripHidden: true, cStripHidden: false, ctxVisible: true, ctxLabel: '—', popOpen: true });
    await shot('s5-composer-merged-no-ctx');
    await evaluate('hermitSessionPopover.close(); hermitComposerDock.setOpen(false); true');

    // S6 D08·D09·GUI·D11: 도구 순서/중복 ID/명시 부모, 계획 체크리스트(미승인·혼합·교체·기록만), 한글 Diff 선택/복사
    const s6Gui = await evaluate(`(async () => {
      const { a, c } = __charcoal;
      const cwd = ${cwd};
      const chat = hermitAgentChat.openLead({ cwd, provider: 'claude', area: a.tab.workArea });
      __charcoal.chat = chat;
      const plan1 = { goal: 'S6 계획 검증', nodes: [
        { id: 'n1', title: '분석', instruction: 'a', scope: { write: ['a/**'] } },
        { id: 'n2', title: '검증', instruction: 'b', scope: { write: ['b/**'] }, dependsOn: ['n1'] },
        { id: 'n3', title: '테스트', instruction: 'c', scope: { write: ['c/**'] }, dependsOn: ['n1'] },
        { id: 'n4', title: '정리', instruction: 'd', scope: { write: ['d/**'] }, dependsOn: ['n2'] }
      ] };
      const planText = '설계 검증 계획입니다.\\n\\n- 문단과 목록 폭 확인\\n\\n\`\`\`js\\n' + 'const wideCodeLine = "' + '가나다라'.repeat(40) + '";\\n\`\`\`\\n\\n\`\`\`hermit-plan\\n' + JSON.stringify(plan1) + '\\n\`\`\`\\n';
      const t1 = {
        id: 's6-t1', userText: '긴 제목과 한글 초안, 도구 병렬·중복·부모 관계, 계획 체크리스트를 점검해 줘',
        attachments: [{ name: 'diff.patch', kind: 'file' }],
        assistantText: planText,
        tools: [
          { id: 'p1', name: 'Task', input: '{"description":"상위 작업"}', output: '', done: false, isError: false, startedAt: 1000, endedAt: null },
          { id: 'c1', name: 'Read', parentId: 'p1', input: '{"file_path":"src/a.js"}', output: '', done: true, isError: false, startedAt: 1100, endedAt: 1400 },
          { id: 'dup', name: 'Bash', input: '{"command":"npm test -- a"}', output: 'ok', done: true, isError: false, startedAt: 1200, endedAt: 1500 },
          { id: 'dup', name: 'Bash', input: '{"command":"npm test -- b"}', output: 'fail', done: true, isError: true, startedAt: 1300, endedAt: 1700 }
        ],
        status: 'done', startedAt: Date.now() - 5000, durationMs: 5000
      };
      chat.turns.push(t1);
      chat.renderTurnDom(t1, { forceScroll: true });
      chat.refreshPlanCards();
      const cl = chat.tab.host.querySelector('.chat-plan-checklist');
      const proposedHidden = cl.hidden;

      // 도구 DOM: 순서 보존, 중복 ID 2행 모두 보존, 명시적 부모(c1)만 depth=1
      const stepNodes = [...chat.tab.host.querySelectorAll('.chat-work-step')];
      const stepTargets = stepNodes.map(n => n.querySelector('.chat-work-step-target')?.textContent);
      const stepDepths = stepNodes.map(n => n.dataset.depth || '0');

      // 가짜 실행(완료·검증 중·실패#2·건너뜀) 주입 -> 완료는 1/4만
      const fakeRun = {
        id: 'pipe-s6-test', status: 'running', goal: 'S6 계획 검증', parentConversationId: chat.chatId,
        nodes: [
          { id: 'n1', title: '분석', status: 'done', attempt: 1 },
          { id: 'n2', title: '검증', status: 'verifying', attempt: 1 },
          { id: 'n3', title: '테스트', status: 'failed', attempt: 2 },
          { id: 'n4', title: '정리', status: 'skipped', attempt: 1 }
        ]
      };
      const origGetRun = hermitDag.getRun;
      hermitDag.getRun = id => id === 'pipe-s6-test' ? fakeRun : origGetRun(id);
      t1.plan = { runId: 'pipe-s6-test', hash: 'h1' };
      chat.refreshPlanCards();
      const mixedChecklist = { hidden: cl.hidden, text: cl.textContent, title: cl.title };

      // 초안 입력 + 문단 폭 확인
      chat.composerBar.setValue('한글 초안 테스트');
      chat.composerBar.sync();
      const paraWidth = Math.round(chat.tab.host.querySelector('.chat-md-para')?.getBoundingClientRect().width || 0);
      const listWidth = Math.round(chat.tab.host.querySelector('.chat-md-list')?.getBoundingClientRect().width || 0);
      window.__s6OrigGetRun = origGetRun;
      return { proposedHidden, stepCount: stepNodes.length, stepTargets, stepDepths, mixedChecklist, paraWidth, listWidth };
    })()`);
    assert.equal(s6Gui.proposedHidden, true, 'S6 D09: 미승인 계획에는 가짜 0% 체크리스트 없음');
    assert.equal(s6Gui.stepCount, 4, 'S6 D08: 중복 ID 도구도 덮어쓰지 않고 4행 모두 보존');
    assert.deepEqual(s6Gui.stepDepths, ['0', '1', '0', '0'], 'S6 D08: 명시적 부모 ID(c1)만 depth 1');
    assert.equal(s6Gui.mixedChecklist.hidden, false);
    assert.ok(s6Gui.mixedChecklist.text.includes('1/4 완료 · 검증 중 검증'), 'S6 D09: done만 완료로 합산: ' + s6Gui.mixedChecklist.text);
    assert.ok(s6Gui.mixedChecklist.title.includes('✓ 분석   ◌ 검증   × 테스트 (#2)   – 정리'));
    assert.ok(s6Gui.paraWidth <= 845 && s6Gui.listWidth <= 845, `S6 GUI: 코드 블록이 섞여도 문단(${s6Gui.paraWidth})·목록(${s6Gui.listWidth}) 폭 840px 유지`);
    await shot('s6-gui-plan-tools');

    // 새 미승인 계획으로 교체 시 이전 요약 제거 + 기록만 남은 실행 확인
    const s6Replace = await evaluate(`(() => {
      const chat = __charcoal.chat;
      const cl = chat.tab.host.querySelector('.chat-plan-checklist');
      const t2 = {
        id: 's6-t2', userText: '새 계획', attachments: [], tools: [],
        assistantText: '\`\`\`hermit-plan\\n' + JSON.stringify({ goal: '새 계획', nodes: [{ id: 'x', title: '신규', instruction: 'go', scope: { write: ['x/**'] } }] }) + '\\n\`\`\`',
        status: 'done', startedAt: Date.now()
      };
      chat.turns.push(t2);
      chat.renderTurnDom(t2);
      chat.refreshPlanCards();
      const afterNewPlan = { hidden: cl.hidden, text: cl.textContent };
      t2.plan = { runId: 'pipe-gone-history', hash: 'h2' };
      chat.refreshPlanCards();
      const historyOnly = {
        hidden: cl.hidden,
        cardStatus: chat.tab.host.querySelector('[data-turn-id="s6-t2"] .plan-card-status')?.textContent || ''
      };
      hermitDag.getRun = window.__s6OrigGetRun;
      delete window.__s6OrigGetRun;
      removeWorkAreaTab(chat.tab);
      delete __charcoal.chat;
      return { afterNewPlan, historyOnly };
    })()`);
    assert.deepEqual(s6Replace.afterNewPlan, { hidden: true, text: '' }, 'S6 D09: 새 미승인 계획 교체 시 이전 요약 제거');
    assert.deepEqual(s6Replace.historyOnly, { hidden: true, cardStatus: '기록만 남은 실행' }, 'S6 D09: 기록만 남은 실행은 기존 안내 유지');

    // S6 D11: 한글·탭·긴 줄·빈 줄·원문 + 기호 Diff의 선택 텍스트에 장식 부호/줄번호 미혼입 확인
    const s6Diff = await evaluate(`(async () => {
      const { a } = __charcoal;
      const samplePatch = [
        '@@ -1,3 +1,4 @@',
        ' const base = 1;',
        '-\\tconst 이전값 = a - b; // 한글 긴 줄 테스트: ' + '가나다라마바사아자차카타파하 '.repeat(6),
        '+\\tconst 새값 = a + b; // 한글 긴 줄 테스트: ' + '가나다라마바사아자차카타파하 '.repeat(6),
        '+',
        ' export default base;'
      ].join('\\n');
      const tab = await openDiffTab(${cwd}, { name: 'korean-sample.js', kind: 'unstaged' }, a.tab.workArea);
      __charcoal.diffTab = tab;
      tab.diffBinary = null;
      tab.diffContent = samplePatch;
      localStorage.setItem('workbench.diff-mode', 'unified');
      hermitDiffTabs.render(tab);
      const addCode = tab.host.querySelector('.diff-line.add .diff-code');
      const range = document.createRange();
      range.selectNodeContents(addCode);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const selectedText = sel.toString();
      sel.removeAllRanges();
      const addBg = getComputedStyle(tab.host.querySelector('.diff-line.add')).backgroundColor;
      const delBg = getComputedStyle(tab.host.querySelector('.diff-line.remove')).backgroundColor;
      const beforeContent = getComputedStyle(addCode, '::before').content;
      const lineHeight = tab.host.querySelector('.diff-line.add').getBoundingClientRect().height;
      return { selectedText, addBg, delBg, beforeContent, lineHeight };
    })()`);
    assert.ok(s6Diff.selectedText.startsWith('\tconst 새값 = a + b;'), 'S6 D11: 선택 원문에 장식 +/줄번호 없고 원문 탭과 + 기호 보존: ' + JSON.stringify(s6Diff.selectedText.slice(0, 30)));
    assert.equal(s6Diff.beforeContent.includes('+'), true, 'S6 D11: 장식 +는 CSS ::before로 분리');
    await shot('s6-diff-korean-unified');
    await evaluate(`(() => {
      if (__charcoal.diffTab) removeWorkAreaTab(__charcoal.diffTab);
      delete __charcoal.diffTab;
      selectTab(__charcoal.a.tab, true);
      return true;
    })()`);

    // S1·S2 잔여 결함 검증: (1) 작은 회색 글자/포커스 대비 측정, (2) 420px 미만 시작 환경 툴팁·aria-description 복구,
    // (3) Peek 승인 세대 교체 + 원문 선택 동시 유지, (4) 고정 대상 종료 시 자동 해제
    const s1s2Check = await evaluate(`(async () => {
      const { a, b, c } = __charcoal;
      const lum = rgb => {
        const m = rgb.match(/\\d+/g).slice(0, 3).map(v => {
          const x = Number(v) / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
      };
      const contrast = (fg, bg) => {
        const probe = document.createElement('span');
        probe.style.color = fg;
        probe.style.backgroundColor = bg;
        document.body.append(probe);
        const cs = getComputedStyle(probe);
        const l1 = lum(cs.color), l2 = lum(cs.backgroundColor);
        probe.remove();
        return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
      };
      const faintOnPopover = contrast('var(--faint-foreground)', 'var(--popover)');
      const faintOnCanvas = contrast('var(--faint-foreground)', 'var(--canvas)');
      const ringOnSidebar = contrast('var(--ring)', 'var(--sidebar)');

      // <420px 환경 라벨 숨김 + 탭 제목 툴팁/aria-description 확인
      const tabBtn = a.tab.workArea.strip.querySelector('.work-tab[data-active=true] .work-tab-select');
      const envTitleHasStart = tabBtn?.title?.includes('시작 환경 · ') ?? false;
      const envAriaDesc = tabBtn?.getAttribute('aria-description') || '';

      // Peek 승인 세대 교체 시 원문 선택 유지
      const prevRunId = b.runId;
      b.runId = 'run-peek-gen-test';
      b.agentName = 'claude';
      b.agentState = 'started';
      b.hookState = 'waiting';
      b.waitingKind = 'permission';
      liveRuns.set(b.runId, { id: b.runId, status: 'waiting', waitKind: 'permission', waitSeq: 1 });
      const card = hermitPeek.open(terminalItems().find(i => i.pane === b));
      const pre = card.querySelector('.peek-screen');
      pre.textContent = '승인 요청 원문 라인 1\\n승인 요청 원문 라인 2';
      const range = document.createRange();
      range.selectNodeContents(pre.firstChild);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      // 새 화면은 요청 원문을 모르면 '허용' 대신 '내용 확인'을 둔다(전체를 봐야 허용할 수 있다).
      const beforeAllow = card.querySelector('.peek-actions [data-decision=${ui.next ? 'review' : 'allow'}]');
      liveRuns.set(b.runId, { id: b.runId, status: 'waiting', waitKind: 'permission', waitSeq: 2 });
      await new Promise(r => setTimeout(r, 320));
      const afterAllow = card.querySelector('.peek-actions [data-decision=${ui.next ? 'review' : 'allow'}]');
      const selPreserved = sel.toString().includes('승인 요청 원문 라인 1');
      const actionsRefreshed = !!beforeAllow && !!afterAllow && beforeAllow !== afterAllow;
      sel.removeAllRanges();
      hermitPeek.close();
      liveRuns.delete(b.runId);
      b.runId = prevRunId;
      b.hookState = null;

      return { faintOnPopover, faintOnCanvas, ringOnSidebar, envTitleHasStart, envAriaDesc, selPreserved, actionsRefreshed };
    })()`);
    assert.ok(s1s2Check.faintOnPopover >= 4.5, 'S1: --faint-foreground on --popover >= 4.5:1 (' + s1s2Check.faintOnPopover + ')');
    assert.ok(s1s2Check.faintOnCanvas >= 4.5, 'S1: --faint-foreground on --canvas >= 4.5:1 (' + s1s2Check.faintOnCanvas + ')');
    assert.ok(s1s2Check.ringOnSidebar >= 10, 'S1: --ring focus contrast (' + s1s2Check.ringOnSidebar + ')');
    assert.equal(s1s2Check.envTitleHasStart, true, 'S2: 탭 툴팁에 시작 환경 복구');
    assert.ok(s1s2Check.envAriaDesc.startsWith('시작 환경 · '), 'S2: 탭 aria-description에 시작 환경 복구: ' + s1s2Check.envAriaDesc);
    assert.equal(s1s2Check.selPreserved, true, 'S2 V05: 승인 세대 교체 중 Peek 원문 선택 유지');
    assert.equal(s1s2Check.actionsRefreshed, true, 'S2 V05: 승인 세대 교체 시 허용/거절 단추 새 세대로 갱신');

    // S3·S4 잔여 결함 검증: (1) 명시적 빈 efforts[] vs 미확인 vs 단일 지원값, (2) 3값(현재 A·예약 B·후보 C) + Esc 단계 복귀
    const s3s4Check = await evaluate(`(async () => {
      const { a } = __charcoal;
      Object.assign(a, { agentName: 'codex', agentState: 'started', nextModel: 'gpt-empty', nextEffort: null });
      const origAgents = window.hermitAgents;
      const origCaps = hermitComposerBar.capsCache.get('codex');
      hermitComposerBar.capsCache.set('codex', { model: { supported: true, flag: '-m' }, effort: { supported: true, flag: '-c', key: 'model_reasoning_effort', values: ['low', 'medium', 'high'] } });
      window.hermitAgents = {
        ...origAgents,
        visibleModels: () => [
          { id: 'gpt-empty', label: 'Empty Effort Model', desc: '', efforts: [] },
          { id: 'gpt-single', label: 'Single Effort Model', desc: '', efforts: ['high'] },
          { id: 'gpt-multi', label: 'Multi Effort Model', desc: '', efforts: ['low', 'high'] }
        ]
      };
      try {
        ${ui.model.sync('a')};
        const pop = ${modelPop('a')};
        ${modelButton('a')}.click();
        await new Promise(r => setTimeout(r, 80));
        const emptyNote = pop.textContent.includes('이 모델에서 지원하는 단계가 없습니다');
        const emptyBtns = pop.querySelectorAll('.cmp-effort-btn').length;
        // 단일 지원값 선택
        pop.querySelector('.cmp-model-toggle').click();
        pop.querySelector('[data-model-id="gpt-single"]').click();
        pop.querySelector('[data-effort="high"]').click();
        const singleLabel = pop.querySelector('.cmp-effort-label')?.textContent || '';
        const singleSlider = !!pop.querySelector('.cmp-effort-track[role=slider]');
        // 2단계 교집합 + 예약 B 유지 확인
        a.modelReservation = { provider: 'codex', runId: a.runId, model: 'gpt-single', effort: 'high' };
        pop.querySelector('.cmp-model-toggle').click();
        pop.querySelector('[data-model-id="gpt-multi"]').click();
        const multiLevels = [...pop.querySelectorAll('.cmp-effort-track .cmp-effort-btn')].map(b => b.dataset.effort);
        // 요약에서 Esc -> 후보 폐기, 기존 예약 B 유지
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const reservationKept = a.modelReservation?.model === 'gpt-single';
        delete a.modelReservation;
        return { emptyNote, emptyBtns, singleLabel, singleSlider, multiLevels, reservationKept };
      } finally {
        window.hermitAgents = origAgents;
        if (origCaps) hermitComposerBar.capsCache.set('codex', origCaps);
        else hermitComposerBar.capsCache.delete('codex');
      }
    })()`);
    assert.equal(s3s4Check.emptyNote, true, 'S4: 명시적 빈 efforts[]는 지원 단계 없음 문구 표시');
    assert.equal(s3s4Check.emptyBtns, 0, 'S4: 명시적 빈 efforts[]에서 CLI 추론 버튼 노출 금지');
    assert.equal(s3s4Check.singleLabel, '높음 · 고정 지원', 'S4: 단일 지원 강도는 고정 지원 라벨');
    assert.equal(s3s4Check.singleSlider, false, 'S4: 단일 지원 강도는 다단계 슬라이더 없음');
    assert.deepEqual(s3s4Check.multiLevels, ['low', 'high'], 'S4: 모델과 CLI 진단 교집합만 노출');
    assert.equal(s3s4Check.reservationKept, true, 'S4: 후보 Esc 폐기 후 기존 예약 B 유지');

    // S8 D03 Focus Mode: 장면 E(한글 초안·첨부·고정·좌우 사이드바 상태 유지) + 최대화 대상 종료 시 복귀
    const s8SceneE = await evaluate(`(async () => {
      const { a, c } = __charcoal;
      const leftCollapsedBefore = byId('workspaces-panel').dataset.collapsed;
      const rightCollapsedBefore = byId('results-panel').dataset.collapsed;
      hermitReviewPin.unpin();
      hermitReviewPin.toggle(c);
      selectTab(a.tab, true);
      hermitComposerDock.setOpen(true);
      hermitComposerDock.bar.setValue('집중 보기 한글 초안');
      hermitComposerDock.bar.addAttachment({ name: 'note.txt', path: 'note.txt', kind: 'file' });
      const panel = a.tab.workArea.panel;
      toggleMaximizedPanel(panel);
      return {
        maximized: document.body.classList.contains('panel-maximized'),
        leftSame: byId('workspaces-panel').dataset.collapsed === leftCollapsedBefore,
        rightSame: byId('results-panel').dataset.collapsed === rightCollapsedBefore,
        draftKept: hermitComposerDock.bar.getValue() === '집중 보기 한글 초안',
        attKept: hermitComposerDock.bar.getAttachments().length === 1,
        pinKept: hermitReviewPin.getPane() === c
      };
    })()`);
    assert.deepEqual(s8SceneE, { maximized: true, leftSame: true, rightSame: true, draftKept: true, attKept: true, pinKept: true });
    await shot('s8-focus-mode-active');

    const s8Exit = await evaluate(`(async () => {
      const { a, c } = __charcoal;
      a.tab.workArea.panel.querySelector('${zoomButton}').click();
      const restored = !document.body.classList.contains('panel-maximized')
        && hermitComposerDock.bar.getValue() === '집중 보기 한글 초안'
        && hermitComposerDock.bar.getAttachments().length === 1
        && hermitReviewPin.getPane() === c;
      hermitComposerDock.bar.clearInput();
      hermitComposerDock.bar.clearAttachments();
      hermitComposerDock.setOpen(false);
      // 최대화 대상 + 오른쪽 고정 대상 동시 종료 예외 테스트
      const extra = await newSplitTerminal(c.tab.workArea.panel, 'right', ${cwd}, 'powershell');
      hermitReviewPin.unpin();
      hermitReviewPin.toggle(extra);
      toggleMaximizedPanel(extra.tab.workArea.panel);
      await closePane(extra, { confirm: false });
      hermitReviewHeader.render();
      const closedPinShown = hermitReviewPin.hasClosedPin()
        && (document.querySelector('#review-task-header .review-task-name')?.textContent || '').startsWith('닫힘 · ');
      document.querySelector('#review-task-header button')?.click();
      selectTab(a.tab, true);
      hermitReviewHeader.render();
      return {
        restored,
        maxClearedOnClose: !document.body.classList.contains('panel-maximized'),
        visibleLeavesAfterClose: leaves().filter(l => l.offsetWidth > 0).length,
        closedPinShown,
        pinClearedOnClose: !hermitReviewPin.isPinned() && !hermitReviewPin.hasClosedPin(),
        followText: ${ui.next ? `document.querySelector('.review-target-pin')?.getAttribute('aria-pressed') + ':' + (document.querySelector('#review-task-header .review-target-pick strong')?.textContent === hermitSidePanel.title(terminalItems().find(i => i.pane === a)))` : `document.querySelector('${pinText}')?.textContent || ''`}
      };
    })()`);
    assert.equal(s8Exit.restored, true, 'S8: 복원 후 초안·첨부·고정 모두 유지');
    assert.equal(s8Exit.maxClearedOnClose, true, 'S8: 최대화 대상 종료 시 panel-maximized 해제');
    assert.ok(s8Exit.visibleLeavesAfterClose >= 2, 'S8: 최대화 대상 종료 후 남은 패널들이 정상 표시됨');
    assert.equal(s8Exit.closedPinShown, true, 'S2 V06·Q11: 고정 대상 종료 시 닫힘 스냅샷·고정 해제 버튼 표시');
    assert.equal(s8Exit.pinClearedOnClose, true, 'S2 V06: 고정 해제 후 고정 상태 정리');
    assert.equal(s8Exit.followText, ui.next ? 'false:true' : '활성 패인을 따라감', 'S2 V06: 고정 해제 후 활성 패인 따라감 복귀');

    // V10b: 직접 입력 오류 문구, 최근 5개 상한, 새로고침 응답 역전 폐기
    const v10b = await evaluate(`(async () => {
      const { a } = __charcoal;
      const prevRecent = localStorage.getItem('hermit-recent-models-v1');
      const prevCaps = hermitComposerBar.capsCache.get('codex');
      hermitComposerBar.capsCache.set('codex', { model: { supported: true, flag: '-m' }, effort: { supported: true, flag: '-c', key: 'model_reasoning_effort', values: ['low', 'high'] } });
      Object.assign(a, { agentName: 'codex', agentState: 'started' });
      hermitAgentStrip.setEnabled(true);
      hermitComposerDock.setOpen(false);
      selectTab(a.tab, true);
      ${ui.model.sync('a')};
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const trigger = ${modelButton('a')};
      const hostPop = document.createElement('div');
      hostPop.className = 'composer-model-popover agent-strip-popover';
      hostPop.hidden = true;
      a.section.append(hostPop);
      const resolvers = [];
      let chosen = null;
      const ctl = hermitComposerBar.createModelPopoverController({
        popoverEl: hostPop,
        triggerEl: trigger,
        mode: 'terminal',
        getContext: () => ({ pane: a, provider: 'codex', model: a.nextModel, effort: a.nextEffort, permission: 'default', session: null }),
        onConfigChange: patch => { chosen = patch; },
        onSync: () => {},
        fetchCatalog: () => new Promise(resolve => resolvers.push(resolve))
      });
      try {
        localStorage.removeItem('hermit-recent-models-v1');
        for (const id of ['custom-1', 'custom-2', 'custom-3', 'custom-4', 'custom-5', 'custom-6']) {
          hermitAgents.rememberCustomModel('codex', id);
        }
        const recentAfter6 = hermitAgents.recentCustomModels('codex');
        ctl.open();
        hostPop.querySelector('.cmp-model-toggle').click();
        // 새로고침 2회: 2번째가 먼저 오고 1번째가 늦게 와도 2번째 목록 유지
        hostPop.querySelector('.cmp-pop-title button').click();
        const r1 = resolvers[0], r2 = resolvers[1];
        r2({ source: 'cli', fetchedAt: Date.now(), models: [{ id: 'fresh-model-2', label: 'Fresh Model 2', desc: '' }] });
        await new Promise(r => setTimeout(r, 30));
        r1({ source: 'cli', fetchedAt: Date.now() - 5000, models: [{ id: 'stale-model-1', label: 'Stale Model 1', desc: '' }] });
        await new Promise(r => setTimeout(r, 30));
        const hasFresh = !!hostPop.querySelector('[data-model-id="fresh-model-2"]');
        const hasStale = !!hostPop.querySelector('[data-model-id="stale-model-1"]');
        const recentDomIds = [...hostPop.querySelectorAll('[data-model-id]')].map(el => el.dataset.modelId).filter(id => id.startsWith('custom-'));

        // 직접 입력 오류 -> 인라인 role=alert 오류 노출, 선택 안됨
        hostPop.querySelector('.cmp-pop-custom-trigger').click();
        const input = hostPop.querySelector('.cmp-pop-custom-input');
        const form = hostPop.querySelector('.cmp-pop-custom-form');
        input.value = 'bad model; rm';
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        const errEl = hostPop.querySelector('.cmp-pop-error');
        const errVisible = !!errEl && !errEl.hidden && errEl.getAttribute('role') === 'alert' && errEl.textContent.includes('1~64자');
        return { recentAfter6, hasFresh, hasStale, recentDomIds, errVisible, chosen };
      } finally {
        window.__v10bVerifyClearAndCleanup = () => {
          const input = hostPop.querySelector('.cmp-pop-custom-input');
          let errClearedOnInput = false;
          let escExitsCustomKeepsPop = false;
          if (input) {
            input.value = 'valid-model-1';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            errClearedOnInput = !!hostPop.querySelector('.cmp-pop-error')?.hidden;
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            escExitsCustomKeepsPop = !hostPop.hidden && !hostPop.querySelector('.cmp-pop-custom-input');
          }
          ctl.destroy();
          hostPop.remove();
          if (prevRecent === null) localStorage.removeItem('hermit-recent-models-v1');
          else localStorage.setItem('hermit-recent-models-v1', prevRecent);
          if (prevCaps) hermitComposerBar.capsCache.set('codex', prevCaps);
          else hermitComposerBar.capsCache.delete('codex');
          return { errClearedOnInput, escExitsCustomKeepsPop };
        };
      }
    })()`);
    assert.deepEqual(v10b.recentAfter6, ['custom-6', 'custom-5', 'custom-4', 'custom-3', 'custom-2'], 'V10b: 최근 직접 입력 5개 상한 유지');
    assert.deepEqual(v10b.recentDomIds, ['custom-6', 'custom-5', 'custom-4', 'custom-3', 'custom-2'], 'V10b: 팝오버에 최근 5개 노출');
    assert.equal(v10b.hasFresh, true, 'V10b: 최신 새로고침 응답 반영');
    assert.equal(v10b.hasStale, false, 'V10b: 늦게 도착한 이전 응답 폐기');
    assert.equal(v10b.errVisible, true, 'V10b: 잘못된 직접 입력 시 인라인 오류(role=alert) 표시');
    assert.equal(v10b.chosen, null, 'V10b: 오류 제출 시 설정 변경 없음');
    await shot('v10b-custom-error-recent5');
    const v10bClear = await evaluate('(() => { const res = window.__v10bVerifyClearAndCleanup?.(); delete window.__v10bVerifyClearAndCleanup; return res; })()');
    assert.equal(v10bClear.errClearedOnInput, true, 'V10b: 입력 수정 시 인라인 오류 즉시 해제');
    assert.equal(v10bClear.escExitsCustomKeepsPop, true, 'V10b: 직접 입력 중 Esc 시 입력 모드만 종료하고 팝오버 유지');

    await ui.showLeft();
    await ui.showAll();
    // V04: 포트 칩 + 동명 작업 + 260px 좁은 사이드바에서 이유 텍스트 보호
    const v04 = await evaluate(`(() => {
      const { a, c } = __charcoal;
      const prevW = document.body.style.getPropertyValue('--workspaces-custom');
      const prevPorts = window.hermitPortBanner?.listForPane;
      const prevA = { customName: a.tab.customName, agentName: a.agentName, agentState: a.agentState, hookState: a.hookState, detectedSummary: a.detectedSummary };
      const prevC = { customName: c.tab.customName };
      document.body.style.setProperty('--workspaces-custom', '260px');
      a.tab.customName = '동일작업';
      c.tab.customName = '동일작업';
      Object.assign(a, { agentName: 'claude', agentState: 'started', hookState: 'working', detectedSummary: '단위 테스트 실행 중' });
      hermitSessions.setForTest(a.id, { provider: 'claude', model: 'claude-opus-5-5', contextTokens: 84000, contextWindow: 200000 });
      if (window.hermitPortBanner) {
        window.hermitPortBanner.listForPane = p => p === a ? [{ url: 'http://localhost:3000', port: 3000 }] : [];
      }
      tasksSidebar();
      if (${ui.next}) {
        // 새 화면의 줄: 이름과 하는 일이 남고, 같은 이름은 다른 줄로 보이고, 포트는 그 줄의 메뉴에서 연다.
        const mine = [a, c].map(p => document.querySelector('#side-next .sn-list [data-terminal-row="' + p.id + '"]'));
        const row = mine[0], now = row.querySelector('.sn-now'), box = row.getBoundingClientRect();
        const entry = hermitMenus.rowEntries(terminalItems().find(i => i.pane === a), row.querySelector('.sn-name')).find(item => item?.[0]?.startsWith('포트 '));
        const opened = [], prevOpen = hermitPortBanner.openPreview; hermitPortBanner.openPreview = (pane, port) => opened.push([pane === a, port.port]); entry?.[1](); hermitPortBanner.openPreview = prevOpen;
        window.__v04Restore = () => { hermitPortBanner.listForPane = prevPorts; if (prevW) document.body.style.setProperty('--workspaces-custom', prevW); else document.body.style.removeProperty('--workspaces-custom');
          a.tab.customName = prevA.customName; Object.assign(a, { agentName: prevA.agentName, agentState: prevA.agentState, hookState: prevA.hookState, detectedSummary: prevA.detectedSummary }); c.tab.customName = prevC.customName; tasksSidebar(); };
        return { names: mine.map(node => node.querySelector('.sn-name').firstChild.textContent), now: now?.textContent ?? '', want: hermitSidePanel.nowText(terminalItems().find(i => i.pane === a)), width: Math.round(now?.getBoundingClientRect().width ?? 0), inside: row.querySelector('.sn-when').getBoundingClientRect().right <= box.right + 1, label: entry?.[0], opened };
      }
      const dupRows = [...document.querySelectorAll('#terminal-rows .terminal-row')].filter(r => r.querySelector('.terminal-agent')?.textContent === '동일작업');
      const rowA = dupRows.find(r => r.querySelector('.terminal-port-chip'));
      const portEl = rowA?.querySelector('.terminal-port-chip');
      const portText = portEl?.textContent || '';
      const rowRect = rowA?.getBoundingClientRect();
      const portRect = portEl?.getBoundingClientRect();
      const portUnclipped = !!rowRect && !!portRect && portRect.width >= 28 && portRect.right <= rowRect.right + 1;
      const statusEl = rowA?.querySelector('.terminal-status');
      const statusWidth = Math.round(statusEl?.getBoundingClientRect().width || 0);
      const metas = dupRows.map(r => r.querySelector('.terminal-row-meta')?.textContent || '');
      window.__v04Restore = () => {
        if (window.hermitPortBanner && prevPorts) window.hermitPortBanner.listForPane = prevPorts;
        if (prevW) document.body.style.setProperty('--workspaces-custom', prevW);
        else document.body.style.removeProperty('--workspaces-custom');
        a.tab.customName = prevA.customName;
        Object.assign(a, { agentName: prevA.agentName, agentState: prevA.agentState, hookState: prevA.hookState, detectedSummary: prevA.detectedSummary });
        c.tab.customName = prevC.customName;
        tasksSidebar();
      };
      return { dupCount: dupRows.length, portText, portUnclipped, statusText: statusEl?.textContent || '', statusWidth, metas };
    })()`);
    if (ui.next) {
      assert.deepEqual([v04.names, v04.inside, v04.label, v04.opened], [['동일작업', '동일작업'], true, '포트 3000 미리보기', [[true, 3000]]], JSON.stringify(v04));
      // 하는 일은 정리된 기록에서만 온다. 화면에서 읽은 원문 줄(도는 표시가 섞인다)은 넣지 않는다.
      assert.ok(v04.want && v04.now.startsWith(v04.want) && v04.width >= 52, JSON.stringify(v04));
    } else {
    assert.equal(v04.dupCount, 2, 'V04: 동명 작업 2개 행 모두 표시');
    assert.equal(v04.portText, ':3000', 'V04: 포트 칩 표시');
    assert.equal(v04.portUnclipped, true, 'V04: 좁은 260px에서도 포트 칩이 잘리지 않음');
    assert.ok(v04.statusText.includes('단위 테스트 실행 중'), 'V04: 이유 텍스트 유지');
    assert.ok(v04.statusWidth >= 52, 'V04: 모델·컨텍스트·포트 칩이 이유 텍스트를 가리지 않음 (width=' + v04.statusWidth + ')');
    assert.ok(v04.metas.every(m => m.includes('패널')), 'V04: 동명 작업 구분을 위해 패널 위치 메타 유지: ' + JSON.stringify(v04.metas));
    }
    await shot('v04-ports-duplicate');
    await evaluate('window.__v04Restore?.(); delete window.__v04Restore; true');

    // V06: 오른쪽 패널 고정 + 5개 탭(결과·변경·파일·검색·PR) 전 경로 순회 + 검색 필터·머리줄 메뉴
    const v06 = await evaluate(`(async () => {
      const { a } = __charcoal;
      const prevRecs = a.records;
      a.records = [
        { id: 'v06-1', label: 'npm test', command: 'npm test', text: 'FAIL case', output: 'FAIL case', ok: false, exitCode: 1, duration: 900, at: Date.now(), sourceCwd: a.cwd, selected: false },
        { id: 'v06-2', label: 'git status', command: 'git status', text: 'clean', output: 'clean', ok: true, exitCode: 0, duration: 100, at: Date.now(), sourceCwd: a.cwd, selected: false }
      ];
      hermitReviewPin.unpin();
      hermitReviewPin.toggle(a);
      if (byId('results-panel').dataset.collapsed === 'true') toggleSidebar('results-panel', false);
      const visited = [];
      for (const name of ['results', 'changes', 'files', 'search', 'github']) {
        byId('review-' + name).click();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        visited.push({
          name,
          dataset: byId('results-panel').dataset.review,
          pressed: byId('review-' + name).getAttribute('aria-pressed'),
          pinnedText: document.querySelector('${pinText}')?.textContent || ''
        });
      }
      // search 탭 포커스 확인
      byId('review-search').click();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const searchFocused = document.activeElement === byId('search-query');
      // results 탭 검색 필터 확인
      byId('review-results').click();
      await new Promise(r => requestAnimationFrame(r));
      document.querySelector('#commands .shell-records-toggle[aria-expanded=false]')?.click();
      const searchInput = byId('results-search');
      searchInput.value = 'FAIL';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      const filteredCount = document.querySelectorAll('#commands .result-card, #commands .result-row').length;
      searchInput.value = '';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      // 머리줄 ⋯ 메뉴 접근 확인
      document.querySelector('#review-task-header .review-header-more').click();
      const menuLabels = [...contextMenu.querySelectorAll('button[role=menuitem]')].map(b => b.textContent);
      if (contextMenu.matches(':popover-open')) contextMenu.hidePopover();
      a.records = prevRecs;
      renderResults();
      return { visited, searchFocused, filteredCount, hasGoTo: menuLabels.includes('이 터미널로 이동'), hasCopyPath: menuLabels.includes('폴더 경로 복사') };
    })()`);
    assert.equal(v06.visited.length, 5, 'V06: 오른쪽 5개 탭 모두 순회');
    for (const tab of v06.visited) {
      assert.equal(tab.dataset, tab.name, `V06: ${tab.name} 탭 전환`);
      assert.equal(tab.pressed, 'true', `V06: ${tab.name} aria-pressed`);
      assert.ok(tab.pinnedText.startsWith(ui.next ? '고정 · #' : '고정됨: #'), `V06: ${tab.name}에서 고정 유지 (${tab.pinnedText})`);
    }
    assert.equal(v06.searchFocused, true, 'V06: 검색 탭 진입 시 검색 입력창 포커스');
    assert.equal(v06.filteredCount, 1, 'V06: 결과 탭 검색 필터 동작');
    assert.equal(v06.hasGoTo && v06.hasCopyPath, true, 'V06: 오른쪽 머리줄 ⋯ 메뉴 항목 접근 가능');
    await shot('v06-review-5tabs');

    // V10a·V13: 좁은 1024×738 화면에서 모델 팝오버 전체 Tab / Shift+Tab 키보드 전용 순회
    await command('Emulation.setDeviceMetricsOverride', { width: 1024, height: 738, deviceScaleFactor: 1, mobile: false });
    try {
      await evaluate(`(async () => {
        const { a } = __charcoal;
        Object.assign(a, { agentName: 'codex', agentState: 'started', nextModel: null, nextEffort: null });
        hermitComposerBar.capsCache.set('codex', { model: { supported: true, flag: '-m' }, effort: { supported: true, flag: '-c', key: 'model_reasoning_effort', values: ['low', 'medium', 'high'] } });
        hermitAgentStrip.setEnabled(true);
        hermitComposerDock.setOpen(false);
        selectTab(a.tab, true);
        ${ui.model.sync('a')};
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (${ui.next}) hermitPaneHead.openModel(a.tab.workArea); else ${modelButton('a')}.click();
        const pop = ${modelPop('a')};
        pop.querySelector('.cmp-model-toggle').click();
        pop.querySelector('.cmp-pop-title button')?.focus();
        return true;
      })()`);
      const sendTab = async shift => {
        const modifiers = shift ? 8 : 0;
        for (const type of ['keyDown', 'keyUp']) {
          await command('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers });
        }
      };
      const expectedCount = await evaluate(`(() => {
        const pop = ${modelPop('__charcoal.a')};
        return [...pop.querySelectorAll('button:enabled, [tabindex="0"]')].filter(el => el.offsetParent !== null && el.tabIndex >= 0).length;
      })()`);
      const forward = [];
      for (let i = 0; i < expectedCount; i++) {
        const info = await evaluate(`(() => {
          const pop = ${modelPop('__charcoal.a')};
          const el = document.activeElement;
          const r = el?.getBoundingClientRect?.() ?? { width: 0, height: 0, left: -1, top: -1, right: 9999, bottom: 9999 };
          return {
            inPop: pop.contains(el),
            id: el?.dataset?.modelId ?? el?.dataset?.effort ?? el?.className ?? '',
            visible: r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= 1025 && r.top >= -1 && r.bottom <= 739
          };
        })()`);
        forward.push(info);
        if (i < expectedCount - 1) await sendTab(false);
      }
      const backward = [];
      for (let i = 0; i < expectedCount; i++) {
        const id = await evaluate(`(() => {
          const el = document.activeElement;
          return el?.dataset?.modelId ?? el?.dataset?.effort ?? el?.className ?? '';
        })()`);
        backward.push(id);
        if (i < expectedCount - 1) await sendTab(true);
      }
      assert.ok(expectedCount >= 6, 'V10a: 좁은 화면 팝오버에 최소 6개 이상 포커스 대상 존재 (' + expectedCount + ')');
      assert.equal(forward.every(f => f.inPop && f.visible), true, 'V10a/V13: Tab 순회 모든 항목이 팝오버·뷰포트 안에서 가시: ' + JSON.stringify(forward.filter(f => !f.inPop || !f.visible)));
      assert.deepEqual(backward, forward.map(f => f.id).reverse(), 'V10a/V13: Shift+Tab 역순이 Tab 정순과 정확히 일치');
      for (let n = 0; n < 2; n++) {
        for (const type of ['keyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      }
      assert.equal(await evaluate(`(() => { const button = ${modelButton('__charcoal.a')}; return document.activeElement === (button.getClientRects().length ? button : __charcoal.a.tab.workArea.panel.querySelector('.pane-head [data-act=menu]')); })()`), true, 'V10a: Esc 2회 후 원래 모델 버튼으로 포커스 복귀');
    } finally {
      await wide();
    }

    // V02 (D04): 이 Windows 호스트에 실제 설치된 셸 프로필(PWSH·CMD·BASH 등) 스폰 및 시작 환경 표기 확인
    const v02Real = await evaluate(`(async () => {
      const { a } = __charcoal;
      const expected = { pwsh: 'PWSH', cmd: 'CMD', gitbash: 'BASH', wsl: 'WSL' };
      const available = (window.hermitProfiles?.list?.() ?? []).filter(p => p.builtIn && expected[p.launcher]);
      // WSL은 배포판 부팅 시간이 길 수 있어 빠른 네이티브 셸(pwsh/cmd/gitbash) 위주로 스폰하고, 첫 3개까지 확인
      const targets = available.filter(p => p.launcher !== 'wsl').slice(0, 3);
      const spawned = [];
      const results = [];
      try {
        for (const prof of targets) {
          const pane = await openProfileTerminal(a.cwd, prof.id, a.tab.workArea, true);
          spawned.push(pane);
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const envText = a.tab.workArea.environment?.textContent || '';
          const activeTabBtn = a.tab.workArea.strip?.querySelector('.work-tab[data-active="true"] .work-tab-select');
          const tip = activeTabBtn?.title || '';
          const ariaDesc = activeTabBtn?.getAttribute('aria-description') || '';
          results.push({ id: prof.id, launcher: prof.launcher, want: expected[prof.launcher], envText, hasEnvTip: tip.includes('시작 환경 · ') && ariaDesc.includes('시작 환경 · ') });
        }
        window.__v02Close = async () => {
          for (const p of spawned.reverse()) {
            if (p && panes.has(p.id)) await closePane(p, { confirm: false });
          }
        };
        return { detected: available.map(p => p.id), results };
      } catch (err) {
        for (const p of spawned.reverse()) {
          if (p && panes.has(p.id)) await closePane(p, { confirm: false });
        }
        throw err;
      }
    })()`);
    assert.ok(v02Real.results.length >= 1, 'V02: 실제 설치된 보조 셸 최소 1개 이상 스폰 확인 (' + JSON.stringify(v02Real.detected) + ')');
    for (const r of v02Real.results) {
      assert.equal(r.envText, r.want, `V02: ${r.id} 시작 환경 라벨 일치 (${r.envText} !== ${r.want})`);
      assert.equal(r.hasEnvTip, true, `V02: ${r.id} 탭 툴팁에 시작 환경 포함`);
    }
    await shot('v02-real-shells');
    await evaluate('window.__v02Close ? window.__v02Close().then(() => { delete window.__v02Close; return true; }) : true');
  } finally {
    if (ui.next) await command('Emulation.clearDeviceMetricsOverride', {});
    await evaluate(`(async () => {
      const {a,b,c,d,strip,dock,caps,pin} = __charcoal;
      hermitPeek.close();
      hermitReviewPin.unpin();
      if (pin && panes.has(pin.id)) hermitReviewPin.toggle(pin);
      if (caps) hermitComposerBar.capsCache.set('codex',caps);
      else hermitComposerBar.capsCache.delete('codex');
      hermitAgentStrip.setEnabled(strip);
      hermitComposerDock.setOpen(dock);
      for (const p of [d,c,b,a]) if (p && panes.has(p.id)) await closePane(p,{confirm:false});
      delete window.__charcoal;
      return true;
    })()`);
  }
};
