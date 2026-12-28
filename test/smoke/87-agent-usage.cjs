// 상태바 사용량 단추 하나(설계 §6): 세 에이전트의 5시간·주간을 함께 보이고, 누르면 전체 보기가 열린다.
// 에이전트별 상세는 그 안의 탭에서 본다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, profile }) => {
  const prevSb = await evaluate('JSON.stringify(window.hermitStatusbar.getConfig())');
  const nowSec = Math.floor(Date.now() / 1000);
  await evaluate(`window.hermitAgentUsage.setDataForTest({
    codex: { provider: 'codex', installed: true, plan: 'Plus', session: { usedPercent: 95, resetsAt: ${nowSec + 11580} }, weekly: { usedPercent: 50, resetsAt: ${nowSec + 300000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 52, resetsAt: ${nowSec + 11640} }, weekly: { usedPercent: 91, resetsAt: ${nowSec + 400000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    agy: { provider: 'agy', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: Date.now() }
  }); true`);
  // 기본은 쓰는 에이전트를 모두 보인다(F-21).
  await evaluate('window.hermitStatusbar.update({ compactUsage: window.hermitStatusbar.defaultConfig?.compactUsage ?? false }); true');
  assert.equal(await evaluate('byId("usage-button").querySelectorAll(".usage-agent").length'), 3, '기본은 세 에이전트 모두');

  // 요약 설정: 가장 부족한 에이전트 1개 + '+2' 배지(숨긴 에이전트 경고 전달), 클릭 시 전체 팝오버.
  // 위험한 정도가 같으면 지금 보는 에이전트가 먼저다. 앞 시나리오가 에이전트 탭을 남겨도 같은 결과가 나오게 셸 탭을 보고 잰다.
  await evaluate(`(async () => { const shell = [...panes.values()].find(p => p.launcher === 'shell' && p.running && p.tab?.workArea) ?? await newShellTab(undefined, workAreaFor());
    activateWorkAreaTab(shell.tab); focusWorkspacePanel(shell.tab.workArea.panel); selectPane(shell, true); return true; })()`);
  await evaluate('window.hermitStatusbar.update({ compactUsage: true }); true');
  assert.equal(await evaluate('byId("usage-button").dataset.compact'), 'true', '요약 1개 설정');
  assert.equal(await evaluate('byId("usage-button").querySelector(".usage-agent").dataset.provider'), 'codex', '가장 부족한 에이전트');
  assert.equal(await evaluate('byId("usage-button").querySelectorAll(".usage-agent").length'), 1, '요약 모드 에이전트 1개');
  assert.equal(await evaluate('byId("usage-button").querySelector(".usage-summary-more")?.textContent'), '+2', '나머지 에이전트 수 배지');
  assert.equal(await evaluate('byId("usage-button").querySelector(".usage-summary-more")?.dataset.severity'), 'critical', '숨긴 에이전트 경고 전달');

  // 펼침 모드(compactUsage: false)에서도 세 에이전트 5h·주간을 함께 표시한다.
  await evaluate('window.hermitStatusbar.update({ compactUsage: false }); true');
  const part = id => `byId("usage-button").querySelector(".usage-agent[data-provider=${id}]")`;
  const values = id => evaluate(`[...${part(id)}.querySelectorAll(".usage-pct")].map(node => node.textContent)`);

  // 단추 하나에 세 에이전트: 5h·주 남은 %(Claude 48%·9%, Codex 5%·50%), agy는 미조회 —.
  assert.equal(await evaluate('document.querySelectorAll("#agent-usage .usage-segment").length'), 1, '사용량 단추는 하나');
  assert.deepEqual(await values('claude'), ['48%', '9%']);
  assert.deepEqual(await values('codex'), ['5%', '50%']);
  assert.deepEqual(await values('agy'), ['—']);
  assert.equal(await evaluate(part('codex') + '.querySelector(".usage-5h").dataset.severity'), 'critical');
  assert.equal(await evaluate(part('claude') + '.querySelector(".usage-week").dataset.severity'), 'critical');
  assert.match(await evaluate('byId("usage-button").getAttribute("aria-label")'), /Claude 5시간 48% · 주간 9% 남음/);

  const activeView = () => evaluate('byId("agent-usage-popover").querySelector(".usage-tab[aria-pressed=true]")?.dataset.view');
  const detailProvider = () => evaluate('byId("agent-usage-popover").querySelector(".usage-detail-body")?.dataset.provider ?? null');

  // 단추 → 전체 보기(세 에이전트 줄).
  await evaluate('byId("usage-button").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover open');
  assert.equal(await activeView(), 'all');
  assert.equal(await evaluate('byId("usage-button").getAttribute("aria-expanded")'), 'true');
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Codex · Plus")'));
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Claude · Pro")'));
  assert.equal(await evaluate('byId("agent-usage-popover").querySelectorAll(".usage-row").length'), 3);
  await shot('87-agent-usage-all');

  // 같은 단추를 다시 누르면 닫힌다.
  await evaluate('byId("usage-button").click(); 0');
  assert.equal(await evaluate('byId("agent-usage-popover").matches(":popover-open")'), false);

  // 전체 보기의 줄 → 그 에이전트 상세. (닫은 직후 0.3초 안의 클릭은 닫기로 보므로 잠깐 기다린다.)
  await sleep(350);
  await evaluate('byId("usage-button").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover reopen');
  const folder = path.join(profile, 'claude-config', 'projects', 'local-usage');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'today.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(),
    message: { id: 'usage-test', model: 'claude-test', usage: { input_tokens: 17, output_tokens: 6 } } }) + '\n');
  await evaluate('byId("agent-usage-popover").querySelector(".usage-row[data-provider=claude]").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").textContent.includes("오늘 로컬 토큰") && byId("agent-usage-popover").textContent.includes("23 ·")'), '상세에서만 오늘 로컬 집계');
  assert.equal(await detailProvider(), 'claude');
  assert.equal(await evaluate('byId("agent-usage-popover").querySelectorAll(".usage-window").length'), 2);
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Pro")'));
  await shot('87-agent-usage-claude');
  await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=codex]").click(); 0');
  assert.equal(await detailProvider(), 'codex');
  assert.equal(await evaluate('byId("agent-usage-popover").querySelector(".usage-window[data-severity=critical] .usage-window-pct")?.textContent'), '5%');
  await shot('87-agent-usage-codex');

  // 남음 → 사용 전환이 단추에도 반영된다. 다시 남음으로.
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.deepEqual(await values('codex'), ['95%', '50%']);
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.deepEqual(await values('codex'), ['5%', '50%']);

  await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=claude]").click(); 0');

  // 토큰 만료 상태 표시(오류 대화상자 없이 한 줄 이유)
  await evaluate(`window.hermitAgentUsage.setDataForTest({
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: null, weekly: null, status: 'stale-token', reason: '토큰 만료 · Claude Code를 한 번 실행하면 갱신됩니다', updatedAt: Date.now() }
  }); true`);
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("토큰 만료")'));
  assert.deepEqual(await values('claude'), ['—']);

  // agy 소진 감지
  await evaluate('window.hermitAgentUsage.feedAgyOutput({ launcher: "agy" }, "Error: Individual quota reached on model gemini-2.5"); true');
  assert.deepEqual(await values('agy'), ['소진']);

  // A1: 1024×738 · 150% 배율(CSS 683×492), agy 2그룹 데이터에서 전체 → agy → 전체 왕복과 스크롤·Tab 도달 확인.
  const envVp = /^(\d+)x(\d+)$/.exec(process.env.HERMIT_SMOKE_VIEWPORT ?? '');
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 683, height: 492, deviceScaleFactor: 1.5, mobile: false });
    await sleep(250);
    await evaluate(`window.hermitAgentUsage.setDataForTest({
      agy: {
        provider: 'agy', installed: true, plan: 'Pro',
        groups: [
          { name: 'Gemini 4 Neon', session: { usedPercent: 35, resetsAt: ${nowSec + 10000} }, weekly: { usedPercent: 40, resetsAt: ${nowSec + 300000} } },
          { name: 'Claude / GPT', session: { usedPercent: 60, resetsAt: ${nowSec + 12000} }, weekly: { usedPercent: 75, resetsAt: ${nowSec + 320000} } }
        ],
        session: { usedPercent: 60, resetsAt: ${nowSec + 12000} },
        weekly: { usedPercent: 75, resetsAt: ${nowSec + 320000} },
        status: 'ok', reason: '', updatedAt: Date.now()
      }
    }); true`);
    await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=all]").click(); 0');
    assert.equal(await activeView(), 'all');
    const allPosBefore = await evaluate('(() => { const p = byId("agent-usage-popover").getBoundingClientRect(); const a = byId("agent-usage").getBoundingClientRect(); return { top: p.top, bottom: p.bottom, anchorTop: a.top, innerHeight }; })()');
    assert.ok(allPosBefore.top >= 0 && allPosBefore.bottom <= allPosBefore.anchorTop + 1, '전체 팝오버가 상태바 위에 맞는다: ' + JSON.stringify(allPosBefore));

    await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=agy]").click(); 0');
    assert.equal(await detailProvider(), 'agy');
    assert.equal(await evaluate('byId("agent-usage-popover").querySelectorAll(".usage-window").length'), 4, 'agy 2그룹 카드 4장');
    const agyMetrics = await evaluate('(() => { const p = byId("agent-usage-popover").getBoundingClientRect(); const a = byId("agent-usage").getBoundingClientRect(); const s = byId("agent-usage-popover").querySelector(".usage-pop-scroll"); return { top: p.top, bottom: p.bottom, anchorTop: a.top, scrollTop: s.scrollTop, scrollHeight: s.scrollHeight, clientHeight: s.clientHeight }; })()');
    assert.ok(agyMetrics.top >= 0 && agyMetrics.bottom <= agyMetrics.anchorTop + 1, 'agy 팝오버가 화면 안에 든다: ' + JSON.stringify(agyMetrics));
    assert.equal(agyMetrics.scrollTop, 0, '탭 전환 시 스크롤이 맨 위로');
    assert.ok(agyMetrics.scrollHeight > agyMetrics.clientHeight, 'agy 2그룹은 스크롤 영역을 만든다: ' + JSON.stringify(agyMetrics));

    // 스크롤로 마지막 카드와 계정 관리 버튼에 닿는다.
    const afterScroll = await evaluate('(() => { const rect = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }; const s = byId("agent-usage-popover").querySelector(".usage-pop-scroll"); s.scrollTop = s.scrollHeight; return { scrollTop: s.scrollTop, sr: rect(s), lastCard: rect([...s.querySelectorAll(".usage-window")].at(-1)), account: rect(s.querySelector(".usage-pop-link")) }; })()');
    assert.ok(afterScroll.scrollTop > 0, '본문이 실제로 스크롤된다');
    assert.ok(afterScroll.account.bottom <= afterScroll.sr.bottom + 2 && afterScroll.account.top >= afterScroll.sr.top - 2, '스크롤로 계정 관리 버튼이 보인다: ' + JSON.stringify(afterScroll));
    assert.ok(afterScroll.lastCard.top < afterScroll.sr.bottom && afterScroll.lastCard.bottom > afterScroll.sr.top, '스크롤로 마지막 카드가 보인다: ' + JSON.stringify(afterScroll));
    await shot('87-agent-usage-agy-150');

    // Tab 키로 계정 관리 버튼까지 닿고 화면 안으로 스크롤된다.
    await evaluate('(() => { const pop = byId("agent-usage-popover"); pop.querySelector(".usage-pop-scroll").scrollTop = 0; pop.querySelector(".usage-tab[data-view=all]").focus(); return true; })()');
    let reachedAccount = false;
    for (let i = 0; i < 12; i++) {
      await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      if (await evaluate('document.activeElement?.classList?.contains("usage-pop-link") === true')) {
        reachedAccount = true;
        break;
      }
    }
    assert.equal(reachedAccount, true, 'Tab 키로 계정 관리 버튼에 닿는다');
    const tabFocusRect = await evaluate('(() => { const rect = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }; const s = byId("agent-usage-popover").querySelector(".usage-pop-scroll"); return { sr: rect(s), ar: rect(document.activeElement), scrollTop: s.scrollTop }; })()');
    assert.ok(tabFocusRect.ar.bottom <= tabFocusRect.sr.bottom + 2 && tabFocusRect.ar.top >= tabFocusRect.sr.top - 2, 'Tab 포커스 시 계정 관리 버튼이 스크롤 영역 안에 들어온다: ' + JSON.stringify(tabFocusRect));

    // agy → 전체 왕복: 위치가 다시 잡히고 스크롤이 초기화된다.
    await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=all]").click(); 0');
    assert.equal(await activeView(), 'all');
    const allPosAfter = await evaluate('(() => { const p = byId("agent-usage-popover").getBoundingClientRect(); const a = byId("agent-usage").getBoundingClientRect(); const s = byId("agent-usage-popover").querySelector(".usage-pop-scroll"); return { top: p.top, bottom: p.bottom, anchorTop: a.top, scrollTop: s.scrollTop }; })()');
    assert.ok(allPosAfter.top >= 0 && allPosAfter.bottom <= allPosAfter.anchorTop + 1, '전체로 돌아오면 위치가 다시 맞는다: ' + JSON.stringify(allPosAfter));
    assert.equal(allPosAfter.scrollTop, 0, '전체로 돌아오면 스크롤이 0이다');
  } finally {
    if (envVp) {
      await command('Emulation.setDeviceMetricsOverride', { width: Number(envVp[1]), height: Number(envVp[2]), deviceScaleFactor: 0, mobile: false }).catch(() => {});
    } else {
      await command('Emulation.clearDeviceMetricsOverride').catch(() => {});
    }
    await sleep(200);
  }

  await evaluate(`byId("agent-usage-popover").hidePopover(); window.hermitStatusbar.update(${prevSb}); 0`);
  // 뒤 시나리오(9z4-policy 등)에 agy 소진 상태가 남지 않도록 초기화한다(CI에는 agy가 없어 자동 refresh로 지워지지 않음).
  await waitFor(() => evaluate('window.hermitAgentUsage.refresh({ providers: ["agy"], manual: true }).then(() => !window.hermitAgentUsage.state.agyExhausted)'), 'agyExhausted cleared', 15000);
};
