// 설정 > 작업공간 > 터미널 목록(설계 §3.2): 유휴 셸 숨기기, 일반 셸 보이기, 둘째 줄 칸, 넓을 때 한 줄.
module.exports = async ({ ui, evaluate, waitFor, shot, assert }) => {
  const saved = await evaluate('localStorage.getItem("hermit-terminal-list-v1")');
  const pane = 'document.querySelector("[data-settings-pane=workspace]")';
  const control = label => `[...${pane}.querySelectorAll("input[role=switch]")].find(n => n.getAttribute("aria-label") === ${JSON.stringify(label)})`;
  const flip = label => evaluate(`(() => { const n = ${control(label)}; n.click(); return n.checked; })()`);
  const rows = `${ui.listEl}.querySelectorAll("[data-terminal-row]")`;
  // 보이는 줄 가운데 유휴 셸(앞선 시나리오가 프로젝트 거르기를 남겨 두어도 맞게).
  const shellIdle = `(() => { const byId2 = new Map(terminalItems().map(i => [i.id, i])); return [...${ui.listEl}.querySelectorAll("[data-terminal-row]")].filter(r => { const i = byId2.get(r.dataset.terminalRow); return i && i.agent === "shell" && i.state === "idle"; }).length; })()`;
  try {
    // 앞선 시나리오가 기록 보기·프로젝트 거르기를 남겨 두었어도 터미널 목록에서 시작한다.
    await evaluate('terminalView = "terminals"; projectFilter = ""; byId("project-search").value = ""; tasksSidebar(); 0');
    await ui.showLeft();
    await ui.showAll();
    await evaluate('openAppSettings(); hermitSettingsHub.selectTab("workspace"); 0');
    await waitFor(() => evaluate('!!' + control('유휴 셸 숨기기')), 'terminal list card');
    await shot('9i-terminal-list-settings');
    // 설정의 스위치는 폭이 있어야 보인다(width: auto 규칙에 0px이 되던 문제).
    assert.deepEqual(await evaluate(`[...${pane}.querySelectorAll("input[role=switch]")].filter(n => !${ui.next} || (n.closest('.settings-hub-row') ?? n.parentElement).getClientRects().length).map(n => Math.round(n.getBoundingClientRect().width))`).then(list => [...new Set(list)]), [32]);
    const before = await evaluate(rows + '.length');
    const idle = await evaluate(shellIdle);
    assert.ok(idle > 0, '유휴 셸이 있어야 시험이 된다');

    // 유휴 셸 숨기기
    assert.equal(await flip('유휴 셸 숨기기'), true);
    await waitFor(async () => (await evaluate(rows + '.length')) === before - idle, 'idle shells hidden');
    if (!ui.next) {
    const totalCount = await evaluate('terminalItems().length');
    // 머리줄 글자는 보기에 따라 '프로젝트 N' 또는 '터미널 N'이다. 터미널 개수는 data-terminal-count에 늘 거르기 전 전체로 남는다.
    assert.equal(await evaluate('byId("terminal-count").dataset.terminalCount'), String(totalCount), '머리줄 개수는 거르기 전 전체');
    }
    await flip('유휴 셸 숨기기');
    await waitFor(async () => (await evaluate(rows + '.length')) === before, 'idle shells back');

    // 일반 셸을 끄면 '유휴 셸 숨기기'는 쓸 수 없다.
    assert.equal(await flip('일반 셸 보이기'), false);
    assert.equal(await evaluate(control('유휴 셸 숨기기') + '.disabled'), true);
    await waitFor(async () => (await evaluate(rows + '.length')) === before - idle, 'plain shells hidden');
    await flip('일반 셸 보이기');

    // 새 화면의 줄은 모양이 정해져 있어 '둘째 줄'·'넓을 때 한 줄'을 숨긴다(저장한 값은 그대로).
    if (ui.next) {
      assert.deepEqual(await evaluate(`[...${pane}.querySelectorAll('.settings-hub-row')].filter(r => ['둘째 줄', '넓을 때 한 줄'].includes(r.querySelector('strong')?.textContent)).map(r => r.getClientRects().length)`), [0, 0]);
      return;
    }
    // 둘째 줄에서 위치를 빼면 '패널 N'·'스크래치'가 사라진다.
    await evaluate(`${pane}.querySelector("input[data-field=location]").click(); 0`);
    await waitFor(() => evaluate(`[...byId("terminal-rows").querySelectorAll(".terminal-row-meta")].every(n => !/패널 \\d|스크래치/.test(n.textContent))`), 'location field removed');
    await evaluate(`${pane}.querySelector("input[data-field=location]").click(); 0`);

    // 넓을 때 한 줄: 왼쪽 패널을 넓히면 한 줄 모양이 된다.
    await flip('넓을 때 한 줄');
    await evaluate('byId("app-settings").close(); document.body.style.setProperty("--workspaces-custom", "460px"); 0');
    const widthBefore = await evaluate('byId("workspaces-panel").getBoundingClientRect().width');
    if (widthBefore >= 420) {
      await waitFor(() => evaluate('byId("terminal-rows").dataset.oneLine === "true"'), 'one line when wide');
      await shot('9i-terminal-list-one-line');
    }
  } finally {
    await evaluate(`(() => { ${saved === null ? 'localStorage.removeItem("hermit-terminal-list-v1")' : 'localStorage.setItem("hermit-terminal-list-v1", ' + JSON.stringify(saved) + ')'};
      window.hermitTerminalModel.listPrefs.update(JSON.parse(localStorage.getItem("hermit-terminal-list-v1") ?? "{}"));
      document.body.style.removeProperty("--workspaces-custom"); if (byId("app-settings").open) byId("app-settings").close(); return true; })()`);
  }
};
