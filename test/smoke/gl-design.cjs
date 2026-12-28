// 표시 중인 컴포넌트의 실제 크기와 이름을 확인한다.
module.exports = async ({ command, evaluate, fixtures, waitFor, sleep, shot, assert }) => {
  const size = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const inspect = async (name, selector) => {
    await sleep(180);
    const result = await evaluate(`(() => {
      const root = document.querySelector(${JSON.stringify(selector)});
      const rows = {};
      for (const b of root.querySelectorAll('button')) {
        const r = b.getBoundingClientRect();
        if (!r.width || !r.height || r.left >= innerWidth || r.right <= 0 || r.y > innerHeight || r.bottom < 0 || !b.checkVisibility({opacityProperty:true, visibilityProperty:true})) continue;
        const c = getComputedStyle(b);
        const id = b.id || b.className || b.parentElement.className;
        const icon = !b.innerText.trim();
        const key = id + ':' + Math.round(r.width) + 'x' + Math.round(r.height) + '/' + c.borderRadius;
        const issue = icon && (!b.title || !b.ariaLabel) ? 'name' : Math.min(r.width,r.height)<24 ? 'size' : '';
        if (!rows[key]) rows[key] = issue;
      }
      return rows;
    })()`);
    if (process.env.HERMIT_SMOKE_SHOTS) console.log('DESIGN', name, JSON.stringify(result));
    assert.ok(Object.keys(result).length, name + ' 화면에 버튼이 보인다');
    for (const [key, issue] of Object.entries(result)) {
      if (issue) small.push([name, key, issue]);
    }
    await shot('gl-' + name);
    return result;
  };
  const small = [];
  let chat;
  try {
    await size(1580, 920);
    await evaluate("toggleSidebar('workspaces-panel', false);toggleSidebar('results-panel', false);0");
    const tabs = await evaluate('[...document.querySelectorAll(".review-tab-btn")].map(b=>b.dataset.dockTab)');
    assert.ok(tabs.length >= 6);
    for (const tab of tabs) {
      await evaluate('openReview(' + JSON.stringify(tab) + ');0');
      await inspect('dock-' + tab, '#results-panel');
      if (tab === 'changes') assert.equal(await evaluate('[...document.querySelectorAll(\'#changes-view[data-empty="not-repo"] :is(#review-pending-only,#git-stash-push)\')].some(b => b.offsetHeight)'), false);
      if (tab === 'execution') assert.equal(await evaluate('[...document.querySelectorAll("#progress-view .rp-line")].some(r=>r.innerText.includes("리뷰 · 미확인")) && !!document.querySelector("#progress-view .rp-empty") && !!document.querySelector("#progress-view .rp-line [data-act=pr-check]")'), false);
    }
    await inspect('tabs', '.workspace-panel');
    await evaluate("toggleSidebar('results-panel',true);toggleSidebar('workspaces-panel',false);0");
    // 직전 화면이 문서 탭이면 현재 셸이 없으므로 실행 칩 전용 셸을 연다.
    const profilePane = JSON.stringify(await evaluate(`newShellTab(${JSON.stringify(fixtures[0].cwd)}, workAreaFor()).then(p => p.id)`));
    const savedProfiles = await evaluate('localStorage.getItem(runProfilesKey)');
    try {
      await waitFor(() => evaluate(`currentPane()?.id === ${profilePane} && currentPane().atPrompt`), '실행 칩 셸 준비', 30000);
      await evaluate(`(() => {
        const p = currentPane(), key = terminalFolderKey(p.promptDirectory || p.cwd);
        localStorage.setItem(runProfilesKey, JSON.stringify({[key]: [{name: '테스트', command: 'echo test'}]}));
        renderSpaceRunBar();
        return true;
      })()`);
      await inspect('side', '#side-next');
      assert.ok(await evaluate("document.querySelector('.space-run-chip svg')?.parentElement.offsetHeight >= 24"));
    } finally {
      await evaluate(`(() => {
        const saved = ${JSON.stringify(savedProfiles)};
        if (saved === null) localStorage.removeItem(runProfilesKey);
        else localStorage.setItem(runProfilesKey, saved);
        renderSpaceRunBar();
        return closeTab(panes.get(${profilePane}).tab, {confirm:false}).then(() => 0);
      })()`);
    }
    const id = await evaluate('openAgentChatTab({provider:"codex",cwd:' + JSON.stringify(fixtures[0].cwd) + '}).chatId');
    chat = 'hermitAgentChat.activeChats.get(' + JSON.stringify(id) + ')';
    for (const mode of ['gui','tui']) {
      await evaluate(chat + '.tab.setTui(' + (mode === 'tui') + ');0');
      await evaluate(chat + '.tab.host.dataset.designProbe="yes";0');
      await inspect(mode, '[data-design-probe=yes]');
      const host = chat + '.tab.host';
      if (mode === 'gui') {
        assert.equal(await evaluate(host + '.querySelector(".chat-starter-card:last-child .tool-glyph")?.dataset.toolIcon'), 'workflow');
        assert.ok(await evaluate(`(() => {const rows = [...${host}.querySelectorAll('.chat-recent-row')];return new Set(rows.map(r => r.ariaLabel)).size === rows.length;})()`));
      } else {
        assert.equal(await evaluate(host + '.querySelector(".tui-toolbar").offsetHeight'), 0, '첫 화면에서 공급자 중복 없음');
      }
    }
    await evaluate('openAppSettings();0');
    for (const page of await evaluate('hermitSettingsHub.pages')) {
      await evaluate('hermitSettingsHub.selectPage(' + JSON.stringify(page) + ',true);0');
      await inspect('settings-' + page, '#app-settings');
      if (page === 'tools') {
        const state = await evaluate(`(() => {
          const detail = document.querySelector('.settings-hub-mcp-detail');
          if (!detail) return null;
          const initial = detail.open;
          detail.querySelector('summary').click();
          return [initial, detail.open, Boolean(detail.querySelector('.settings-hub-mono')?.textContent)];
        })()`);
        if (state) assert.deepEqual(state, [false, true, true]);
      }
    }
    assert.deepEqual(small, [], '클릭 영역과 아이콘 이름');
  } finally {
    await evaluate('byId("app-settings").close();toggleSidebar("results-panel",false);0');
    if (chat) await evaluate('closeTab(' + chat + '.tab,{confirm:false}).then(()=>0)');
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
