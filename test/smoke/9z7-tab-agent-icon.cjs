// A6: 셸 탭에서 claude·codex·agy를 직접 실행하면 OSC 777을 받아 탭 아이콘이 해당 에이전트 마크로 바뀌고,
// 끝나면 셸(>_ ) 아이콘으로 돌아온다. 채팅 탭과는 말풍선 배지(.agent-tile-chat) 유무로 구분된다.
module.exports = async ({ evaluate, waitFor, shot, assert, fixtures }) => {
  const cwd = fixtures[0].cwd;
  const paneId = await evaluate(`newShellTab(${JSON.stringify(cwd)}).then(() => workAreaFor().current.activePane.id)`);
  try {
    await waitFor(() => evaluate(`Boolean(panes.get(${JSON.stringify(paneId)})?.running && panes.get(${JSON.stringify(paneId)})?.atPrompt)`), 'shell prompt ready for A6');

    const tabInfo = () => evaluate(`(() => {
      const p = panes.get(${JSON.stringify(paneId)});
      const row = [...document.querySelectorAll('.work-tab')].find(el => el.workspaceTab === p?.tab);
      const tile = row?.querySelector('.agent-tile');
      return {
        agent: tile?.dataset?.agent ?? null,
        hasChatBadge: Boolean(tile?.querySelector('.agent-tile-chat')),
        title: row?.querySelector('.work-tab-select')?.title ?? ''
      };
    })()`);

    const initial = await tabInfo();
    assert.equal(initial.agent, 'shell', '초기 셸 탭 아이콘은 shell');
    assert.equal(initial.hasChatBadge, false);

    // 채팅 탭을 나란히 열어 시각적 구분(말풍선 배지)을 함께 확인한다.
    await evaluate(`(() => { window.__a6Chat = openAgentChatTab({ provider: 'claude', cwd: ${JSON.stringify(cwd)} }); return true; })()`);
    const chatInfo = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.work-tab')].find(el => el.workspaceTab === window.__a6Chat?.tab);
      const tile = row?.querySelector('.agent-tile');
      return { agent: tile?.dataset?.agent ?? null, hasChatBadge: Boolean(tile?.querySelector('.agent-tile-chat')) };
    })()`);
    // Phase 7부터 탭 아이콘은 에이전트 마크만 쓴다(말풍선 배지는 채팅 화면 안에만).
    assert.deepEqual(chatInfo, { agent: 'claude', hasChatBadge: false }, '채팅 탭은 에이전트 마크');

    // 원래 셸 탭을 활성화해 에이전트 3종(claude, codex, agy)의 시작·종료 OSC 777을 검증한다.
    await evaluate(`(() => { const p = panes.get(${JSON.stringify(paneId)}); activateWorkAreaTab(p.tab); selectPane(p, true); return true; })()`);

    const cases = [
      { agent: 'claude', model: 'claude-opus-5-5', expectTip: 'Claude Code · Opus 5.5 · 터미널' },
      { agent: 'codex', model: 'gpt-5.4', expectTip: 'Codex · GPT-5.4 · 터미널' },
      { agent: 'agy', model: 'Gemini 4 Neon (High)', expectTip: 'Antigravity · Gemini 4 Neon · 터미널' }
    ];

    for (const c of cases) {
      const startCmd = `[Console]::Write("$([char]27)]777;workbench-agent;started;${c.agent}$([char]7)")\r`;
      await evaluate(`api.input(${JSON.stringify(paneId)}, ${JSON.stringify(startCmd)}).then(() => true)`);
      await waitFor(async () => (await tabInfo()).agent === c.agent, `tab icon switched to ${c.agent}`, 10000);
      await evaluate(`(() => {
        window.hermitSessions?.setForTest?.(${JSON.stringify(paneId)}, { provider: ${JSON.stringify(c.agent)}, model: ${JSON.stringify(c.model)}, updatedAt: Date.now() });
        refreshTabGlyphs();
        return true;
      })()`);
      const active = await tabInfo();
      assert.equal(active.agent, c.agent, `${c.agent} 실행 중 탭 아이콘`);
      assert.equal(active.hasChatBadge, false, `${c.agent} 터미널 탭에는 채팅 배지 없음`);
      assert.ok(active.title.includes(c.expectTip), `탭 툴팁에 모델 버전 포함(${c.expectTip}): ${active.title}`);
      if (c.agent === 'claude') await shot('9z7-tab-agent-claude');

      const endCmd = `[Console]::Write("$([char]27)]777;workbench-agent;returned;${c.agent}$([char]7)")\r`;
      await evaluate(`api.input(${JSON.stringify(paneId)}, ${JSON.stringify(endCmd)}).then(() => true)`);
      await waitFor(async () => (await tabInfo()).agent === 'shell', `tab icon reverted to shell after ${c.agent}`, 10000);
    }

    // 직접 붙인 이름은 탭 메뉴의 '자동 제목 복원'으로 되돌린다(예전에는 없는 함수를 불러 이름이 그대로 남았다).
    const label = () => evaluate(`[...document.querySelectorAll('.work-tab')].find(el => el.workspaceTab === panes.get(${JSON.stringify(paneId)}).tab)?.querySelector('.work-tab-label')?.textContent`);
    await evaluate(`(() => { const p = panes.get(${JSON.stringify(paneId)}); p.tab.customName = '직접 붙인 이름'; renderWorkArea(p.tab.workArea); return true; })()`);
    assert.equal(await label(), '직접 붙인 이름');
    await evaluate(`(() => { const row = [...document.querySelectorAll('.work-tab')].find(el => el.workspaceTab === panes.get(${JSON.stringify(paneId)}).tab).querySelector('.work-tab-select'); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 60 })); return true; })()`);
    await waitFor(() => evaluate(`(() => { const item = [...document.querySelectorAll('[role=menuitem], .context-menu button')].find(el => el.textContent.trim() === '자동 제목 복원'); item?.click(); return !!item; })()`), 'restore title menu item', 5000);
    await waitFor(async () => (await label()) !== '직접 붙인 이름', 'tab title restored', 5000);
  } finally {
    await evaluate(`(async () => {
      window.hermitSessions?.setForTest?.(${JSON.stringify(paneId)}, null);
      if (window.__a6Chat?.tab) removeWorkAreaTab(window.__a6Chat.tab);
      delete window.__a6Chat;
      const p = panes.get(${JSON.stringify(paneId)});
      if (p) await closePane(p, { confirm: false }).catch(() => {});
      return true;
    })()`).catch(() => {});
  }
};
