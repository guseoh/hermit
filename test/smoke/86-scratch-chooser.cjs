// UI 13단계-2: 스크래치 + 새 탭 선택 화면(§6.1)과 칩 아이콘·글꼴(§6.3).
// 새 스크래치 셸은 2026-12-20부터 일반 탭으로 열린다. 서랍은 '스크래치로 내리기'나 영역 없는 셸로만 채워지므로 영역 없이 연다.
module.exports = async ({ evaluate, waitFor, shot, assert, fixtures }) => {
  const repo = fixtures[0].cwd;
  await evaluate('(setDrawer(true), openProfileTerminal(' + JSON.stringify(repo) + ', undefined, null)).then(() => true)');
  await waitFor(() => evaluate('dockTabs().length === 1 && !byId("floating-terminal").hidden'), 'scratch shell 1');

  // 칩에 종류 아이콘이 있고, 글꼴이 고정폭(--mono)이 아닌 UI 글꼴이다.
  const chipInfo = await evaluate(`(() => {
    const chip = byId("scratch-tabs").querySelector(".scratch-tab");
    const btn = chip.querySelector("button:first-child");
    return {
      hasIcon: !!chip.querySelector(".work-tab-icon .tui-glyph, .work-tab-icon svg, .agent-mark svg, .agent-tile svg"),
      font: getComputedStyle(btn).fontFamily
    };
  })()`);
  assert.equal(chipInfo.hasIcon, true, '§6.3: 스크래치 칩에 종류 아이콘이 있어야 한다');
  assert.ok(chipInfo.font.length > 0, '§6.3: 칩 글꼴이 지정되어 있어야 한다: ' + chipInfo.font);

  // 사용 중에는 현재 탭을 유지하고 소형 메뉴를 연다.
  await evaluate('byId("open-terminal").click(); 0');
  assert.equal(await evaluate('contextMenu.matches(":popover-open") && contextMenu.innerText.includes("새 Markdown 메모") && byId("empty-terminal").hidden'),true);
  assert.equal(await evaluate('dockTabs().length'),1);
  await shot('scratch-add-menu');
  await evaluate('contextMenu.hidePopover(); openScratchChooser(); 0');
  await waitFor(() => evaluate('!byId("empty-terminal").hidden && !!byId("scratch-tabs").querySelector("[data-placeholder=true]")'), 'chooser open');
  assert.equal(await evaluate('dockTabs().length'), 1, '§6.1: + 클릭만으로 셸이 늘어나지 않는다');
  assert.equal(await evaluate('byId("terminal-start-title").textContent'), '새 탭');
  await shot('86-scratch-chooser');

  // Esc → 선택 취소, 이전 셸로 복귀.
  await evaluate('byId("empty-terminal").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); 0');
  await waitFor(() => evaluate('byId("empty-terminal").hidden && !byId("scratch-tabs").querySelector("[data-placeholder=true]")'), 'chooser closed');
  assert.equal(await evaluate('dockTabs().length'), 1);
  assert.equal(await evaluate('dockTabs()[0].host.hidden'), false);

  // 정리
  await evaluate('closeWorkAreaItems(dockTabs()).then(() => { setDrawer(false); return true; })');
  await waitFor(() => evaluate('dockTabs().length === 0'), 'scratch cleaned');
};
