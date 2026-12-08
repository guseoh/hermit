// 상태바 사용량 단추 하나(설계 §6): 세 에이전트의 5시간·주간을 함께 보이고, 누르면 전체 보기가 열린다.
// 에이전트별 상세는 그 안의 탭에서 본다.
module.exports = async ({ evaluate, waitFor, sleep, shot, assert }) => {
  const nowSec = Math.floor(Date.now() / 1000);
  await evaluate(`window.hermitAgentUsage.setDataForTest({
    codex: { provider: 'codex', installed: true, plan: 'Plus', session: { usedPercent: 95, resetsAt: ${nowSec + 11580} }, weekly: { usedPercent: 50, resetsAt: ${nowSec + 300000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 52, resetsAt: ${nowSec + 11640} }, weekly: { usedPercent: 91, resetsAt: ${nowSec + 400000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    agy: { provider: 'agy', installed: true, plan: null, session: null, weekly: null, status: 'unsupported', reason: '한도 정보 없음', updatedAt: Date.now() }
  }); true`);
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
  await evaluate('byId("agent-usage-popover").querySelector(".usage-row[data-provider=claude]").click(); 0');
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

  await evaluate('byId("agent-usage-popover").hidePopover(); 0');
  // 뒤 시나리오(9z4-policy 등)에 agy 소진 상태가 남지 않도록 초기화한다(CI에는 agy가 없어 자동 refresh로 지워지지 않음).
  await waitFor(() => evaluate('window.hermitAgentUsage.refresh({ providers: ["agy"], manual: true }).then(() => !window.hermitAgentUsage.state.agyExhausted)'), 'agyExhausted cleared', 15000);
};
