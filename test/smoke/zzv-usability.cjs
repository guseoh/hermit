// 8단계 사용성: 같은 이름 탭 구별, 현황판의 프로젝트 요약과 거르기, 새 세션 메뉴의 남은 한도·추천, 설정의 '고급' 묶음과 검색.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, fs, path }) => {
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-same-'));
  const folders = ['shop', 'blog'].map(name => path.join(root, name, 'api'));
  for (const folder of folders) fs.mkdirSync(folder, { recursive: true });
  try {
    await evaluate(`(async () => { window.__same = []; for (const cwd of ${JSON.stringify(folders)}) __same.push(await newShellTab(cwd)); return true; })()`);
    await waitFor(() => evaluate('__same.every(p => p.running && p.atPrompt)'), 'two shells', 40000);

    // 이름이 달라지면(둘째 탭은 'api 2') 구별 말이 없고, 같으면 상위 폴더로 구별한다.
    const hints = await evaluate(`(() => {
      for (const p of __same) p.tab.customName = 'api';
      renderWorkArea(__same[0].tab.workArea);
      const read = () => __same.map(p => [...document.querySelectorAll('.work-tab')].find(row => row.workspaceTab === p.tab).querySelector('.work-tab-hint')?.textContent ?? '');
      const same = read();
      __same[1].tab.customName = 'web'; renderWorkArea(__same[1].tab.workArea);
      const different = read();
      __same[1].tab.customName = 'api'; renderWorkArea(__same[1].tab.workArea);
      return { same, different };
    })()`);
    assert.deepEqual(hints, { same: ['shop', 'blog'], different: ['', ''] });
    await shot('zzv-tab-hints');

    // 현황판: 프로젝트가 둘 이상이면 요약이 나오고, 누르면 그 프로젝트의 카드만 남는다.
    await evaluate('openAgentsBoard(workAreaFor()); renderAgentsBoard(); 0');
    await waitFor(() => evaluate('document.querySelectorAll(".agent-board-project").length >= 2'), 'project strip');
    await shot('zzv-board-projects');
    const board = await evaluate(`(async () => {
      const cards = () => [...document.querySelectorAll('.agent-board-card')].map(c => c.dataset.agentCard);
      const all = cards(), key = projectKey(terminalItems().find(i => i.pane === __same[0]).projectFolder);
      const press = () => [...document.querySelectorAll('.agent-board-project')].find(row => row.dataset.boardProject === key).click();
      const settle = () => new Promise(done => setTimeout(done, 50));   // button()은 동작을 다음 차례에 실행한다
      press(); await settle(); const one = cards(), pressed = document.querySelectorAll('.agent-board-project[aria-pressed=true]').length;
      press(); await settle(); return { all: all.length, one, pressed, back: cards().length, id: __same[0].id };
    })()`);
    assert.deepEqual(board.one, [board.id]);
    assert.equal(board.pressed, 1);
    assert.ok(board.all > 1);
    assert.equal(board.back, board.all);

    if (ui.next) {
      // 새 화면의 '새 탭' 창: 에이전트 줄마다 남은 한도, 빠듯하면 색. 설치하지 않은 것은 비워 둔다.
      const quota = await evaluate(`(() => {
        const usage = used => ({ installed: true, status: 'ok', updatedAt: Date.now(), session: { usedPercent: used }, weekly: { usedPercent: 0 } });
        hermitControl.close();
        hermitAgentUsage.setDataForTest({ claude: usage(80), codex: usage(30), agy: { installed: false } });
        openNewTabMenu(document.querySelector('.pane-add-more'));
        const read = id => { const node = document.querySelector('#start-dialog [data-id="agent:' + id + '"] .sd-quota'); return node ? [node.textContent.match(/\\d+%/)?.[0] ?? '', node.dataset.tone ?? ''] : null; };
        const out = { claude: read('claude'), codex: read('codex'), agy: read('agy') };
        document.getElementById('start-dialog').close();
        return out;
      })()`);
      assert.deepEqual([quota.claude, quota.codex], [['20%', 'waiting'], ['70%', '']], JSON.stringify(quota));
      assert.ok(!quota.agy?.[0], JSON.stringify(quota));
    } else {
    // 새 세션 메뉴: 남은 한도와 추천. 검색으로도 찾는다.
    const quota = await evaluate(`(() => {
      const usage = (used, at = Date.now()) => ({ installed: true, status: 'ok', updatedAt: at, session: { usedPercent: used }, weekly: { usedPercent: 0 } });
      hermitAgentUsage.setDataForTest({ claude: usage(80), codex: usage(30), agy: { installed: false } });
      openNewTabMenu(document.querySelector('.pane-add-more'));
      const text = id => byId(id).querySelector('.tab-menu-quota')?.textContent ?? '';
      return { claude: text('menu-claude'), codex: text('menu-codex'), agy: text('menu-agy') };
    })()`);
    assert.deepEqual(quota, { claude: '남음 20%', codex: '추천 · 남음 70%', agy: '' });
    await shot('zzv-menu-quota');
    await evaluate('byId("new-tab-menu").hidePopover(); 0');
    }

    // 설정: 가끔 바꾸는 항목은 접혀 있고, 검색하면 펼쳐 보이고, 검색을 지우면 다시 접힌다.
    await evaluate('openAppSettings(); hermitSettingsHub.selectTab("terminal", true); 0');
    const fold = () => evaluate(`(() => { const box = document.querySelector('[data-settings-pane=terminal] .settings-hub-advanced'); const row = [...box.querySelectorAll('.settings-hub-row')].find(r => r.textContent.includes('GPU')); return { open: box.open, shown: row.checkVisibility() }; })()`);
    const search = text => evaluate(`(() => { const input = document.querySelector('.settings-hub-nav input[type=search], .settings-hub-search input, #settings-hub-search, #app-settings input[type=search]'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    assert.deepEqual(await fold(), { open: false, shown: false });
    await evaluate('document.querySelector("[data-settings-pane=terminal] .settings-hub-advanced").scrollIntoView({ block: "center" }); 0');
    await shot('zzv-settings');
    await search('GPU');
    assert.deepEqual(await fold(), { open: true, shown: true });
    await shot('zzv-settings-search');
    await search('');
    assert.deepEqual(await fold(), { open: false, shown: false });
  } finally {
    await evaluate(`(async () => {
      if (byId('app-settings').open) byId('app-settings').close();
      hermitControl.close(); document.getElementById('start-dialog')?.close();
      if (byId('new-tab-menu').matches(':popover-open')) byId('new-tab-menu').hidePopover();
      const board = leaves().flatMap(l => [...l.workArea.tabs]).find(t => t.agentsBoard); if (board) removeWorkAreaTab(board);
      for (const p of window.__same ?? []) await closePane(p, { confirm: false }).catch(() => {});
      delete window.__same; return true;
    })()`).catch(() => {});
    // 막 닫은 셸이 폴더를 잠시 잡고 있을 수 있다. 시험의 임시 폴더 안이라 남아도 함께 지워진다.
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
};
