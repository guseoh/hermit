// 설정 허브(renderer/views/settings-hub.mjs) 스모크 시나리오.
module.exports = async ({ evaluate, waitFor, assert, shot }) => {
  assert.equal(await evaluate('typeof window.hermitSettingsHub?.selectTab'), 'function');
  assert.equal(await evaluate('typeof workbench.agentHubInstructions'), 'function');
  assert.equal(await evaluate('typeof workbench.agentHubMcp'), 'function');

  // Ctrl+,로 설정을 연다.
  await evaluate('document.activeElement?.blur(); window.dispatchEvent(new KeyboardEvent("keydown", { code: "Comma", ctrlKey: true })); 0');
  await waitFor(() => evaluate('byId("app-settings").open === true'), 'settings hub opened');
  assert.equal(await evaluate('byId("app-settings").classList.contains("settings-hub")'), true);
  assert.equal(await evaluate('hermitSettingsHub.tabs.includes("instructions") && hermitSettingsHub.tabs.includes("shortcuts")'), true);

  // 테마 버튼은 눌린 상태를 표시하고, 누르면 바로 바뀐다.
  await evaluate('hermitSettingsHub.selectTab(hermitSettingsHub.tabs[0]); document.querySelector("[data-theme-choice=light]").click(); 0');
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "light"'), 'light theme from settings');
  assert.equal(await evaluate('document.querySelector("[data-theme-choice=light]").getAttribute("aria-pressed")'), 'true');
  await evaluate('document.querySelector("[data-theme-choice=dark]").click(); 0');
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "dark"'), 'dark theme again');

  // 지침·규칙 탭과 MCP 탭 전환 확인
  await evaluate('hermitSettingsHub.selectTab("instructions"); 0');
  await waitFor(() => evaluate('document.querySelectorAll("#app-settings .settings-hub-file-item").length >= 3'), 'instruction files loaded');
  await shot('30-settings-hub-instructions');

  await evaluate('hermitSettingsHub.selectTab("mcp"); 0');
  await waitFor(() => evaluate('document.querySelectorAll("#app-settings .settings-hub-sources .settings-hub-row").length >= 3'), 'mcp sources loaded');

  await evaluate('hermitSettingsHub.selectTab("shortcuts"); 0');
  assert.ok(await evaluate('document.querySelectorAll("#app-settings [data-settings-pane=shortcuts] .settings-hub-row").length >= 10'));

  // 묶음은 모두 어느 탭 안에 있다(배치를 빠뜨리면 창 맨 위에 늘 떠 있게 된다).
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#app-settings fieldset")].filter(f => !f.closest("[data-settings-pane]") && f.getClientRects().length).map(f => f.querySelector("legend")?.textContent)'), []);
  assert.equal(await evaluate('appSettingsForm.elements["keep-requests"].closest("[data-settings-pane]").dataset.settingsPane'), 'workspace');

  // 7개 탭과 세로 탭 목록의 방향키 이동.
  assert.deepEqual(await evaluate('hermitSettingsHub.tabs'), ['appearance', 'terminal', 'profiles', 'workspace', 'instructions', 'notifications', 'shortcuts']);
  await evaluate('hermitSettingsHub.selectTab("appearance", true); document.querySelector(".settings-hub-nav").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); 0');
  // 한 묶음 안에 쪽이 여럿이라 화살표가 쪽 단위로 움직인다. 누른 뒤에는 목록의 두 번째가 골라져 있어야 한다.
  assert.equal(await evaluate(`(()=>{const list=[...document.querySelectorAll('.settings-hub-nav [role=tab]')].filter(b=>b.getClientRects().length);return list.findIndex(b=>b.getAttribute('aria-selected')==='true');})()`), 1);
  await evaluate('hermitSettingsHub.selectTab("terminal"); 0');
  assert.equal(await evaluate('hermitSettingsHub.currentTab()'), 'terminal');
  await shot('v3-terminal-settings');
  await evaluate("document.querySelector('.terminal-font-sample').scrollIntoView({block:'center'});true");
  const sampleRows = () => evaluate('[...document.querySelectorAll(".terminal-font-sample .xterm-rows > div")].map(row => row.textContent.trim())');
  await waitFor(async () => (await sampleRows()).some(line => line.includes('한글')), 'font preview rendered');
  const lines = await sampleRows();
  assert.match(lines[0], /^영문/);
  assert.deepEqual(lines.slice(2,5).map(line => line.slice(line.indexOf('|'))),
    ['|1234567890|','|가나다라마|','|AB한글1234|']);
  assert.match(lines[9], /^└.*┘$/);
  assert.match(lines[10], /^조합/);
  await shot('v3-font-sample');

  const combos = await evaluate(`(() => {
    const input = document.querySelector('[aria-label="글꼴 조합"]');
    const saved = hermitTerminalConfig.get();
    try {
      return [...input.options].slice(1).map(option => {
        input.value = option.value;
        input.dispatchEvent(new Event('change'));
        const cfg = hermitTerminalConfig.get();
        return [cfg.fontFamily,cfg.fallbackFamily,cfg.fontSize,cfg.lineHeight,cfg.letterSpacing === saved.letterSpacing];
      });
    } finally { hermitTerminalConfig.update(saved); }
  })()`);
  assert.deepEqual(combos, [
    ['JetBrains Mono','D2Coding',14,1.2,true], ['Cascadia Mono','D2Coding',14,1.18,true],
    ['Consolas','D2Coding',13,1.12,true], ['JetBrains Mono','D2Coding',15,1.3,true], ['D2Coding','D2Coding',14,1.2,true]
  ]);
  // S7 D02: 미설치 글꼴 + Custom 재개 시 덮어쓰지 않고 Custom 판정 유지
  const customReopen = await evaluate(`(() => {
    const saved = hermitTerminalConfig.get();
    try {
      hermitTerminalConfig.update({ fontFamily: 'UninstalledFontXYZ', fontSize: 16, lineHeight: 1.25 });
      byId('app-settings').close();
      openAppSettings();
      hermitSettingsHub.selectTab('terminal');
      const combo = document.querySelector('[aria-label="글꼴 조합"]').value;
      const cfg = hermitTerminalConfig.get();
      return { combo, fontFamily: cfg.fontFamily, fontSize: cfg.fontSize, lineHeight: cfg.lineHeight };
    } finally { hermitTerminalConfig.update(saved); }
  })()`);
  assert.deepEqual(customReopen, { combo: '', fontFamily: 'UninstalledFontXYZ', fontSize: 16, lineHeight: 1.25 });

  // S7 D06: ASCII Welcome 셀 경계(63/64, 99/100열·15/16, 23/24행), 사용자 배너 원문 보존, 사용자 단축키 반영
  const welcomeCheck = await evaluate(`(async () => {
    const prevRicing = hermitRicing.get();
    const prevKey = hermitKeybindings.keysFor('tab.newTerminal');
    const box = document.createElement('div');
    box.className = 'pane-empty';
    Object.assign(box.style, { position: 'fixed', left: '20px', top: '40px', width: '960px', height: '640px', overflow: 'hidden', zIndex: 120, background: 'var(--terminal)' });
    document.body.append(box);
    try {
      hermitKeybindings.set('tab.newTerminal', 'Ctrl+Alt+T');
      hermitRicing.update({ bannerPreset: 'crab', customBanner: '' });
      renderWelcome({ empty: box, tabs: new Set() });
      const keyHint = box.querySelector('.welcome-key-btn[data-welcome-key="s"] .welcome-key-hint')?.textContent;
      const pre = box.querySelector('.welcome-ascii');
      const style = getComputedStyle(pre);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = style.font;
      const cw = ctx.measureText('M').width || 8;
      const lh = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.2) || 16;
      const cs = getComputedStyle(box);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const measureAt = async (cols, rows) => {
        box.style.width = Math.ceil(cols * cw + padX + 1) + 'px';
        box.style.height = Math.ceil(rows * lh + padY + 1) + 'px';
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return pre.textContent.split('\\n').length;
      };
      const closed100x24 = await measureAt(100, 24);
      box.querySelector('.welcome-environment').open = true;
      const opened100x24 = await measureAt(100, 24);
      const lines120x24 = await measureAt(120, 24);
      const lines120x23 = await measureAt(120, 23);
      const lines100x24 = await measureAt(100, 24);
      const lines64x16 = await measureAt(64, 16);
      const lines63x16 = await measureAt(63, 16);
      const lines64x15 = await measureAt(64, 15);
      hermitRicing.update({ bannerPreset: 'custom', customBanner: 'HERMIT 사용자 배너\\n둘째 줄' });
      renderWelcome({ empty: box, tabs: new Set() });
      box.style.width = '300px';
      box.style.height = '180px';
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const customText = box.querySelector('.welcome-ascii')?.textContent;
      return { keyHint, closed100x24, opened100x24, lines120x24, lines120x23, lines100x24, lines64x16, lines63x16, lines64x15, customText };
    } finally {
      box.remove();
      hermitRicing.update(prevRicing);
      if (prevKey) hermitKeybindings.set('tab.newTerminal', prevKey);
      else hermitKeybindings.reset('tab.newTerminal');
    }
  })()`);
  assert.equal(welcomeCheck.keyHint, 'Ctrl+Alt+T', 'S7 D06: 사용자 지정 단축키 우선 표시');
  assert.equal(welcomeCheck.closed100x24, 5, '한 열이면 넓은 그림 유지');
  assert.equal(welcomeCheck.opened100x24, 1, '크기를 바꾸지 않고 시스템 요약을 열면 그림 폭 재계산');
  // 두 열(92칸 이상)에서는 그림 자리가 왼쪽 열뿐이라, 창이 넓어도 그 열에 안 들어가면 작은 그림을 쓴다.
  assert.equal(welcomeCheck.lines120x24, 5, '120x24 -> crab(5줄)');
  assert.equal(welcomeCheck.lines120x23, 2, '120x23 -> hermit-block(2줄)');
  assert.equal(welcomeCheck.lines100x24, 1, '100x24 -> 왼쪽 열에 들어가는 한 줄');
  assert.equal(welcomeCheck.lines64x16, 2, '64x16 -> hermit-block(2줄)');
  assert.equal(welcomeCheck.lines63x16, 1, '63x16 -> minimal(1줄)');
  assert.equal(welcomeCheck.lines64x15, 1, '64x15 -> minimal(1줄)');
  assert.equal(welcomeCheck.customText, 'HERMIT 사용자 배너\n둘째 줄', 'S7 D06: 좁은 폭에서도 사용자 배너 원문 유지');
  // 터미널 탭에서 바꾼 값은 열린 터미널에 바로 반영되고 저장된다.
  await evaluate('(() => { const input = document.querySelector("#app-settings [data-settings-pane=terminal] input[aria-label=\'글자 크기\']"); input.value = 17; input.dispatchEvent(new Event("change")); return true; })()');
  assert.equal(await evaluate('[...panes.values()].every(pane => pane.terminal.options.fontSize === 17)'), true);
  assert.equal(JSON.parse(await evaluate('localStorage.getItem("hermit-terminal-config-v1")')).fontSize, 17);
  await evaluate('hermitTerminalConfig.update({ fontSize: 14 }); 0');

  // 단축키 재지정: 칸을 누르고 키를 누르면 바뀌고, 기본값으로 되돌린다.
  await evaluate('hermitSettingsHub.selectTab("shortcuts"); document.querySelector("[data-keymap-id=\'panel.splitRight\'] .keymap-key").click(); 0');
  await evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyR", key: "R", ctrlKey: true, altKey: true, bubbles: true })); 0');
  assert.equal(await evaluate('hermitKeybindings.keysFor("panel.splitRight")'), 'Ctrl+Alt+R');
  assert.equal(await evaluate('JSON.parse(localStorage.getItem("hermit-keybindings-v1"))["panel.splitRight"]'), 'Ctrl+Alt+R');
  await evaluate('hermitKeybindings.reset("panel.splitRight"); 0');
  assert.equal(await evaluate('hermitKeybindings.keysFor("panel.splitRight")'), 'Ctrl+Shift+D');

  // '완료'는 다른 탭에 있는 칸의 값과 상관없이 닫는다. 예전에는 비활성 패인 흐리기 기본값 8이 5단위에 맞지 않아,
  // 다른 탭에서 '완료'를 누르면 경고 말풍선도 없이 닫히지 않았다(설정에서 업데이트 확인 뒤 '멈춤'으로 보고됨).
  await evaluate('hermitSettingsHub.selectTab("notifications"); 0');
  assert.equal(await evaluate('[...byId("app-settings").querySelectorAll("input")].filter(input => !input.checkValidity()).map(input => input.getAttribute("aria-label") || input.name || input.id).join(",")'), '');
  await evaluate('byId("app-settings").querySelector("form > .actions button[type=submit]").click(); 0');
  await waitFor(() => evaluate('byId("app-settings").open === false'), 'settings closed by 완료');
};
