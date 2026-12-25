// 설정 > 작업공간 > 터미널 목록(설계 §3.2): 유휴 셸 숨기기, 일반 셸 보이기.
module.exports = async ({ ui, evaluate, waitFor, shot, assert }) => {
  const saved = await evaluate('localStorage.getItem("hermit-terminal-list-v1")');
  const pane = 'document.querySelector("[data-settings-pane=workspace]")';
  const control = label => `[...${pane}.querySelectorAll("input[role=switch]")].find(n => n.getAttribute("aria-label") === ${JSON.stringify(label)})`;
  const flip = label => evaluate(`(() => { const n = ${control(label)}; n.click(); return n.checked; })()`);
  const rows = `${ui.listEl}.querySelectorAll("[data-terminal-row]")`;
  // 보이는 줄 가운데 유휴 셸(앞선 시나리오가 프로젝트 거르기를 남겨 두어도 맞게).
  const shellIdle = `(() => { const byId2 = new Map(terminalItems().map(i => [i.id, i])); return [...${ui.listEl}.querySelectorAll("[data-terminal-row]")].filter(r => { const i = byId2.get(r.dataset.terminalRow); return i && i.agent === "shell" && i.state === "idle"; }).length; })()`;
  try {
    await ui.showLeft();
    await ui.showAll();
    await evaluate('openAppSettings(); hermitSettingsHub.selectTab("workspace"); 0');
    await waitFor(() => evaluate('!!' + control('유휴 셸 숨기기')), 'terminal list card');
    await shot('9i-terminal-list-settings');
    // 설정의 스위치는 폭이 있어야 보인다(width: auto 규칙에 0px이 되던 문제).
    assert.deepEqual(await evaluate(`[...${pane}.querySelectorAll("input[role=switch]")].filter(n => (n.closest('.settings-hub-row') ?? n.parentElement).getClientRects().length).map(n => Math.round(n.getBoundingClientRect().width))`).then(list => [...new Set(list)]), [32]);
    const before = await evaluate(rows + '.length');
    const idle = await evaluate(shellIdle);
    assert.ok(idle > 0, '유휴 셸이 있어야 시험이 된다');

    // 유휴 셸 숨기기
    assert.equal(await flip('유휴 셸 숨기기'), true);
    await waitFor(async () => (await evaluate(rows + '.length')) === before - idle, 'idle shells hidden');
    await flip('유휴 셸 숨기기');
    await waitFor(async () => (await evaluate(rows + '.length')) === before, 'idle shells back');

    // 일반 셸을 끄면 '유휴 셸 숨기기'는 쓸 수 없다.
    assert.equal(await flip('일반 셸 보이기'), false);
    assert.equal(await evaluate(control('유휴 셸 숨기기') + '.disabled'), true);
    await waitFor(async () => (await evaluate(rows + '.length')) === before - idle, 'plain shells hidden');
    await flip('일반 셸 보이기');
  } finally {
    await evaluate(`(() => { ${saved === null ? 'localStorage.removeItem("hermit-terminal-list-v1")' : 'localStorage.setItem("hermit-terminal-list-v1", ' + JSON.stringify(saved) + ')'};
      window.hermitTerminalModel.listPrefs.update(JSON.parse(localStorage.getItem("hermit-terminal-list-v1") ?? "{}"));
      if (byId("app-settings").open) byId("app-settings").close(); return true; })()`);
  }
};
