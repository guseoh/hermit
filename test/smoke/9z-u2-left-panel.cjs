// U2·B1–B6 스모크: 고정 시나리오(셸 3개, Claude 승인 대기 1개, Codex 작업 중 1개, 2×2 분할)를 284px·240px·420px 및 1024×738에서 검증한다.
module.exports = async ({ ui, evaluate, waitFor, sleep, shot, assert, fixtures, command }) => {
  const prevWidth = await evaluate('document.body.style.getPropertyValue("--workspaces-custom")');
  const prevTheme = await evaluate('window.hermitTheme?.get?.().source ?? "dark"');
  const initialLeaves = await evaluate('leaves().length');
  const createdPaneIds = [];
  const cwd = fixtures[0].cwd;


  // ── 이전 화면 ──
  async function checkClassic(setupInfo) {
    // 2) Stage 2 평탄화: 기본 보기에서는 중복 상태 칩 줄을 숨기고 통합 Needs-you 배너(#sidebar-attention-box)로 대기를 일원화한다.
    assert.equal(await evaluate('byId("terminal-state-filter").hidden'), true, 'Stage 2: 필터 미적용 시 중복 상태 칩 줄 숨김');
    assert.equal(await evaluate('byId("sidebar-attention-box").hidden'), false, 'Stage 2: 통합 확인 필요 배너 표시');
    assert.match(await evaluate('byId("sidebar-attention-box").textContent'), /확인 필요 1 · 대기 1/, 'Stage 2: 1줄 요약 텍스트');
    const visibleChips = await evaluate('[...document.querySelectorAll("#terminal-state-filter .state-chip-tile")].filter(n => !n.hidden).map(n => n.dataset.filter)');
    if (JSON.stringify(visibleChips) !== JSON.stringify(['working', 'waiting'])) {
      const diag = await evaluate(`terminalItems().filter(item => item.state !== 'idle').map(item => ({
        id: item.id, name: item.name, agent: item.agent, state: item.state, text: item.text,
        created: window.__u2Setup.created.includes(item.id),
        agentState: item.pane?.agentState ?? null, hookState: item.pane?.hookState ?? null,
        tuiState: item.task ? (runtime(item.task)?.tuiState ?? null) : null,
        detectedState: item.pane?.detectedState ?? null, exited: Boolean(item.pane?.exited),
        exitCode: item.pane?.exitCode ?? null, lastResult: item.pane?.lastResult ?? null,
        handoffFailed: Boolean(item.handoffFailed), handoffGroup: item.task?.handoffGroup ?? null
      }))`);
      assert.deepEqual(visibleChips, ['working', 'waiting'], 'B5: 0인 칩 숨김 · ' + JSON.stringify(diag));
    }

    // 3) B1: 상태 슬롯이 왼쪽 16px 고정 칸(에이전트 마크 앞)이고, 주목/작업 행 2개만 SVG 아이콘이 보인다.
    const slotCheck = await evaluate(`(() => {
      const claudeRow = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.claudeId)} + '"]');
      const codexRow = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.codexId)} + '"]');
      const shellRow = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.shellId)} + '"]');
      const gRect = claudeRow.querySelector('.terminal-glyph').getBoundingClientRect();
      const tRect = claudeRow.querySelector('.agent-tile').getBoundingClientRect();
      return {
        glyphOnTile: gRect.left > tRect.left && gRect.left < tRect.right && gRect.top < tRect.bottom,
        glyphWidth: Math.round(gRect.width),
        claudeDisplayState: claudeRow.dataset.displayState,
        claudeHasSvg: !!claudeRow.querySelector('.terminal-glyph svg.status-svg-approval'),
        claudeName: claudeRow.querySelector('.terminal-agent').textContent,
        claudeReason: claudeRow.querySelector('.terminal-status').textContent,
        claudeAge: claudeRow.querySelector('.terminal-age').textContent,
        claudeHasSparkline: !!claudeRow.querySelector('.terminal-sparkline'),
        codexDisplayState: codexRow.dataset.displayState,
        codexHasSvg: !!codexRow.querySelector('.terminal-glyph svg.status-svg-working'),
        codexName: codexRow.querySelector('.terminal-agent').textContent,
        codexTabLabel: tabLabel([...panes.values()].find(p => p.id === ${JSON.stringify(setupInfo.codexId)}).tab),
        codexModel: codexRow.querySelector('.terminal-session-model')?.textContent || '',
        codexFullModel: codexRow.querySelector('.terminal-session-model')?.dataset.fullModel || '',
        codexHasSparklineInSub: !!codexRow.querySelector('.terminal-row-sub .terminal-sparkline'),
        shellHasSvg: !!shellRow.querySelector('.terminal-glyph svg'),
        shellHasSparkline: !!shellRow.querySelector('.terminal-sparkline'),
        shellName: shellRow.querySelector('.terminal-agent').textContent,
        rowHeight: Math.round(claudeRow.querySelector('.terminal-row-main').getBoundingClientRect().height)
      };
    })()`);
    // v4 디자인(sidebar.css): 상태 표시는 에이전트 마크 모서리에 겹친 13px 배지다.
    assert.equal(slotCheck.glyphOnTile, true, 'B1: 상태 배지가 에이전트 마크 위에 겹친다');
    assert.equal(slotCheck.glyphWidth, 13, 'B1: 상태 배지는 13px');
    assert.equal(slotCheck.claudeDisplayState, 'approval');
    assert.equal(slotCheck.claudeHasSvg, true, 'B1: Claude 승인 대기 아이콘(shield-alert)');
    assert.equal(slotCheck.claudeName, 'fix-tax', 'B6: 이름에 에이전트/셸 접두어 없음');
    assert.match(slotCheck.claudeReason, /Do you want to proceed.*4분째/, 'B2: 승인 질문 한 줄 + 4분째');
    assert.equal(slotCheck.claudeAge, '4분', 'B1: 대기 시간 분 단위 표시');
    assert.equal(slotCheck.claudeHasSparkline, false, 'B1: 대기 행에는 스파크라인 숨김');
    assert.equal(slotCheck.codexDisplayState, 'working');
    assert.equal(slotCheck.codexHasSvg, true, 'B1: Codex 작업 중 아이콘(loader)');
    // Phase 7부터 줄 이름은 탭 이름(tabLabel)과 같다.
    assert.equal(slotCheck.codexName, slotCheck.codexTabLabel, 'B6: 줄 이름은 탭 이름과 같다');
    assert.equal(slotCheck.codexModel, '5.4', 'Stage 2: 짧은 고정 모델 칩 표시');
    assert.equal(slotCheck.codexFullModel, 'GPT-5.4', 'Stage 2: 전체 모델명은 툴팁·데이터에 보존');
    assert.equal(slotCheck.codexHasSparklineInSub, true, 'B1: 작업 중 행은 2줄 오른쪽에 스파크라인');
    assert.equal(slotCheck.shellHasSvg, false, 'B1: 유휴 셸은 빈 상태 슬롯');
    assert.equal(slotCheck.shellHasSparkline, false, 'B1: 유휴 셸에는 스파크라인 숨김');
    assert.equal(slotCheck.shellName.startsWith('셸 ·'), false, 'B6: "셸 ·" 접두어 금지');
    assert.ok(slotCheck.rowHeight >= 44, '터미널 줄 높이 >= 44px: ' + slotCheck.rowHeight);

    // 4) B3: 2×2 위치 글리프가 4셀로 그려지고, 보이는 중 / 가려짐 및 툴팁이 일치한다.
    const locCheck = await evaluate(`(() => {
      const claudeRow = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.claudeId)} + '"]');
      const hiddenRow = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.hiddenShellId)} + '"]');
      const claudeLoc = claudeRow.querySelector('.terminal-loc-glyph');
      const hiddenLoc = hiddenRow.querySelector('.terminal-loc-glyph');
      return {
        claudeCellCount: claudeLoc?.querySelectorAll('rect.loc-cell').length ?? 0,
        claudeVisibleTarget: !!claudeLoc?.querySelector('rect.loc-cell-target.loc-cell-visible'),
        claudeTooltip: claudeLoc?.title || '',
        hiddenCellCount: hiddenLoc?.querySelectorAll('rect.loc-cell').length ?? 0,
        hiddenDimTarget: !!hiddenLoc?.querySelector('rect.loc-cell-target.loc-cell-hidden'),
        hiddenTooltip: hiddenLoc?.title || ''
      };
    })()`);
    assert.equal(locCheck.claudeCellCount, 4, 'B3: 2×2 분할에 4개 셀');
    assert.equal(locCheck.claudeVisibleTarget, true, 'B3: 보이는 패인은 전경 채움');
    assert.match(locCheck.claudeTooltip, /^패널 \d+ · .+ · 보이는 중$/, 'B3: 보이는 중 툴팁');
    assert.equal(locCheck.hiddenCellCount, 4);
    assert.equal(locCheck.hiddenDimTarget, true, 'B3: 가려진 탭은 흐린 외곽선');
    assert.match(locCheck.hiddenTooltip, /^패널 \d+ · .+ · 가려짐$/, 'B3: 가려짐 툴팁');

    // 5) B4: 공간 헤더에 ?1 ⟳1 집계와 굵은 이름, 접어도 집계 유지
    const headBefore = await evaluate(`(() => {
      const h = document.querySelector('#terminal-rows .space-group-head-2l[data-attention="true"]');
      return {
        exists: !!h,
        line2: h?.querySelector('.space-head-line2')?.textContent ?? null,
        statesText: h?.querySelector('.space-head-states')?.textContent || '',
        aggIds: [...(h?.querySelectorAll('.space-agg-item') ?? [])].map(el => el.dataset.aggState + ':' + el.querySelector('.space-agg-count').textContent)
      };
    })()`);
    assert.equal(headBefore.exists, true, 'B4: 주목 상태 공간에 data-attention=true');
    // 2줄은 git 저장소일 때만 둔다(꾸미기 2차 분석). 있으면 뜻 없는 '—'가 아니다.
    assert.notEqual(headBefore.line2?.trim(), '—', '프로젝트 머리 2줄에 뜻 없는 — 없음');
    assert.ok(headBefore.aggIds.includes('waiting:1') && headBefore.aggIds.includes('working:1'), 'B4: ?1 ⟳1 집계: ' + JSON.stringify(headBefore.aggIds));

    // 최근 활동 추가 후 메인 스크린샷
    await evaluate(`(() => {
      const p = currentPane();
      if (p && window.hermitSidebarActivity) {
        window.hermitSidebarActivity.feed.push({ paneId: p.id, state: 'done', project: 'hermit', text: 'U2 테스트 완료', at: Date.now() });
        window.hermitSidebarActivity.feed.push({ paneId: p.id, state: 'failed', project: 'hermit', text: 'npm test (종료 1)', at: Date.now() });
        window.hermitSidebarActivity.render();
      }
      return true;
    })()`);
    assert.equal(await evaluate('!byId("sidebar-activity").hidden && byId("sidebar-activity").querySelectorAll(".sidebar-activity-row").length >= 2'), true);

    await shot('u2-unfiltered-284');

    // 공간 접기 -> 접힌 상태에서도 ?1 ⟳1 집계 유지 확인
    await evaluate('document.querySelector("#terminal-rows .space-group-head-2l[data-attention=true] .space-group-btn").click(); true');
    const headFolded = await evaluate(`(() => {
      const h = document.querySelector('#terminal-rows .space-group-head-2l[data-attention="true"]');
      return {
        folded: h?.dataset.folded,
        aggIds: [...(h?.querySelectorAll('.space-agg-item') ?? [])].map(el => el.dataset.aggState + ':' + el.querySelector('.space-agg-count').textContent)
      };
    })()`);
    assert.equal(headFolded.folded, 'true');
    assert.ok(headFolded.aggIds.includes('waiting:1') && headFolded.aggIds.includes('working:1'), 'B4: 공간을 접어도 ?1 ⟳1 유지');
    await shot('u2-folded-284');
    // 다시 펼치기
    await evaluate('document.querySelector("#terminal-rows .space-group-head-2l[data-attention=true] .space-group-btn").click(); true');

    // 6) B5 + Stage 2: 상태 필터 활성화 시 칩 줄이 나타나고 다시 누르면 해제된다.
    await evaluate('setTerminalStateFilter("working"); true');
    assert.equal(await evaluate('byId("terminal-state-filter").hidden'), false, '필터 활성화 시 칩 줄 노출');
    assert.equal(await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").getAttribute("aria-pressed")'), 'true');
    const chipHeight = await evaluate('Math.round(document.querySelector("#terminal-state-filter .state-chip-tile:not([hidden])").getBoundingClientRect().height)');
    assert.equal(chipHeight, 24, '머리줄 단추와 같은 24px(sidebar.css)');
    await shot('u2-filtered-working');
    await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").click(); true');
    assert.equal(await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").getAttribute("aria-pressed")'), 'false');
    assert.equal(await evaluate('byId("terminal-state-filter").hidden'), true, '필터 해제 시 칩 줄 다시 숨김');
  }
  async function checkClassicLabels(setupInfo, a11yCheck) {
    assert.match(a11yCheck.claudeAria, /^승인 대기, Do you want to proceed.*, claude, 패널 \d+/, 'B10: Claude 행 aria-label 순서(상태, 이유, 에이전트, 위치): ' + a11yCheck.claudeAria);
    assert.match(a11yCheck.codexAria, /^작업 중, 단위 테스트 실행 중.*, codex, 패널 \d+/, 'B10: Codex 행 aria-label 순서(상태, 이유, 에이전트, 위치): ' + a11yCheck.codexAria);
    assert.match(a11yCheck.shellAria, /^유휴, .*npm test.*, 셸, 패널 \d+/, 'B10: 셸 행 aria-label 순서(상태, 이유, 에이전트, 위치): ' + a11yCheck.shellAria);
    assert.match(a11yCheck.headAria, /입력 대기 1.*작업 중 1/, 'B10: 공간 헤더 aria-label에 상태 집계 포함: ' + a11yCheck.headAria);

    // 8) §3.4 진행 링(T-D16): working 에이전트 마크 링, 대기 시 대비 감소, 창 비활성·패널 접힘·애니메이션 끄기 정지, 진행 표시 강하게
    const ringCheck = await evaluate(`(() => {
      const mp = window.hermitTerminalModel?.motionPrefs;
      mp?.update({ progressRing: true, strongProgress: false, disableAnimations: false });
      document.documentElement.dataset.windowActive = 'true';
      tasksSidebar();
      const codexRow = byId('terminal-rows').querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.codexId)} + '"]');
      const tile = codexRow?.querySelector('.agent-tile');
      const csOn = tile ? getComputedStyle(tile, '::after') : null;
      const hasWaiting = document.documentElement.dataset.hasWaiting;
      const opacityWithWaiting = csOn ? Number(csOn.opacity) : 1;

      // 창 비활성 시 정지
      document.documentElement.dataset.windowActive = 'false';
      const pausedOnBlur = tile ? getComputedStyle(tile, '::after').animationPlayState : '';
      document.documentElement.dataset.windowActive = 'true';

      // 애니메이션 끄기 설정 시 애니메이션 제거
      mp?.update({ disableAnimations: true });
      const animDisabled = tile ? getComputedStyle(tile, '::after').animationName : '';
      mp?.update({ disableAnimations: false });

      // 진행 표시 강하게(행 전체 테두리)
      mp?.update({ strongProgress: true });
      const strongShadow = codexRow ? getComputedStyle(codexRow).boxShadow : '';
      return {
        animOn: csOn?.animationName || '',
        hasWaiting,
        opacityWithWaiting,
        pausedOnBlur,
        animDisabled,
        strongShadow
      };
    })()`);
    assert.equal(ringCheck.animOn, 'hermit-ring-spin', '§3.4: working 에이전트 마크에 회전 링 적용');
    assert.equal(ringCheck.hasWaiting, 'true', '§3.4: 대기 행 존재 플래그');
    assert.ok(ringCheck.opacityWithWaiting < 0.5, '§3.4: 대기 행이 있으면 진행 링 대비 감소: ' + ringCheck.opacityWithWaiting);
    assert.equal(ringCheck.pausedOnBlur, 'paused', '§3.4: 창 비활성 시 진행 링 일시정지');
    assert.equal(ringCheck.animDisabled, 'none', '§3.4: 애니메이션 끄기 시 링 회전 제거');
    assert.notEqual(ringCheck.strongShadow, 'none', '§3.4: 진행 표시 강하게 시 행 테두리 적용');
    await shot('ring-strong');
    await evaluate('window.hermitTerminalModel?.motionPrefs?.update({ progressRing: true, strongProgress: false, disableAnimations: false }); true');
    await shot('ring-working');
  }

  // ── 새 화면: 같은 다섯 터미널을 새 목록의 자리(기다리는 일·줄·분할 지도·프로젝트 머리·상태 보기)에서 본다 ──
  async function checkNext({ claudeId, codexId, shellId, hiddenShellId }) {
    await ui.showLeft();
    await ui.showAll();
    // 기다리는 일: 대기 한 건만, 무엇을 묻는지와 함께.
    const need = await evaluate(`(() => { const box = document.querySelector('#side-next .sn-need'); const rows = [...box.querySelectorAll('.sn-need-row')];
      return { hidden: box.hidden, title: box.querySelector('h2')?.textContent, keys: rows.map(row => row.dataset.key), kinds: rows.map(row => row.dataset.kind), text: rows[0]?.innerText ?? '' }; })()`);
    assert.deepEqual([need.hidden, need.title, need.kinds], [false, '기다리는 일 1', ['waiting']], JSON.stringify(need));
    assert.ok(need.keys[0].includes(claudeId), '기다리는 터미널: ' + need.keys[0]);
    assert.match(need.text, /fix-tax[\s\S]*Do you want to proceed/, '승인 질문을 그대로 보인다');

    // 줄: 상태는 오른쪽 칸 하나에만, 쉬는 줄은 비운다.
    const read = id => evaluate(`(() => { const row = ${ui.row('__ID__')}; const when = row.querySelector('.sn-when'); const tile = row.querySelector('.agent-tile').getBoundingClientRect(), side = when.getBoundingClientRect();
      return { state: row.dataset.state, shown: when.dataset.state, svg: when.querySelector('svg')?.getAttribute('class') ?? '', reason: when.title, time: when.innerText.trim(), name: row.querySelector('.sn-name').textContent,
        apart: side.left >= tile.right, height: Math.round(row.getBoundingClientRect().height), svgs: row.querySelectorAll('.sn-when svg').length }; })()`.replace('__ID__', id));
    const claude = await read(claudeId), codex = await read(codexId), shell = await read(shellId);
    assert.deepEqual([claude.state, claude.shown, claude.name, claude.time], ['waiting', 'approval', 'fix-tax', '4분'], JSON.stringify(claude));
    assert.match(claude.svg, /status-svg-approval/);
    assert.match(claude.reason, /^승인 대기/, '상태 이름은 말풍선에');
    assert.deepEqual([codex.state, codex.shown, codex.svgs], ['working', 'working', 1], JSON.stringify(codex));
    assert.match(codex.svg, /status-svg-working/);
    assert.equal(codex.name, 'refactor-auth', '줄 이름은 터미널 제목');
    assert.deepEqual([shell.state, shell.svgs], ['idle', 0], '유휴 셸은 빈 상태 칸');
    assert.equal(shell.name.startsWith('셸 ·'), false, '"셸 ·" 접두어 금지');
    for (const row of [claude, codex, shell]) assert.ok(row.apart, '상태 칸이 에이전트 마크와 겹치지 않는다');
    assert.ok([claude, codex, shell].every(row => row.height >= 30), '촘촘 보기에서도 누를 수 있는 높이: ' + JSON.stringify([claude.height, codex.height, shell.height]));

    // 분할 지도: 줄마다 그리던 위치 대신 네 칸 하나. 기다리는 칸은 색과 이름으로 안다.
    const map = await evaluate(`(() => { const cells = [...document.querySelectorAll('#side-next .sn-map-cell')]; const at = id => cells[leaves().indexOf(panes.get(id).tab.workArea.panel)];
      const boxes = cells.map(cell => cell.getBoundingClientRect());
      return { count: cells.length, visible: boxes.every(box => box.width > 8 && box.height > 8), claude: [at(${JSON.stringify(claudeId)}).dataset.state, at(${JSON.stringify(claudeId)}).title], codex: at(${JSON.stringify(codexId)}).dataset.state,
        focused: cells.filter(cell => cell.getAttribute('aria-current') === 'true').length }; })()`);
    assert.deepEqual([map.count, map.visible, map.claude[0], map.codex, map.focused], [4, true, 'waiting', 'working', 1], JSON.stringify(map));
    assert.match(map.claude[1], /^패널 \d · /, '칸 이름');
    // 가려진 탭의 줄을 누르면 그 탭이 앞으로 나온다.
    assert.equal(await evaluate(`panes.get(${JSON.stringify(hiddenShellId)}).tab.host.hidden`), true, '누르기 전에는 가려져 있다');
    await evaluate(`${ui.row(hiddenShellId)}.querySelector('${ui.main}').click(); 0`);
    await waitFor(() => evaluate(`currentPane()?.id === ${JSON.stringify(hiddenShellId)} && !currentPane().tab.host.hidden`), '가려진 터미널로 이동');
    await shot('u2-unfiltered-284');

    // 프로젝트 머리: 접으면 안에서 기다리고 일하는 수가 남는다.
    const card = `${ui.row(claudeId)}.closest('.sn-card').dataset.key`;
    const key = await evaluate(card);
    const head = `document.querySelector('#side-next .sn-card[data-key="${key.replace(/\\/g, '\\\\\\\\')}"]')`;
    await evaluate(`${head}.querySelector('.sn-head-main').click(); 0`);
    await waitFor(() => evaluate(`${head}.dataset.folded === 'true'`), '프로젝트 접기');
    const folded = await evaluate(`(() => { const card = ${head}; return { rows: card.querySelectorAll('.sn-row').length, counts: [...card.querySelectorAll('.sn-count')].map(node => node.dataset.state + ':' + node.textContent.trim()), label: card.querySelector('.sn-head-main').getAttribute('aria-label') }; })()`);
    assert.equal(folded.rows, 0);
    assert.ok(folded.counts.includes('waiting:1') && folded.counts.includes('working:1'), '접어도 수가 남는다: ' + JSON.stringify(folded));
    assert.match(folded.label, /입력 대기 1.*작업 중 1/, '머리 aria-label에 상태 수');
    await shot('u2-folded-284');
    await evaluate(`${head}.querySelector('.sn-head-main').click(); 0`);
    await waitFor(() => evaluate(`!${head}.dataset.folded`), '프로젝트 펴기');

    // 상태 보기: 거르기 칩 대신 상태마다 묶는다. 기다림이 먼저다.
    await evaluate('document.querySelector("#side-next .sn-seg [data-view=status]").click(); 0');
    await waitFor(() => evaluate('Boolean(document.querySelector("#side-next .sn-card[data-key^=state]"))'), '상태 보기');
    const groups = await evaluate(`[...document.querySelectorAll('#side-next .sn-card[data-key^=state]')].map(card => [card.dataset.key, [...card.querySelectorAll('[data-terminal-row]')].map(row => row.dataset.terminalRow)])`);
    assert.deepEqual(groups[0], ['state:waiting', [claudeId]], JSON.stringify(groups));
    assert.deepEqual(groups.find(([name]) => name === 'state:working')?.[1], [codexId], JSON.stringify(groups));
    await shot('u2-filtered-working');
    await evaluate('document.querySelector("#side-next .sn-seg [data-view=project]").click(); 0');
    await waitFor(() => evaluate('!document.querySelector("#side-next .sn-card[data-key^=state]")'), '프로젝트 보기');
    await ui.showAll();
  }
  async function checkNextLabels({ claudeId, codexId, shellId }) {
    await ui.showAll();
    const label = id => evaluate(`${ui.row(id)}.querySelector('${ui.main}').getAttribute('aria-label')`);
    assert.match(await label(claudeId), /^fix-tax, 승인 대기.*, 4분/, '줄 aria-label 순서(이름, 상태, 시간)');
    assert.match(await label(codexId), /^refactor-auth, 작업 중/);
    assert.match(await label(shellId), /, 유휴/);
    // 진행 표시는 상태 아이콘 하나가 돈다. 창이 뒤에 있거나 애니메이션을 끄면 멈춘다.
    if (typeof command === 'function') await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const spin = await evaluate(`(() => { const prefs = hermitTerminalModel.motionPrefs, root = document.documentElement; const svg = ${ui.row(codexId)}.querySelector('.sn-when svg');
      prefs.update({ progressRing: true, strongProgress: false, disableAnimations: false }); root.dataset.windowActive = 'true'; const on = [getComputedStyle(svg).animationName, getComputedStyle(svg).animationPlayState];
      root.dataset.windowActive = 'false'; const paused = getComputedStyle(svg).animationPlayState; root.dataset.windowActive = 'true';
      prefs.update({ disableAnimations: true }); const off = getComputedStyle(svg).animationName; prefs.update({ disableAnimations: false }); return { on, paused, off }; })()`);
    assert.deepEqual(spin, { on: ['hermit-glyph-spin', 'running'], paused: 'paused', off: 'none' });
    await shot('ring-working');
  }

  try {
    await evaluate('document.body.style.setProperty("--workspaces-custom", "284px"); true');

    // 0) 모두 유휴 상태일 때 B5 상단 상태 칩 줄은 숨겨지고, 공간 헤더는 "유휴 N", 유휴 행의 상태 슬롯은 빈칸이다.
    await evaluate(`(() => {
      for (const p of panes.values()) {
        p.hookState = undefined;
        p.detectedState = undefined;
        p.detectedWaitKind = undefined;
        p.detectedSummary = '';
        p.failure = null;
        if (p.lastResult) p.lastResult.seen = true;
        if (p.tab?.task) {
          const rt = runtime(p.tab.task);
          rt.tuiState = undefined;
          rt.unreadDone = false;
        }
      }
      tasksSidebar();
      return true;
    })()`);
    await ui.showLeft();
    await ui.showAll();
    assert.equal(await evaluate(ui.next ? 'document.querySelector("#side-next .sn-need").hidden' : 'byId("terminal-state-filter").hidden'), true, 'B5: 모든 상태가 0이면 상단 칩 줄(새 화면은 기다리는 일)을 숨긴다');
    assert.equal(
      await evaluate(ui.next ? '[...document.querySelectorAll("#side-next .sn-row[data-state=idle] .sn-when svg")].length' : '[...document.querySelectorAll("#terminal-rows .terminal-row[data-display-state=idle] .terminal-glyph svg")].length'),
      0,
      'B1: 유휴 행의 16px 상태 슬롯에는 아이콘이 없어야 한다'
    );

    // 1) 2×2 분할 + 셸 3개 + Claude 승인 대기 1개 + Codex 작업 중 1개 구성
    await evaluate(`(async () => {
      const cwd = ${JSON.stringify(cwd)};
      const created = [];
      // 이미 1개면 오른쪽으로 1회 분할해 2열을 만들고, 각 열을 아래로 분할해 2×2(4패인)를 만든다.
      while (leaves().length > 2) {
        const extraPanel = leaves().at(-1);
        const area = workArea(extraPanel);
        for (const t of [...area.tabs]) {
          if (t.panes) await closeTab(t, { confirm: false }).catch(() => {});
          else removeWorkAreaTab(t);
        }
      }
      if (leaves().length < 2) {
        const paneRight = await newSplitTerminal(leaves()[0], 'right', cwd, 'shell');
        if (paneRight) created.push(paneRight.id);
      }
      const pLeft = leaves()[0];
      const pRight = leaves()[1];
      const paneBottomLeft = await newSplitTerminal(pLeft, 'down', cwd, 'shell');
      if (paneBottomLeft) created.push(paneBottomLeft.id);
      const paneBottomRight = await newSplitTerminal(pRight, 'down', cwd, 'shell');
      if (paneBottomRight) created.push(paneBottomRight.id);
      // 패널 2(오른쪽 위)에 Claude 전용 탭, 패널 1(왼쪽 위)에 가려질 탭 추가
      const paneClaude = await newShellTab(cwd, workArea(pRight));
      if (paneClaude) created.push(paneClaude.id);
      const extraPane = await newShellTab(cwd, workArea(pLeft));
      if (extraPane) created.push(extraPane.id);

      // 왼쪽 위 패널의 첫 탭을 앞으로 두어 extraPane은 가려짐 상태로 만든다.
      const area0 = workArea(pLeft);
      const area0Tabs = orderedAreaTabs(area0);
      if (area0Tabs.length >= 2) {
        const other = area0Tabs.find(t => t !== extraPane.tab);
        if (other) activateWorkAreaTab(other);
      }

      window.__u2Setup = { created, paneClaude, paneBottomLeft, paneBottomRight, extraPane };
      return 0;
    })()`);
    // 새 셸이 처음 뜰 때 ConPTY가 화면을 지우고 다시 그린다. 그 전에 xterm에 쓴 승인 화면은 지워져 판정기가 아무것도 못 읽고
    // 행이 '확인 필요'가 된다(느린 CI에서 실패). 첫 프롬프트가 뜬 뒤(최대 30초)에 상태를 심고 화면을 쓴다.
    // 기다림은 하니스에서 한다(한 번의 evaluate는 12초를 넘기면 끊긴다).
    await waitFor(() => evaluate(`['paneClaude', 'paneBottomLeft', 'paneBottomRight'].every(key => !window.__u2Setup[key] || window.__u2Setup[key].atPrompt)`), '2×2 셸 첫 프롬프트', 30000);
    // PTY 크기 보내기는 바뀌는 즉시 나간다(C6). 분할 직후의 크기 변경이 화면을 쓴 뒤에 닿으면 ConPTY가 화면을 다시 그려
    // 직접 쓴 승인 화면이 지워진다. 마지막 크기 보내기 뒤 0.6초 조용해질 때까지 기다린다.
    await waitFor(() => evaluate(`(() => { const p = window.__u2Setup.paneClaude; return !p || (!p.resizeTimer && performance.now() - (p.lastPtyResizeAt ?? -Infinity) > 600); })()`), '승인 화면 패인 크기 안정', 10000);
    const setupInfo = await evaluate(`(async () => {
      const { created, paneClaude, paneBottomLeft, paneBottomRight, extraPane } = window.__u2Setup;
      const now = Date.now();
      // 패널 2(오른쪽 위): Claude 승인 대기 (4분째) — 실제 승인 화면 출력 + hookState로 안정 유지
      if (paneClaude) {
        paneClaude.agentState = 'started';
        paneClaude.agentName = 'claude';
        paneClaude.tab.customName = 'fix-tax';
        paneClaude.hookState = 'waiting';
        paneClaude.detectedState = 'waiting';
        paneClaude.detectedWaitKind = 'approval';
        paneClaude.detectedWaitingSince = now - 4 * 60000;
        paneClaude.detectedSummary = 'Do you want to proceed with deleting temp files?';
        await new Promise(resolve => paneClaude.terminal.write(
          '\\r\\nDo you want to proceed with deleting temp files?\\r\\n1. Yes\\r\\n2. No\\r\\n',
          resolve
        ));
        window.hermitSessions?.setForTest?.(paneClaude.id, {
          provider: 'claude', model: 'claude-opus-5-5', contextTokens: 64000, contextWindow: 200000
        });
      }
      // 패널 3(왼쪽 아래): Codex 작업 중
      if (paneBottomLeft) {
        paneBottomLeft.agentState = 'started';
        paneBottomLeft.agentName = 'codex';
        paneBottomLeft.tab.terminalTitle = 'refactor-auth';
        paneBottomLeft.hookState = 'working';
        paneBottomLeft.detectedState = 'working';
        paneBottomLeft.detectedSummary = '단위 테스트 실행 중';
        paneBottomLeft.runId = null;
        window.hermitSidebarSparkline?.record?.(paneBottomLeft.id, 1800, now);
        window.hermitSessions?.setForTest?.(paneBottomLeft.id, {
          provider: 'codex', model: 'gpt-5.4', contextTokens: 84000, contextWindow: 200000
        });
      }
      // 나머지 셸 3개는 유휴 유지 (paneBottomRight, extraPane, 기존 셸)
      if (paneBottomRight) {
        paneBottomRight.lastResult = { command: 'npm test', exitCode: 0, ok: true, duration: 2300, seen: true, at: now - 120000 };
      }

      tasksSidebar();
      return {
        created,
        leavesCount: leaves().length,
        claudeId: paneClaude?.id ?? null,
        codexId: paneBottomLeft?.id ?? null,
        hiddenShellId: extraPane?.id ?? null,
        shellId: paneBottomRight?.id ?? null
      };
    })()`);

    createdPaneIds.push(...setupInfo.created);
    assert.equal(setupInfo.leavesCount, 4, '2×2 분할(4개 패인) 생성');
    // 화면 판정기(B9)가 위 승인 화면을 실제로 읽어 '승인 대기'로 확정하는지 먼저 본다(최대 5초).
    // 판정기는 350ms마다 다시 읽으며 대기 시작을 '처음 본 때'로 덮어쓰므로, 확정된 뒤 이 패인의 판정을 멈추고(clear)
    // 같은 결과를 4분 전 시각으로 심는다. 유휴 프롬프트는 출력이 없어 판정이 다시 돌지 않는다.
    // 느린 실행(CI)에서는 크기 변경에 따른 ConPTY의 다시 그리기가 늦게 와 직접 쓴 승인 화면을 지울 수 있다.
    // 판정 직전에 화면에 승인 화면이 있는지 보고, 지워졌으면 다시 쓴 뒤 판정한다(최대 15초).
    const claudeRef = `panes.get(${JSON.stringify(setupInfo.claudeId)})`;
    const approvalOnScreen = `(() => { const t = ${claudeRef}.terminal; const b = t.buffer.active;
      for (let i = 0; i < t.rows; i++) if (b.getLine(b.viewportY + i)?.translateToString(true).includes('Do you want to proceed')) return true; return false; })()`;
    let detectedKind = null;
    try {
      await waitFor(async () => {
        if (!await evaluate(approvalOnScreen)) {
          await evaluate(`new Promise(resolve => ${claudeRef}.terminal.write('\\r\\nDo you want to proceed with deleting temp files?\\r\\n1. Yes\\r\\n2. No\\r\\n', resolve)).then(() => 0)`);
          await sleep(400);
          if (!await evaluate(approvalOnScreen)) return false;
        }
        // 판정은 pty 출력이 올 때 돈다. 승인 화면은 xterm에 직접 썼으므로(유휴 프롬프트라 출력 없음) 직접 돌린다.
        detectedKind = await evaluate(`(async () => { const pane = ${claudeRef}; window.hermitAgentDetector.scanPane(pane);
          for (let i = 0; i < 20 && pane.detectedWaitKind !== 'approval'; i++) await new Promise(resolve => setTimeout(resolve, 100));
          return pane.detectedWaitKind ?? null; })()`);
        return detectedKind === 'approval';
      }, 'B9 approval detected', 15000);
    } catch {
      console.log('note: B9 판정 실패 때 화면 ' + JSON.stringify(await evaluate(`(() => { const t = ${claudeRef}.terminal; const b = t.buffer.active; return [...Array(t.rows).keys()].map(i => b.getLine(b.viewportY + i)?.translateToString(true)); })()`)));
    }
    const detectedApproval = await evaluate(`(async () => {
      const pane = ${claudeRef};
      if (!pane) return null;
      const kind = pane.detectedWaitKind;
      window.hermitAgentDetector.clear(pane);
      pane.detectedState = 'waiting';
      pane.detectedWaitKind = 'approval';
      pane.detectedSummary = 'Do you want to proceed with deleting temp files?';
      pane.detectedWaitingSince = Date.now() - 4 * 60000;
      // The base fixtures or earlier scenarios can finish reporting a missing CLI
      // or background command while the new shell panels start. Keep non-scenario
      // panes idle without hiding real PTY exits.
      for (const p of panes.values()) {
        if (window.__u2Setup.created.includes(p.id)) continue;
        p.hookState = undefined;
        p.detectedState = undefined;
        p.detectedWaitKind = undefined;
        p.detectedSummary = '';
        p.failure = null;
        if (p.lastResult) p.lastResult.seen = true;
        if (p.tab.task) {
          const rt = runtime(p.tab.task);
          rt.tuiState = undefined;
          rt.unreadDone = false;
        }
      }
      tasksSidebar();
      return kind;
    })()`);
    assert.equal(detectedApproval, 'approval', 'B9: 승인 화면을 읽어 승인 대기로 판정');
    await sleep(150);

    if (ui.next) await checkNext(setupInfo); else await checkClassic(setupInfo);

    // 7) 왼쪽 폭 240, 284, 420px 캡처
    for (const w of [240, 284, 420]) {
      await evaluate(`document.body.style.setProperty("--workspaces-custom", "${w}px"); true`);
      await sleep(150);
      if (ui.next) assert.equal(await evaluate(`${ui.listEl}.scrollWidth - ${ui.listEl}.clientWidth`), 0, w + 'px에서 목록이 가로로 넘친다');
      await shot('u2-width-' + w);
    }

    // 8) B10 접근성: 행 aria-label("상태, 이유, 에이전트, 위치" 순서), 공간 헤더 aria-label, 라이트·고대비 테마 검증
    const a11yCheck = await evaluate(`(() => {
      document.body.style.setProperty("--workspaces-custom", "284px");
      const pc = panes.get(${JSON.stringify(setupInfo.claudeId)});
      if (pc) {
        window.hermitAgentDetector?.clear(pc);
        pc.hookState = 'waiting';
        pc.detectedState = 'waiting';
        pc.detectedWaitKind = 'approval';
        pc.detectedWaitingSince = Date.now() - 4 * 60000;
        pc.detectedSummary = 'Do you want to proceed with deleting temp files?';
      }
      const px = panes.get(${JSON.stringify(setupInfo.codexId)});
      if (px) {
        window.hermitAgentDetector?.clear(px);
        px.hookState = 'working';
        px.detectedState = 'working';
        px.detectedSummary = '단위 테스트 실행 중';
      }
      tasksSidebar();
      if (${ui.next}) return null;
      const claudeMain = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.claudeId)} + '"] .terminal-row-main');
      const codexMain = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.codexId)} + '"] .terminal-row-main');
      const shellMain = document.querySelector('[data-terminal-row="' + ${JSON.stringify(setupInfo.shellId)} + '"] .terminal-row-main');
      const headBtn = document.querySelector('#terminal-rows .space-group-head-2l[data-attention="true"] .space-group-btn');
      return {
        claudeAria: claudeMain?.getAttribute('aria-label') || '',
        codexAria: codexMain?.getAttribute('aria-label') || '',
        shellAria: shellMain?.getAttribute('aria-label') || '',
        headAria: headBtn?.getAttribute('aria-label') || ''
      };
    })()`);
    if (ui.next) await checkNextLabels(setupInfo); else await checkClassicLabels(setupInfo, a11yCheck);

    // 라이트 테마 확인 + 스크린샷
    await evaluate('window.hermitTheme?.set?.("light"); true');
    await sleep(200);
    assert.equal(await evaluate('document.documentElement.dataset.theme'), 'light', 'B10: 라이트 테마 적용');
    await shot('u2-b10-light-284');

    // 고대비(forced-colors + prefers-contrast) 에뮬레이션 확인 + 스크린샷
    if (typeof command === 'function') {
      await command('Emulation.setEmulatedMedia', {
        features: [
          { name: 'forced-colors', value: 'active' },
          { name: 'prefers-contrast', value: 'more' }
        ]
      }).catch(() => {});
      await sleep(200);
      await shot('u2-b10-highcontrast-284');
      await command('Emulation.setEmulatedMedia', { features: [] }).catch(() => {});
    }
    await evaluate(`window.hermitTheme?.set?.(${JSON.stringify(prevTheme)}); true`);
  } finally {
    if (typeof command === 'function') {
      await command('Emulation.setEmulatedMedia', { features: [] }).catch(() => {});
    }
    await evaluate(`(async () => {
      await window.hermitTheme?.set?.(${JSON.stringify(prevTheme)});
      window.hermitTerminalModel?.motionPrefs?.update({ progressRing: true, strongProgress: false, disableAnimations: false });
      document.documentElement.dataset.windowActive = 'true';
      setTerminalStateFilter("all");
      for (const id of ${JSON.stringify(createdPaneIds)}) {
        const p = panes.get(id);
        if (p) await closePane(p, { confirm: false }).catch(() => {});
      }
      if (${JSON.stringify(prevWidth)}) document.body.style.setProperty("--workspaces-custom", ${JSON.stringify(prevWidth)});
      else document.body.style.removeProperty("--workspaces-custom");
      window.hermitSidebarActivity?.feed?.clear();
      window.hermitSidebarActivity?.render();
      tasksSidebar();
      return true;
    })()`).catch(() => {});
    try {
      await waitFor(() => evaluate('leaves().length <= ' + Math.max(1, initialLeaves)), '2x2 splits cleaned back', 10000);
    } catch {}
  }
};
