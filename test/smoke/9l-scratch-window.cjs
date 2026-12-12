// 스크래치(설계 §3.4): 작업 영역 터미널을 스크래치로 내리고 다시 올린다(같은 PTY). 숨긴 스크래치의 실패는 왼쪽 목록에 보인다.
// 떠 있는 창의 위치·크기를 기억하고, 아래쪽 패널로 붙였다 다시 띄운다.
module.exports = async ({ evaluate, waitFor, shot, assert, sleep }) => {
  const saved = await evaluate('localStorage.getItem("hermit-scratch-window-v1")');
  try {
    const setup = await evaluate(`(() => {
      window.__spawnCount = 0;
      if (!window.__spawnWrapped) { const spawn = api.spawn; api.spawn = (...args) => { window.__spawnCount++; return spawn(...args); }; window.__spawnWrapped = true; }
      const pane = [...panes.values()].find(p => p.tab.workArea && !p.tab.task && !isAgentLauncher(p.launcher) && !p.exited);
      if (!pane) return null;
      window.__scratchPane = pane.id;
      return { id: pane.id, tabs: allWorkAreaTabs().length };
    })()`);
    assert.ok(setup, '작업 영역에 셸 터미널이 있어야 한다');

    // 내리기: 탭 메뉴에 있고, 고르면 스크래치의 셸이 된다.
    await evaluate(`(() => { const pane = panes.get(window.__scratchPane); activateWorkAreaTab(pane.tab, false); showTabMenu(pane.tab, 400, 200); return true; })()`);
    const tabMenu = await evaluate('[...document.querySelectorAll(".context-menu button")].map(b => b.textContent)');
    assert.ok(tabMenu.includes('스크래치로 내리기'), JSON.stringify(tabMenu));
    await evaluate('[...document.querySelectorAll(".context-menu button")].find(b => b.textContent === "스크래치로 내리기").click(); true');
    await waitFor(() => evaluate('!panes.get(window.__scratchPane).tab.workArea && !byId("floating-terminal").hidden'), 'tab sent to scratch');
    const moved = await evaluate(`({ dock: dockTabs().some(t => t === panes.get(window.__scratchPane).tab), tabs: allWorkAreaTabs().length, spawns: window.__spawnCount,
      visible: !panes.get(window.__scratchPane).tab.host.hidden, location: terminalItems().find(i => i.id === window.__scratchPane)?.location })`);
    assert.deepEqual(moved, { dock: true, tabs: setup.tabs - 1, spawns: 0, visible: true, location: '스크래치' });

    // 숨긴 스크래치의 실패는 왼쪽 목록에 실패로 보인다.
    await evaluate(`(() => { setDrawer(false); const pane = panes.get(window.__scratchPane); pane.lastResult = { ok: false, at: Date.now(), duration: 5, seen: false, command: "scratch-fail" };
      terminalView = "terminals"; projectFilter = ""; tasksSidebar(); return true; })()`);
    assert.equal(await evaluate('byId("terminal-rows").querySelector("[data-terminal-row=\\"" + window.__scratchPane + "\\"]")?.dataset.state'), 'failed');
    await evaluate('panes.get(window.__scratchPane).lastResult.seen = true; tasksSidebar(); 0');

    // 아래쪽 패널로 붙이기: 작업 영역 아래, 가로 폭 전체.
    await evaluate('setDrawer(true); selectTab(panes.get(window.__scratchPane).tab, true); 0');
    await evaluate('if (byId("floating-terminal").dataset.mode !== "bottom") byId("scratch-dock-mode").click(); 0');
    await sleep(150);
    const bottom = await evaluate(`(() => { const p = byId("floating-terminal").getBoundingClientRect(), m = document.querySelector("main").getBoundingClientRect(), t = byId("panel-tree").getBoundingClientRect();
      return { mode: byId("floating-terminal").dataset.mode, fullWidth: Math.abs(p.width - m.width) <= 2, atBottom: Math.abs(p.bottom - m.bottom) <= 2, below: t.bottom <= p.top + 2, label: byId("scratch-dock-mode").getAttribute("aria-label") }; })()`);
    assert.deepEqual(bottom, { mode: 'bottom', fullWidth: true, atBottom: true, below: true, label: '떠 있는 창으로' });
    // 위쪽 가장자리를 ↑로 키운다(20px).
    const h0 = await evaluate('Math.round(byId("floating-terminal").getBoundingClientRect().height)');
    await evaluate('document.querySelector(".scratch-resize").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); 0');
    await sleep(50);
    assert.equal(await evaluate('Math.round(byId("floating-terminal").getBoundingClientRect().height)'), h0 + 20);
    await shot('9l-scratch-bottom');

    // 다시 띄우고, 옮기고 크기를 바꾸면 기억한다.
    await evaluate('byId("scratch-dock-mode").click(); 0');
    await evaluate('Object.assign(byId("floating-terminal").style, { left: "120px", top: "90px", width: "640px", height: "380px", right: "auto", bottom: "auto" }); 0');
    await waitFor(async () => {
      const rect = await evaluate('JSON.parse(localStorage.getItem("hermit-scratch-window-v1")).rect');
      return rect && rect.left === 120 && rect.top === 90 && rect.width === 640 && rect.height === 380;
    }, 'floating rect remembered');
    // 저장한 값으로 다시 놓인다(다시 띄운 것처럼).
    await evaluate('byId("floating-terminal").removeAttribute("style"); window.hermitScratchWindow.apply(); 0');
    assert.deepEqual(await evaluate('(() => { const r = byId("floating-terminal").getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()'), [120, 90, 640, 380]);
    await shot('9l-scratch-float');

    // 다시 작업 영역으로(같은 PTY).
    await evaluate('byId("expand-terminal").click(); 0');
    await waitFor(() => evaluate('!!panes.get(window.__scratchPane).tab.workArea'), 'back to work area');
    assert.equal(await evaluate('window.__spawnCount'), 0);
    assert.equal(await evaluate('allWorkAreaTabs().length'), setup.tabs);
  } finally {
    await evaluate(`(() => { ${saved === null ? 'localStorage.removeItem("hermit-scratch-window-v1")' : 'localStorage.setItem("hermit-scratch-window-v1", ' + JSON.stringify(saved) + ')'};
      const pane = panes.get(window.__scratchPane); if (pane && !pane.tab.workArea) byId("expand-terminal").click();
      window.hermitScratchWindow.setMode(JSON.parse(localStorage.getItem("hermit-scratch-window-v1") ?? "{}").mode === "float" ? "float" : "bottom");
      byId("floating-terminal").removeAttribute("style"); localStorage.removeItem("hermit-scratch-window-v1"); ${saved === null ? '' : 'localStorage.setItem("hermit-scratch-window-v1", ' + JSON.stringify(saved) + ');'}
      window.hermitScratchWindow.apply(); setDrawer(false); return true; })()`).catch(() => {});
  }
};
