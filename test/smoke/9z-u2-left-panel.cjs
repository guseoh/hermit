// U2 스모크: 상태 칩 4열 타일, 프로젝트 머리 2줄, 터미널 줄 2줄(높이 44), 스파크라인, 최근 활동, 폭 240/284/420px.
module.exports = async ({ evaluate, waitFor, sleep, shot, assert }) => {
  const prevWidth = await evaluate('document.body.style.getPropertyValue("--workspaces-custom")');
  try {
    // 1) 상태 칩 4열 타일(작업 중·입력 대기·실패·완료) 확인 및 거르기 토글
    const chipIds = await evaluate('[...document.querySelectorAll("#terminal-state-filter .state-chip-tile")].map(n => n.dataset.filter)');
    assert.deepEqual(chipIds, ['working', 'waiting', 'failed', 'done']);
    const chipHeight = await evaluate('Math.round(document.querySelector("#terminal-state-filter .state-chip-tile").getBoundingClientRect().height)');
    assert.equal(chipHeight, 42);

    // 2) 프로젝트 머리 2줄 및 터미널 줄 2줄 + 스파크라인 확인
    assert.ok(await evaluate('!!document.querySelector("#terminal-rows .space-group-head-2l .space-head-line2")'), '프로젝트 머리 2줄 렌더링');
    assert.ok(await evaluate('!!document.querySelector("#terminal-rows .terminal-row-2l .terminal-sparkline")'), '터미널 줄 스파크라인 렌더링');
    const rowHeight = await evaluate('Math.round(document.querySelector("#terminal-rows .terminal-row-2l .terminal-row-main").getBoundingClientRect().height)');
    assert.ok(rowHeight >= 44, '터미널 줄 높이 >= 44px: ' + rowHeight);

    // 3) 최근 활동 추가 및 접기/펼치기 확인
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

    // 4) 칩 거르기 상태 캡처 후 해제
    await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").click(); true');
    assert.equal(await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").getAttribute("aria-pressed")'), 'true');
    await shot('u2-filtered-working');
    await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").click(); true');
    assert.equal(await evaluate('document.querySelector("#terminal-state-filter [data-filter=working]").getAttribute("aria-pressed")'), 'false');

    // 5) 왼쪽 폭 240, 284, 420px 캡처
    for (const w of [240, 284, 420]) {
      await evaluate(`document.body.style.setProperty("--workspaces-custom", "${w}px"); true`);
      await sleep(150);
      await shot('u2-width-' + w);
    }
  } finally {
    await evaluate(`(() => {
      setTerminalStateFilter("all");
      if (${JSON.stringify(prevWidth)}) document.body.style.setProperty("--workspaces-custom", ${JSON.stringify(prevWidth)});
      else document.body.style.removeProperty("--workspaces-custom");
      window.hermitSidebarActivity?.feed?.clear();
      window.hermitSidebarActivity?.render();
      return true;
    })()`);
  }
};
