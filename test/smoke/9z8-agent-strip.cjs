// E1 스모크: 에이전트 실행 줄(패인 아래 24px 상시 표시, 셸 숨김, 컴포저 열림 시 중복 없음, 2분할 잘림 없음).
module.exports = async ({ ui, command, evaluate, waitFor, sleep, shot, assert, fixtures }) => {
  const createdPaneIds = [];
  const cwd = fixtures[0].cwd;
  const prevEnabled = await evaluate('window.hermitAgentStrip?.isEnabled?.() ?? true');
  const prevComposerOpen = await evaluate('window.hermitComposerDock?.isOpen?.() ?? false');

  // 새 화면은 실행 줄 대신 패널 머리(32px) 하나가 상태·모델·컨텍스트를 보인다. 같은 값과 같은 창을 그 자리에서 본다.
  const headOf = id => `panes.get(${JSON.stringify(id)}).tab.workArea.panel.querySelector('.pane-head')`;
  const readHead = id => evaluate(`(() => { hermitPaneHead.sync(panes.get(${JSON.stringify(id)}).tab.workArea); const head = ${headOf(id)}, shown = node => Boolean(node?.getClientRects().length); const model = head.querySelector('.ph-model'), context = head.querySelector('.ph-context');
    return { height: Math.round(head.getBoundingClientRect().height), kind: head.dataset.kind, model: shown(model) ? model.querySelector('.ph-model-name').textContent : null, effort: model.querySelector('.ph-effort').textContent,
      context: shown(context) ? context.textContent.trim() : null, level: context.dataset.level ?? '', title: context.title, overflow: Math.max(0, head.scrollWidth - head.clientWidth) }; })()`);
  const modelButton = id => `${ui.model.host(`panes.get(${JSON.stringify(id)})`)}.querySelector('${ui.model.trigger}')`;
  const modelPop = id => `${ui.model.host(`panes.get(${JSON.stringify(id)})`)}.querySelector('${ui.model.pop}')`;
  const contextButton = id => ui.next ? `${headOf(id)}.querySelector('.ph-context')` : `document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(id)} + '"] .agent-strip-ctx')`;
  if (ui.next) await command('Emulation.setDeviceMetricsOverride', { width: 2600, height: 1000, deviceScaleFactor: 1, mobile: false });

  try {
    await evaluate('window.hermitComposerDock?.setOpen?.(false); window.hermitAgentStrip?.setEnabled?.(true); true');

    // 1) 일반 셸 패인에는 에이전트 정보 대신 셸 상태(입력 가능·직전 종료 코드)만 보이는 셸 모드 줄이 뜬다(Charcoal 재설계).
    const shellPaneId = await evaluate(`(async () => {
      const p = await newShellTab(${JSON.stringify(cwd)}, workAreaFor());
      return p?.id ?? null;
    })()`);
    if (shellPaneId) createdPaneIds.push(shellPaneId);
    await sleep(150);
    if (ui.next) {
      const shell = await readHead(shellPaneId);
      assert.deepEqual([shell.model, shell.context, shell.overflow], [null, null, 0], '셸에는 모델·컨텍스트가 없다');
      assert.equal(await evaluate('[...document.querySelectorAll(".agent-strip")].some(node => node.getClientRects().length)'), false, '실행 줄은 새 화면에 없다');
    } else assert.deepEqual(
      await evaluate(`(() => { const s = document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]');
        return { hidden: s?.hidden, mode: s?.dataset.mode, agentPart: s?.querySelector('.agent-strip-left')?.hidden ?? true }; })()`),
      { hidden: false, mode: 'shell', agentPart: true },
      'E1: 셸 패인은 셸 모드 줄만 보이고 에이전트 정보는 숨긴다'
    );

    // 2) Claude 실행 중 패인: 모델·추론·컨텍스트(경고/위험)·세션 사용량·어림값·상태 아이콘 표시
    await evaluate(`(() => {
      const p = panes.get(${JSON.stringify(shellPaneId)});
      p.agentState = 'started';
      p.agentName = 'claude';
      p.nextModel = 'opus';
      p.nextEffort = 'xhigh';
      p.hookState = 'working';
      window.hermitSessions?.setForTest?.(p.id, {
        provider: 'claude',
        model: 'claude-opus-5-5',
        contextTokens: 84000,
        contextWindow: 200000,
        turns: 23,
        input: 1200000,
        output: 48000,
        estimatedCostUsd: 3.1
      });
      window.hermitAgentStrip?.syncPane?.(p);
      return true;
    })()`);
    await sleep(120);

    const claudeInfo = await evaluate(`(() => {
      const s = document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]');
      if (!s) return null;
      const rect = s.getBoundingClientRect();
      return {
        hidden: s.hidden,
        height: Math.round(rect.height),
        modelText: s.querySelector('.agent-strip-model .agent-strip-label')?.textContent || '',
        ctxPct: s.querySelector('.agent-strip-ctx-pct')?.textContent || '',
        ctxDetail: s.querySelector('.agent-strip-ctx-detail')?.textContent || '',
        ctxLevel: s.querySelector('.agent-strip-ctx')?.dataset.level || '',
        usageText: s.querySelector('.agent-strip-usage')?.textContent || '',
        usageTitle: s.querySelector('.agent-strip-usage')?.title || '',
        hasStateIcon: !!s.querySelector('.agent-strip-state svg.status-svg-working'),
        overflow: Math.max(0, s.scrollWidth - s.clientWidth)
      };
    })()`);
    if (ui.next) {
      const head = await readHead(shellPaneId);
      assert.deepEqual([head.kind, head.model, head.effort, head.level, head.overflow], ['working', 'Opus 5.5', '매우 높음', 'ok', 0], JSON.stringify(head));
      assert.match(head.context, /42%/);
      assert.match(head.title, /84,000.*200,000/, '자세한 수는 말풍선에: ' + head.title);
      assert.ok([32, 30].includes(head.height), '머리 높이: ' + head.height);
    } else {
    assert.equal(claudeInfo.hidden, false, 'E1: 에이전트 패인에 실행 줄 표시');
    // 실행 줄은 24px이다(workspace.css .agent-strip, 2026-12-22).
    assert.equal(claudeInfo.height, 24, 'E1: 높이 24px');
    assert.match(claudeInfo.modelText, /Opus 5\.5.*매우 높음/, 'E1: A5 모델 버전 + 추론 수준 표시: ' + claudeInfo.modelText);
    assert.equal(claudeInfo.ctxPct, '42%');
    assert.equal(claudeInfo.ctxDetail, '84k/200k');
    assert.equal(claudeInfo.ctxLevel, 'ok');
    assert.match(claudeInfo.usageText, /23턴.*입력 1\.2M.*출력 48k.*≈\$3\.10 어림값/);
    assert.match(claudeInfo.usageTitle, /구독 요금제와 무관/);
    assert.equal(claudeInfo.hasStateIcon, true, 'E1: 줄 맨 앞 B1 상태 아이콘');
    assert.equal(claudeInfo.overflow, 0, 'E1: 가로 넘침 없음');
    }

    await shot('e1-agent-strip');
    const draftCheck = await evaluate(`(() => {
      const p = panes.get(${JSON.stringify(shellPaneId)});
      ${modelButton(shellPaneId)}.click();
      const pop = ${modelPop(shellPaneId)};
      pop.querySelector('.cmp-model-toggle').click();
      const row = [...pop.querySelectorAll('.cmp-pop-row')].find(b=>b.dataset.modelId==='sonnet');
      row?.click();
      pop.querySelector('.cmp-effort-btn[data-effort=low]')?.click();
      return [pop.matches(':popover-open'), p.nextModel, !!row && row.dataset.modelId==='sonnet', !!pop.querySelector('.cmp-model-summary')];
    })()`);
    assert.deepEqual(draftCheck,[true,'opus',true,true]);
    await shot('t15-model-draft');
    await evaluate(`document.querySelector('${ui.model.pop}:popover-open .cmp-model-actions button').click(); true`);

    // 넓은 폭(>= 420px) 확인을 위해 잠시 패널을 최대화해 전체 항목(권한·84k/200k·턴/입출력/어림값) 표시와 넘침 없음 확인
    await evaluate('if (leaves().length > 1) toggleMaximizedPanel(workAreaFor().panel); true');
    if (!ui.next) {
    // 폭 판정은 ResizeObserver → rAF 뒤에 바뀐다. 정해진 시간 대신 바뀔 때까지 기다린다.
    await waitFor(() => evaluate(`document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]')?.dataset.narrow === 'false'`), 'wide strip');
    const wideCheck = await evaluate(`(() => {
      const s = document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]');
      if (!s) return null;
      return {
        narrow: s.dataset.narrow,
        usageVisible: getComputedStyle(s.querySelector('.agent-strip-usage')).display !== 'none',
        permVisible: getComputedStyle(s.querySelector('.agent-strip-perm')).display !== 'none',
        overflow: Math.max(0, s.scrollWidth - s.clientWidth)
      };
    })()`);
    assert.equal(wideCheck.narrow, 'false', 'E1: 넓은 폭(>=420px)에서 전체 항목 노출');
    assert.equal(wideCheck.usageVisible, true);
    assert.equal(wideCheck.permVisible, true);
    assert.equal(wideCheck.overflow, 0, 'E1: 넓은 폭에서도 가로 넘침 없음');
    }
    await shot('e1-agent-strip-wide');
    await evaluate('(() => { const zoomedPanel = leaves().find(panel => panel.dataset.maximized); if (zoomedPanel) toggleMaximizedPanel(zoomedPanel); true })()');
    await sleep(120);

    // 3) 컨텍스트 80% 경고 / 90% 위험 표시 확인
    await evaluate(`(() => {
      const p = panes.get(${JSON.stringify(shellPaneId)});
      window.hermitSessions?.setForTest?.(p.id, {
        provider: 'claude', model: 'claude-opus-5-5', contextTokens: 184000, contextWindow: 200000,
        turns: 24, input: 1300000, output: 50000, estimatedCostUsd: 3.4
      });
      return true;
    })()`);
    assert.equal(
      ui.next ? (await readHead(shellPaneId)).level : await evaluate(`${contextButton(shellPaneId)}?.dataset.level`),
      'crit',
      'E1: 90% 이상 컨텍스트 위험 표시'
    );

    // 4) 컴포저를 열면 활성 패인의 실행 줄이 숨겨져 중복되지 않는다.
    await evaluate('window.hermitComposerDock?.setOpen?.(true); true');
    await sleep(100);
    assert.equal(
      await evaluate(`document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]')?.hidden`),
      true,
      'E1: 컴포저 열림 시 실행 줄 숨김(줄 하나만 표시)'
    );
    if (ui.next) assert.equal((await readHead(shellPaneId)).kind, 'working', '작성창을 열어도 패널 머리는 그대로다');
    await evaluate('window.hermitComposerDock?.setOpen?.(false); true');
    await sleep(100);
    assert.equal(
      await evaluate(`document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]')?.hidden`),
      ui.next,
      'E1: 컴포저 닫힘 시 실행 줄 복원'
    );

    // 5) 사용량 칩 클릭 시 세션 팝오버 열림, 모델 칩 클릭 시 모델·추론 팝오버 열림
    await evaluate(`${modelButton(shellPaneId)}.click(); true`);
    assert.equal(
      await evaluate(`!${modelPop(shellPaneId)}.hidden`),
      true,
      'E1: 모델 칩 클릭으로 공용 모델·추론 팝오버 열림'
    );
    assert.equal(await evaluate(`(() => {
      const pop = ${modelPop(shellPaneId)};
      pop.querySelector('.cmp-model-toggle').click();
      const first = pop.querySelector('[data-model-id]:enabled');
      first.scrollIntoView({block:'nearest'});
      const r = first.getBoundingClientRect();
      return pop.matches(':popover-open') && first.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
    })()`), true, '모델 메뉴 첫 항목이 실제로 클릭 가능하다');
    await evaluate(`${modelButton(shellPaneId)}.click(); true`);
    await evaluate(`${contextButton(shellPaneId)}.click(); true`);
    assert.equal(await evaluate('!byId("session-info-popover").hidden'), true, 'E1: 컨텍스트 클릭 시 세션 팝오버 열림');
    await evaluate('window.hermitSessionPopover?.close?.(); true');

    // 5b) E4: 이 세션이 쓴 한도(+12%p, 다른 세션 포함), 캐시 토큰, 모델 변경 이력 표시 확인
    const prevUsageData = await evaluate('JSON.stringify(window.hermitAgentUsage?.state?.data ?? null)');
    await evaluate(`(() => {
      window.hermitAgentUsage?.setDataForTest?.({
        claude: { provider: 'claude', installed: true, status: 'ok', session: { usedPercent: 42 }, weekly: { usedPercent: 18 }, updatedAt: Date.now() }
      });
      const p = panes.get(${JSON.stringify(shellPaneId)});
      window.hermitSessions?.setForTest?.(p.id, {
        provider: 'claude',
        model: 'claude-opus-5-5',
        contextTokens: 184000,
        contextWindow: 200000,
        turns: 24,
        input: 1300000,
        output: 50000,
        cacheRead: 820000,
        cacheWrite: 12000,
        estimatedCostUsd: 3.4,
        startedAt: Date.now() - 18 * 60000,
        quotaAtStart: { fiveHourPct: 30, weeklyPct: 15, at: Date.now() - 18 * 60000 },
        concurrentOtherSession: true,
        modelSwitches: [{ from: 'claude-sonnet-5-5', model: 'claude-opus-5-5', at: Date.now() - 5 * 60000 }]
      });
      if (${ui.next}) hermitPaneHead.sync(p.tab.workArea);
      ${contextButton(shellPaneId)}.click();
      return true;
    })()`);
    const e4PopText = await evaluate('byId("session-info-popover")?.textContent || ""');
    assert.match(e4PopText, /5시간 \+12%p.*주간 \+3%p.*다른 세션 포함/, 'E4: 한도 변화와 다른 세션 포함 표시: ' + e4PopText);
    assert.match(e4PopText, /캐시 읽기 \/ 쓰기/, 'E4: 캐시 토큰 행 표시');
    assert.match(e4PopText, /Sonnet 5\.5 → Opus 5\.5/, 'E4: 모델 변경 이력 표시');
    await shot('e4-session-popover');
    await evaluate(`(() => {
      window.hermitSessionPopover?.close?.();
      const prev = ${prevUsageData};
      if (prev) window.hermitAgentUsage?.setDataForTest?.(prev);
      return true;
    })()`);

    // 6) 2분할 + Codex/agy 패인: 1024×738 2분할에서 잘림 없음 & agy "세션 기록 미지원"
    const splitPaneId = await evaluate(`(async () => {
      const p = await newSplitTerminal(workAreaFor().panel, 'right', ${JSON.stringify(cwd)}, 'shell');
      if (p) {
        p.agentState = 'started';
        p.agentName = 'codex';
        p.nextEffort = 'high';
        window.hermitSessions?.setForTest?.(p.id, {
          provider: 'codex', model: 'gpt-5.4', contextTokens: 164000, contextWindow: 200000,
          turns: 11, input: 420000, output: 19000, estimatedCostUsd: 1.25
        });
        window.hermitAgentStrip?.syncPane?.(p);
      }
      return p?.id ?? null;
    })()`);
    if (splitPaneId) createdPaneIds.push(splitPaneId);
    await sleep(180);

    const splitCheck = await evaluate(`(() => {
      const s1 = document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]');
      const s2 = document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(splitPaneId)} + '"]');
      return {
        s1Over: s1 ? Math.max(0, s1.scrollWidth - s1.clientWidth) : -1,
        s2Over: s2 ? Math.max(0, s2.scrollWidth - s2.clientWidth) : -1,
        s2Model: s2?.querySelector('.agent-strip-model .agent-strip-label')?.textContent || '',
        s2CtxLevel: s2?.querySelector('.agent-strip-ctx')?.dataset.level || ''
      };
    })()`);
    if (ui.next) {
      const [left, right] = [await readHead(shellPaneId), await readHead(splitPaneId)];
      assert.deepEqual([left.overflow, right.overflow, right.model, right.level], [0, 0, 'GPT-5.4', 'warn'], JSON.stringify([left, right]));
    } else {
    assert.equal(splitCheck.s1Over, 0, 'E1: 분할 왼쪽 패인 잘림 없음');
    assert.equal(splitCheck.s2Over, 0, 'E1: 분할 오른쪽 패인 잘림 없음');
    assert.match(splitCheck.s2Model, /GPT-5\.4.*높음/);
    assert.equal(splitCheck.s2CtxLevel, 'warn');
    }

    await shot('e1-agent-strip-split');

    const checkEffort = async provider => {
      const result = await evaluate(`(() => {
        const p = panes.get(${JSON.stringify(splitPaneId)});
        const provider = ${JSON.stringify(provider)};
        const values = provider === 'agy' ? ['none','low','medium','high','xhigh','max'] : ['low','medium','high','xhigh'];
        const cache = window.hermitComposerBar.capsCache;
        const before = cache.get(provider);
        cache.set(provider,{model:{supported:true},effort:{supported:true,values}});
        try {
          ${ui.model.sync('p')};
          ${modelButton(splitPaneId)}.click();
          const pop = ${modelPop(splitPaneId)};
          const effort = pop.querySelector('[data-effort=medium]');
          if (!effort) return [provider,pop.hidden,pop.innerText.slice(0,240)];
          effort.click();
          const options = pop.querySelectorAll('.cmp-effort-btn').length;
          const buttons = [...pop.querySelectorAll('.cmp-model-actions button')];
          const prev = p.nextEffort;
          buttons.find(b=>b.textContent==='적용').click();  // '다음 실행에 적용'은 옆 안내 글자
          const saved = p.modelReservation?.effort;
          p.nextEffort = prev;
          delete p.modelReservation;
          return [options,buttons.length,saved];
        } finally {
          if (before) cache.set(provider,before); else cache.delete(provider);
        }
      })()`);
      assert.deepEqual(result,provider === 'agy' ? [7,2,'medium'] : [5,2,'medium']);
    };
    await checkEffort('codex');

    // agy는 세션 기록이 없다: 앞 에이전트의 사용량을 남기지 않고 단추를 숨긴다(formatStripUsage hidden).
    await evaluate(`(() => {
      const p = panes.get(${JSON.stringify(splitPaneId)});
      p.agentName = 'agy';
      window.hermitSessions?.setForTest?.(p.id, { provider: 'agy', model: 'Gemini 4 Neon', effort: 'high', modelSource: 'screen' });
      window.hermitAgentStrip?.syncPane?.(p);
      return true;
    })()`);
    const agyUsage = ui.next ? Number((await readHead(splitPaneId)).context !== null) : await evaluate(`document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(splitPaneId)} + '"] .agent-strip-usage')?.getClientRects().length`);
    assert.equal(agyUsage, 0, 'E1: agy 사용량 단추는 보이지 않는다');

    await checkEffort('agy');

    // 7) E2·E3 동작 표 메뉴·팔레트 및 미확인 항목 비활성 확인
    const e2Check = await evaluate(`(() => {
      const p = panes.get(${JSON.stringify(splitPaneId)});
      // agy 상태에서 메뉴 항목 확인 (미지원·미확인 항목 비활성 + 새로 시작 + 인계)
      const agyMenu = window.hermitAgentActions?.menuItemsForPane?.(p) ?? [];
      const agyAbort = agyMenu.find(it => Array.isArray(it) && it[0].startsWith('중단'));
      const agyHandoff = agyMenu.find(it => Array.isArray(it) && it[0].includes('새로 시작 + 인계'));
      // codex 상태에서 미확인 /new(새 대화) 비활성 확인
      p.agentName = 'codex';
      const codexMenu = window.hermitAgentActions?.menuItemsForPane?.(p) ?? [];
      const codexNew = codexMenu.find(it => Array.isArray(it) && it[0].startsWith('새 대화'));
      // 팔레트에 공통 에이전트 명령 등록 확인
      const palTitles = paletteCommands().map(c => c.label);
      // 실제 메뉴로 띄웠을 때 { disabled } 칸을 그대로 따른다(꺼진 항목만 꺼지고 나머지는 눌린다).
      showContextMenu(codexMenu, 10, 10, 'smoke');
      const rendered = [...contextMenu.querySelectorAll('button[role=menuitem]')];
      const renderedNew = rendered.find(b => b.textContent.startsWith('새 대화'));
      const enabledCount = rendered.filter(b => !b.disabled).length;
      contextMenu.hidePopover();
      return {
        renderedNewDisabled: renderedNew?.disabled === true,
        renderedEnabledCount: enabledCount,
        agyAbortDisabled: Boolean(agyAbort?.[2]?.disabled),
        agyHasHandoff: Boolean(agyHandoff),
        codexNewDisabled: Boolean(codexNew?.[2]?.disabled),
        hasPaletteActions: palTitles.includes('에이전트: 모델 바꾸기') && palTitles.includes('에이전트: 대화 압축') && palTitles.includes('에이전트: 중단')
      };
    })()`);
    assert.equal(e2Check.agyAbortDisabled, true, 'E2: agy 미확인 중단 비활성');
    assert.equal(e2Check.agyHasHandoff, true, 'E3: agy 새로 시작 + 인계 제안');
    assert.equal(e2Check.codexNewDisabled, true, 'E2: Codex 미확인 /new 비활성');
    assert.equal(e2Check.renderedNewDisabled, true, 'E2: 띄운 메뉴에서도 미확인 /new는 꺼짐');
    assert.ok(e2Check.renderedEnabledCount >= 2, 'E2: 띄운 메뉴의 확인된 항목은 눌린다: ' + e2Check.renderedEnabledCount);
    assert.equal(e2Check.hasPaletteActions, true, 'E2: 팔레트에 공통 에이전트 명령 등록');

    // 8) T-D10 설정 끄기/켜기
    await evaluate('window.hermitAgentStrip?.setEnabled?.(false); true');
    assert.equal(await evaluate(`document.querySelector('.agent-strip[data-pane-id="' + ${JSON.stringify(shellPaneId)} + '"]')?.hidden`), true);
    await evaluate('window.hermitAgentStrip?.setEnabled?.(true); true');
  } finally {
    if (ui.next) await command('Emulation.clearDeviceMetricsOverride', {}).catch(() => {});
    await evaluate(`(async () => {
      window.hermitSessionPopover?.close?.();
      window.hermitAgentStrip?.setEnabled?.(${JSON.stringify(prevEnabled)});
      window.hermitComposerDock?.setOpen?.(${JSON.stringify(prevComposerOpen)});
      for (const id of ${JSON.stringify(createdPaneIds)}) {
        const p = panes.get(id);
        if (p) await closePane(p, { confirm: false }).catch(() => {});
      }
      return true;
    })()`).catch(() => {});
  }
};
