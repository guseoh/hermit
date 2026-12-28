// 실제 홈 렌더러에 이름이 같은 네 기록을 보여 주고 접힌 도구와 입력 대상을 확인한다.
module.exports = async ({ evaluate, assert, fixtures, shot, waitFor }) => {
  const folder = JSON.stringify(fixtures[0].cwd);
  await evaluate(`(() => {
    const box = document.createElement('div');
    box.id = 'home-sample'; box.className = 'pane-empty';
    Object.assign(box.style, {position:'fixed',inset:'0',width:'100vw',height:'100vh',zIndex:160,background:'var(--surface-canvas)'});
    document.body.append(box);
    const sample = Array.from({length:4}, (_, i) => ({id:'recent-'+i,name:'오늘 작업',named:true,provider:'codex',cwd:${folder},activeAt: Date.now() + 1000 + i}));
    tasks.unshift(...sample);
    try { hermitWelcomeTui.render({ empty:box,tabs:new Set() }); }
    finally { tasks.splice(0, sample.length); }
    return true;
  })()`);
  await waitFor(() => evaluate('document.querySelectorAll("#home-sample .welcome-recent-card").length===4'), '최근 작업');
  assert.equal(await evaluate('new Set([...document.querySelectorAll("#home-sample .welcome-recent-card")].map(card => card.ariaLabel)).size'), 4);
  assert.equal(await evaluate('document.querySelector("#home-sample .welcome-environment").open'), false);
  assert.equal(await evaluate('document.querySelectorAll("#home-sample .welcome-key-btn .agent-tile").length'), 4);
  await shot('gh-home');
  await evaluate('document.querySelector("#home-sample .welcome-environment summary").click();0');
  await waitFor(() => evaluate('!!document.querySelector("#home-sample .welcome-cli-item")'), '펼친 환경');
  await shot('gh-environment');
  await evaluate('document.getElementById("home-sample").remove();0');
  await evaluate(`(() => {
    const pane = [...panes.values()].find(p => p.running && p.tab?.workArea && !p.exited);
    activateWorkAreaTab(pane.tab); selectPane(pane,true); hermitTerminalFeatures.openSearch(pane); return true;
  })()`);
  assert.ok(await evaluate('!!currentPane().searchBar.bar.getAttribute("aria-label")'));
  await evaluate('currentPane().searchBar.close(); hermitSnippets.open(); 0');
  assert.ok(await evaluate('document.querySelector(".snippet-palette-footer").textContent.includes("실행하지 않음")'));
  await evaluate('document.querySelector(".snippet-palette-footer").closest("[popover]").hidePopover(); openAppSettings();0');
  await waitFor(() => evaluate('byId("app-settings").open'), '설정 열기');
  await evaluate('hermitSettingsHub.selectPage("models");0');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".settings-model-provider")].map(n=>n.open)'),[true,false]);
  await evaluate('document.querySelectorAll(".settings-model-provider summary")[1].click();0');
  await shot('gh-providers');
  await evaluate('byId("app-settings").close();0');
};
