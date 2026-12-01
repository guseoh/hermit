// UI 13단계-3: 에이전트 사용량 상태바·팝오버(§1) 스모크 검증.
module.exports = async ({ evaluate, waitFor, shot, assert }) => {
  const nowSec = Math.floor(Date.now() / 1000);
  await evaluate(`window.hermitAgentUsage.setDataForTest({
    codex: { provider: 'codex', installed: true, plan: 'Plus', session: { usedPercent: 95, resetsAt: ${nowSec + 11580} }, weekly: { usedPercent: 50, resetsAt: ${nowSec + 300000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 52, resetsAt: ${nowSec + 11640} }, weekly: { usedPercent: 91, resetsAt: ${nowSec + 400000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    agy: { provider: 'agy', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: Date.now() }
  }); true`);

  // 상태바 세그먼트에 가장 빠듯한 창의 남은 %가 표시된다(Claude 9%, Codex 5%).
  const segs = await evaluate(`({
    claude: document.querySelector('#agent-usage [data-statusbar-widget=claude] .usage-pct')?.textContent,
    codex: document.querySelector('#agent-usage [data-statusbar-widget=codex] .usage-pct')?.textContent,
    codexSev: document.querySelector('#agent-usage [data-statusbar-widget=codex]')?.dataset.severity
  })`);
  assert.equal(segs.claude, '9%');
  assert.equal(segs.codex, '5%');
  assert.equal(segs.codexSev, 'critical');

  // 팝오버 열기 → 상세/간략, 남음/사용 전환, 세부 보기, Esc 닫기.
  await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=claude]").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover open');
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Codex · Plus")'));
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Claude · Pro")'));
  await shot('87-agent-usage-popover');

  // 남음 → 사용 전환
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.equal(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=codex] .usage-pct").textContent'), '95%');
  // 다시 남음으로 복구
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.equal(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=codex] .usage-pct").textContent'), '5%');

  // 간략 전환
  await evaluate('[...byId("agent-usage-popover").querySelectorAll(".usage-layout-toggle button")][1].click(); 0');
  assert.equal(await evaluate('byId("agent-usage-popover").querySelectorAll(".usage-row.is-compact").length'), 3);
  await evaluate('[...byId("agent-usage-popover").querySelectorAll(".usage-layout-toggle button")][0].click(); 0');

  // 토큰 만료 상태 표시(오류 대화상자 없이 한 줄 이유)
  await evaluate(`window.hermitAgentUsage.setDataForTest({
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: null, weekly: null, status: 'stale-token', reason: '토큰 만료 · Claude Code를 한 번 실행하면 갱신됩니다', updatedAt: Date.now() }
  }); true`);
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("토큰 만료")'));

  // agy 소진 감지
  await evaluate('window.hermitAgentUsage.feedAgyOutput({ launcher: "agy" }, "Error: Individual quota reached on model gemini-2.5"); true');
  assert.equal(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=agy] .usage-pct").textContent'), '소진');

  await evaluate('byId("agent-usage-popover").hidePopover(); 0');
};
