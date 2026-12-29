// E1 스모크: 패널 머리의 상태·모델·컨텍스트(셸은 비움, 작성창을 열어도 그대로, 2분할 잘림 없음)와 모델·세션 창.
module.exports = async ({ ui, command, evaluate, waitFor, sleep, shot, assert, fixtures }) => {
  const createdPaneIds = [];
  const cwd = fixtures[0].cwd;
  const prevComposerOpen = await evaluate('window.hermitComposerDock?.isOpen?.() ?? false');

  // 패널 머리(32px) 하나가 상태·모델·컨텍스트를 보인다.
  const headOf = id => `panes.get(${JSON.stringify(id)}).tab.workArea.panel.querySelector('.pane-head')`;
  const readHead = id => evaluate(`(() => { hermitPaneHead.sync(panes.get(${JSON.stringify(id)}).tab.workArea); const head = ${headOf(id)}, shown = node => Boolean(node?.getClientRects().length); const model = head.querySelector('.ph-model'), context = head.querySelector('.ph-context');
    return { height: Math.round(head.getBoundingClientRect().height), kind: head.dataset.kind, model: shown(model) ? model.querySelector('.ph-model-name').textContent : null, effort: model.querySelector('.ph-effort').textContent,
      context: shown(context) ? context.textContent.trim() : null, level: context.dataset.level ?? '', title: context.title, overflow: Math.max(0, head.scrollWidth - head.clientWidth) }; })()`);
  const modelButton = id => `${ui.model.host(`panes.get(${JSON.stringify(id)})`)}.querySelector('${ui.model.trigger}')`;
  const modelPop = id => `${ui.model.host(`panes.get(${JSON.stringify(id)})`)}.querySelector('${ui.model.pop}')`;
  const contextButton = id => `${headOf(id)}.querySelector('.ph-context')`;
  await command('Emulation.setDeviceMetricsOverride', { width: 2600, height: 1000, deviceScaleFactor: 1, mobile: false });

  try {
    await evaluate('window.hermitComposerDock?.setOpen?.(false); true');

    // 1) 일반 셸 패인의 머리에는 에이전트 정보가 없다.
    const shellPaneId = await evaluate(`(async () => {
      const widest = leaves().sort((a, b) => b.clientWidth - a.clientWidth)[0];
      const p = await newShellTab(${JSON.stringify(cwd)}, workAreaFor(widest));
      return p?.id ?? null;
    })()`);
    if (shellPaneId) createdPaneIds.push(shellPaneId);
    await sleep(150);
    // 앞 시험에서 분할한 칸이 남아도 두 머리 모두 모델을 표시할 폭을 확보한다.
    const panelWidth = await evaluate(`panes.get(${JSON.stringify(shellPaneId)}).tab.workArea.panel.clientWidth`);
    assert.ok(panelWidth > 0, '시험 칸이 보인다');
    if (panelWidth < 1700) {
      await command('Emulation.setDeviceMetricsOverride', { width: Math.ceil(2600 * 1700 / panelWidth), height: 1000, deviceScaleFactor: 1, mobile: false });
    }
    await waitFor(() => evaluate(`['m','l'].includes(${headOf(shellPaneId)}.dataset.width)`), '모델을 표시하는 패널 폭');
    const shell = await readHead(shellPaneId);
    assert.deepEqual([shell.model, shell.context, shell.overflow], [null, null, 0], '셸에는 모델·컨텍스트가 없다');

    // 2) Claude 실행 중 패인: 상태·모델·추론·컨텍스트 표시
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
        effort: 'xhigh', // 머리는 고른 값이 아니라 마지막 답에서 본 추론만 보인다
        contextTokens: 84000,
        contextWindow: 200000,
        turns: 23,
        input: 1200000,
        output: 48000,
        estimatedCostUsd: 3.1
      });

      return true;
    })()`);
    await sleep(120);

    const head = await readHead(shellPaneId);
    assert.deepEqual([head.kind, head.model, head.effort, head.level, head.overflow], ['working', 'Opus 5.5', '매우 높음', 'ok', 0], JSON.stringify(head));
    assert.match(head.context, /42%/);
    assert.match(head.title, /84,000.*200,000/, '자세한 수는 말풍선에: ' + head.title);
    assert.ok([32, 30].includes(head.height), '머리 높이: ' + head.height);

    await shot('e1-pane-head');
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

    // 넓은 폭(>= 420px) 확인을 위해 잠시 패널을 최대화해 넘침 없음 확인
    await evaluate('if (leaves().length > 1) toggleMaximizedPanel(workAreaFor().panel); true');
    await shot('e1-pane-head-wide');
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
      (await readHead(shellPaneId)).level,
      'crit',
      'E1: 90% 이상 컨텍스트 위험 표시'
    );

    // 4) 작성창을 열고 닫아도 패널 머리는 그대로다.
    await evaluate('window.hermitComposerDock?.setOpen?.(true); true');
    await sleep(100);
    assert.equal((await readHead(shellPaneId)).kind, 'working', '작성창을 열어도 패널 머리는 그대로다');
    await evaluate('window.hermitComposerDock?.setOpen?.(false); true');
    await sleep(100);
    assert.equal((await readHead(shellPaneId)).kind, 'working', '작성창을 닫아도 그대로다');

    // 5) 컨텍스트 단추를 누르면 세션 팝오버, 모델 단추를 누르면 모델·추론 팝오버 열림
    await evaluate(`${modelButton(shellPaneId)}.click(); true`);
    assert.equal(
      await evaluate(`!${modelPop(shellPaneId)}.hidden`),
      true,
      'E1: 모델 단추 클릭으로 공용 모델·추론 팝오버 열림'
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
      hermitPaneHead.sync(p.tab.workArea);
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
      const p = await newSplitTerminal(panes.get(${JSON.stringify(shellPaneId)}).tab.workArea.panel, 'right', ${JSON.stringify(cwd)}, 'shell');
      if (p) {
        p.agentState = 'started';
        p.agentName = 'codex';
        p.nextEffort = 'high';
        window.hermitSessions?.setForTest?.(p.id, {
          provider: 'codex', model: 'gpt-5.4', contextTokens: 164000, contextWindow: 200000,
          turns: 11, input: 420000, output: 19000, estimatedCostUsd: 1.25
        });

      }
      return p?.id ?? null;
    })()`);
    if (splitPaneId) createdPaneIds.push(splitPaneId);
    await sleep(180);

    const [left, right] = [await readHead(shellPaneId), await readHead(splitPaneId)];
    assert.deepEqual([left.overflow, right.overflow, right.model, right.level], [0, 0, 'GPT-5.4', 'warn'], JSON.stringify([left, right]));

    await shot('e1-pane-head-split');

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

      return true;
    })()`);
    const agyUsage = Number((await readHead(splitPaneId)).context !== null);
    assert.equal(agyUsage, 0, 'E1: agy 사용량 단추는 보이지 않는다');

    await checkEffort('agy');

    // 7) E2·E3: 실측하지 않은 동작은 팔레트에서 불러도 터미널에 보내지 않고 까닭을 알린다. 이어받기는 패널 메뉴에 있고, 꺼 둔 항목은 눌리지 않는다.
    const e2Check = await evaluate(`(async () => {
      const p = panes.get(${JSON.stringify(splitPaneId)});
      const line = () => { const b = p.terminal.buffer.active; return b.baseY + b.cursorY + ':' + b.getLine(b.baseY + b.cursorY)?.translateToString(true); };
      const said = () => [...document.querySelectorAll('.toast')].map(node => node.textContent).join(' | ');
      const before = line();
      p.agentName = 'agy';
      const abort = await window.hermitAgentActions.runAction(p, 'abort');
      const area = p.tab.workArea;
      showWorkspacePanelMenu(area.panel, area.panel.querySelector('.pane-head'));
      const agyMenu = [...contextMenu.querySelectorAll('button')].map(b => [b.textContent, b.disabled]);
      contextMenu.hidePopover();
      p.agentName = 'codex';
      const fresh = await window.hermitAgentActions.runAction(p, 'newSession');
      await new Promise(done => setTimeout(done, 300));
      const palTitles = paletteCommands().map(c => c.label);
      return { abort, fresh, toasts: said(), untouched: line() === before,
        handoff: agyMenu.find(([text]) => text.startsWith('다른 에이전트로 이어받기')) ?? null, onlyTab: orderedAreaTabs(area).length < 2, others: agyMenu.find(([text]) => text === '다른 탭') ?? null,
        palette: ['모델 바꾸기', '대화 압축', '중단'].every(name => palTitles.includes('에이전트: ' + name)) };
    })()`);
    assert.equal(e2Check.abort.ok, false, 'E2: agy 중단은 보내지 않는다');
    assert.equal(e2Check.fresh.ok, false, 'E2: Codex /new는 보내지 않는다');
    assert.ok(e2Check.abort.reason && e2Check.toasts.includes(e2Check.abort.reason), 'E2: 까닭을 알린다 ' + JSON.stringify(e2Check));
    assert.equal(e2Check.untouched, true, 'E2: 터미널에 아무것도 들어가지 않는다');
    assert.equal(e2Check.handoff?.[1], false, 'E3: agy 패널 메뉴에서 이어받기를 고를 수 있다');
    assert.deepEqual([e2Check.onlyTab, e2Check.others?.[1]], [true, true], '꺼 둔 항목은 눌리지 않는다');
    assert.equal(e2Check.palette, true, 'E2: 팔레트에 공통 에이전트 명령 등록');
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {}).catch(() => {});
    await evaluate(`(async () => {
      window.hermitSessionPopover?.close?.();

      window.hermitComposerDock?.setOpen?.(${JSON.stringify(prevComposerOpen)});
      for (const id of ${JSON.stringify(createdPaneIds)}) {
        const p = panes.get(id);
        if (p) await closePane(p, { confirm: false }).catch(() => {});
      }
      return true;
    })()`).catch(() => {});
  }
};
