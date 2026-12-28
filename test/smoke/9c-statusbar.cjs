// 창 전체 하단 상태바 — 양쪽 패널을 접어도 창 폭 그대로, 확인된 0%와 미조회(—) 구별,
// 지금 터미널 에이전트 강조, 좁은 창에서도 가장 부족한 값이 남고 다시 넓히면 복원, 사용자 숨김 설정 유지.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert }) => {
  const nowSec = Math.floor(Date.now() / 1000);
  const seg = id => `byId("usage-button").querySelector(".usage-agent[data-provider=${id}]")`;
  const original = await evaluate('window.hermitTerminalConfig.runningAgent.toString()');
  // 한도 소진 상태가 뒤의 DAG 배정 시험에 남지 않게 한다.
  const prevUsage = await evaluate('JSON.stringify({claude:null,codex:null,agy:null,...window.hermitAgentUsage.state.data})');
  const prevSb = await evaluate('JSON.stringify(window.hermitStatusbar.getConfig())');
  try {
    await evaluate('window.hermitStatusbar.update({ compactUsage: false, showSystemChips: true }); true');
    await evaluate(`window.hermitAgentUsage.setDataForTest({
      claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 100, resetsAt: ${nowSec + 3600} }, weekly: { usedPercent: 40, resetsAt: ${nowSec + 400000} }, status: 'ok', reason: '', updatedAt: Date.now() },
      codex: { provider: 'codex', installed: true, plan: null, session: null, weekly: null, status: 'error', reason: '조회 실패', updatedAt: Date.now() },
      agy: { provider: 'agy', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: Date.now() }
    }); true`);
    assert.equal(await evaluate(seg('claude') + '.querySelector(".usage-pct").textContent'), '0%', '확인된 0%는 그대로');
    assert.equal(await evaluate(seg('codex') + '.querySelector(".usage-pct").textContent'), '—', '미조회는 —');
    assert.match(await evaluate('byId("usage-button").getAttribute("aria-label")'), /Codex 조회 실패/);
    assert.equal(await evaluate(seg('claude') + '.querySelector(".usage-name").textContent'), 'Claude');

    // 양쪽 패널을 접어도 상태바는 창 전체 폭이다.
    await evaluate('toggleSidebar("workspaces-panel", true); toggleSidebar("results-panel", true); true');
    await sleep(200);
    const width = await evaluate('[byId("agent-usage").getBoundingClientRect().width, innerWidth]');
    assert.ok(Math.abs(width[0] - width[1]) <= 1, '창 폭: ' + width);

    // 포커스한 터미널에서 도는 에이전트(Codex)를 강조한다. 가짜 판정은 그 터미널을 받았을 때만 codex라고 답한다.
    await evaluate(`(() => { const pane = [...panes.values()].find(item => item.running && item.tab?.workArea && item.section.getClientRects().length);
      window.hermitTerminalConfig.runningAgent = candidate => (candidate === pane ? "codex" : null);
      pane.terminal.focus(); window.smokeFocusPane = pane;
      // 스모크 창에는 OS 포커스가 없어 focus()가 focusin을 내지 않을 수 있다.
      document.activeElement.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); return true; })()`);
    await waitFor(() => evaluate(seg('codex') + '.dataset.active === "true" && !' + seg('claude') + '.dataset.active'), 'codex highlighted').catch(async error => {
      error.message += ' ' + await evaluate('JSON.stringify({ active: document.activeElement?.className, inPane: smokeFocusPane.section.contains(document.activeElement), codex: ' + seg('codex') + '.dataset.active ?? null })');
      throw error;
    });

    // 좁은 창: 단계별로 줄이고, 지금 에이전트가 Codex여도 가장 부족한 Claude(0%)가 남는다(F-21). 절전·리소스도 남는다. 단추를 누르면 전체 사용량이 열린다.
    await command('Emulation.setDeviceMetricsOverride', { width: 300, height: 600, deviceScaleFactor: 1, mobile: false });
    const shownParts = '[...byId("usage-button").querySelectorAll(".usage-agent")].filter(n => getComputedStyle(n).display !== "none").map(n => n.dataset.provider)';
    await waitFor(() => evaluate('(byId("agent-usage").dataset.squeeze ?? "").includes("tight") && ' + shownParts + '.includes("claude") && [...' + seg('claude') + '.querySelectorAll(".usage-pct")].some(n => n.getClientRects().length && n.textContent === "0%")'), 'the scarcest value stays').catch(async error => {
      error.message += ' ' + await evaluate('(() => { const bar = byId("agent-usage"); return JSON.stringify({ inner: innerWidth, scroll: bar.scrollWidth, client: bar.clientWidth, squeeze: bar.dataset.squeeze ?? null, shown: ' + shownParts + ', kids: [...bar.children].map(n => (n.dataset.statusbarWidget || n.className) + ":" + Math.round(n.getBoundingClientRect().width) + (n.hidden ? "h" : "")) }); })()');
      throw error;
    });
    assert.equal(await evaluate('byId("agent-usage").scrollWidth <= byId("agent-usage").clientWidth + 1'), true, '한 줄에 맞는다 ' +
      await evaluate('(() => { const bar = byId("agent-usage"); return JSON.stringify({ scroll: bar.scrollWidth, client: bar.clientWidth, squeeze: bar.dataset.squeeze ?? null, kids: [...bar.children].map(n => (n.id || n.className) + ":" + Math.round(n.getBoundingClientRect().width) + (n.hidden ? "h" : "")) }); })()'));
    assert.equal(await evaluate('getComputedStyle(byId("sleep-button")).display !== "none" && getComputedStyle(byId("resource-button")).display !== "none"'), true);
    await shot('9c-statusbar-narrow');
    await evaluate('byId("usage-button").click(); 0');
    await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover');
    assert.equal(await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[aria-pressed=true]")?.dataset.view'), 'all');
    await evaluate('byId("agent-usage-popover").hidePopover(); 0');

    // 사용자가 숨긴 위젯은 좁힘·복원과 별개로 숨김을 유지하고, 넓히면 나머지는 제자리로 돌아온다.
    await evaluate('window.hermitStatusbar.setVisible("agy", false); true');
    await command('Emulation.clearDeviceMetricsOverride', {});
    await waitFor(() => evaluate('!byId("agent-usage").dataset.squeeze'), 'restored when wide');
    assert.equal(await evaluate(seg('agy')), null, '숨긴 에이전트는 단추에 없다');
    assert.equal(await evaluate('getComputedStyle(' + seg('claude') + ').display !== "none"'), true);
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {}).catch(() => {});
    await evaluate(`window.hermitTerminalConfig.runningAgent = (${original}); window.hermitStatusbar.update(${prevSb}); window.hermitAgentUsage.setDataForTest(${prevUsage});
      toggleSidebar("workspaces-panel", false); toggleSidebar("results-panel", false); true`);
  }
};
