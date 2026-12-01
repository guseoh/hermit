// UI 13단계-3: 에이전트 사용량 상태바·팝오버(§1) 스모크 검증. 세그먼트마다 그 에이전트 탭이 열린다.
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

  // 상태바에 가장 빠듯한 창과 초기화까지 남은 시간이 함께 보인다(Claude: 주간, Codex: 5h).
  assert.match(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=claude] .usage-win").textContent'), /^주간 · \d+d$/);
  assert.match(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=codex] .usage-win").textContent'), /^5h · \d+h$/);

  const activeView = () => evaluate('byId("agent-usage-popover").querySelector(".usage-tab[aria-pressed=true]")?.dataset.view');
  const detailProvider = () => evaluate('byId("agent-usage-popover").querySelector(".usage-detail-body")?.dataset.provider ?? null');

  // Claude 세그먼트 → Claude 탭이 열린다.
  await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=claude]").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover open');
  assert.equal(await activeView(), 'claude');
  assert.equal(await detailProvider(), 'claude');
  assert.equal(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=claude]").getAttribute("aria-expanded")'), 'true');
  assert.equal(await evaluate('byId("agent-usage-popover").querySelectorAll(".usage-window").length'), 2);
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Pro")'));
  await shot('87-agent-usage-claude');

  // 같은 세그먼트를 다시 누르면 닫힌다.
  await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=claude]").click(); 0');
  assert.equal(await evaluate('byId("agent-usage-popover").matches(":popover-open")'), false);

  // Codex 세그먼트 → Codex 탭(이전과 달리 같은 화면이 아니다).
  await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=codex]").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover open (codex)');
  assert.equal(await activeView(), 'codex');
  assert.equal(await detailProvider(), 'codex');
  assert.equal(await evaluate('byId("agent-usage-popover").querySelector(".usage-window[data-severity=critical] .usage-window-pct")?.textContent'), '5%');
  await shot('87-agent-usage-codex');

  // 열린 상태에서 Claude 세그먼트를 누르면 닫히지 않고 Claude 탭으로 바뀐다.
  await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=claude]").click(); 0');
  assert.equal(await evaluate('byId("agent-usage-popover").matches(":popover-open")'), true);
  assert.equal(await detailProvider(), 'claude');

  // '전체' 탭 → 모든 에이전트 목록, 줄을 누르면 그 에이전트 탭으로 간다.
  await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=all]").click(); 0');
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Codex · Plus")'));
  assert.ok(await evaluate('byId("agent-usage-popover").textContent.includes("Claude · Pro")'));
  assert.equal(await evaluate('byId("agent-usage-popover").querySelectorAll(".usage-row").length'), 3);
  await shot('87-agent-usage-all');
  await evaluate('byId("agent-usage-popover").querySelector(".usage-row[data-provider=codex]").click(); 0');
  assert.equal(await detailProvider(), 'codex');

  // 남음 → 사용 전환
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.equal(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=codex] .usage-pct").textContent'), '95%');
  // 다시 남음으로 복구
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.equal(await evaluate('document.querySelector("#agent-usage [data-statusbar-widget=codex] .usage-pct").textContent'), '5%');

  await evaluate('byId("agent-usage-popover").querySelector(".usage-tab[data-view=claude]").click(); 0');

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
