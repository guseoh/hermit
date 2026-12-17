// 꾸미기 분석 C7(테마 공유·외부 스킴 가져오기)을 실제 창에서 확인한다.
//  - 색상표 카드의 '스킴 가져오기…'에 Windows Terminal 스킴을 붙여 넣으면 사용자 스킴이 더해지고 골라지며, 터미널 바탕이 그 색이 된다.
//  - '복사'는 지금 테마 묶음을 클립보드에 넣는다. '붙여넣기…'로 다른 묶음을 적용하면 바로 바뀌고, 알림의 '되돌리기'로 돌아간다.
//  - '이 사용자 스킴 지우기'는 스킴을 앱 테마 따르기로 돌린다.
module.exports = async ({ evaluate, waitFor, shot, assert, sleep }) => {
  const before = await evaluate('JSON.stringify({ ricing: hermitRicing.get(), terminal: hermitTerminalConfig.get() })');
  const dracula = {
    name: 'Dracula', background: '#282A36', foreground: '#F8F8F2', cursorColor: '#F8F8F2', selectionBackground: '#44475A',
    black: '#21222C', red: '#FF5555', green: '#50FA7B', yellow: '#F1FA8C', blue: '#BD93F9', purple: '#FF79C6', cyan: '#8BE9FD', white: '#F8F8F2',
    brightBlack: '#6272A4', brightRed: '#FF6E6E', brightGreen: '#69FF94', brightYellow: '#FFFFA5', brightBlue: '#D6ACFF', brightPurple: '#FF92DF',
    brightCyan: '#A4FFFF', brightWhite: '#FFFFFF'
  };
  // 도구 대화상자의 textarea에 값을 넣고 기본 단추를 누른다.
  const submitTool = text => evaluate(`(() => { const box = byId('workbench-tools-dialog'); const area = box.querySelector('textarea');
    area.value = ${JSON.stringify(text)}; box.querySelector('button.primary').click(); return true; })()`);
  try {
    await evaluate('hermitRicing.update({ palette: "nacre" }); hermitTerminalConfig.replace({ ...hermitTerminalConfig.get(), scheme: "auto", overrides: {} }); true');
    const id = await evaluate('newShellTab().then(p => p.id)');
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.running === true`), 'shell for theme check');

    await evaluate('openAppSettings(); 0');
    await waitFor(() => evaluate('byId("app-settings").open === true'), 'settings hub opened');
    await evaluate('hermitSettingsHub.selectTab("appearance"); document.querySelector("#app-settings .scheme-picker").open = true; 0');
    await waitFor(() => evaluate('!!document.querySelector("#app-settings .scheme-import-btn") && !!document.querySelector("#app-settings .theme-share-card")'), 'theme share controls');
    assert.equal(await evaluate('document.querySelector("#app-settings .scheme-remove-btn").hidden'), true, '내장 스킴이면 지우기 단추를 숨긴다');

    // 외부 스킴 가져오기.
    await evaluate('document.querySelector("#app-settings .scheme-import-btn").click(); true');
    await waitFor(() => evaluate('byId("workbench-tools-dialog").open && !!byId("workbench-tools-dialog").querySelector(".scheme-import-text")'), 'scheme import dialog');
    await submitTool(JSON.stringify(dracula));
    await waitFor(() => evaluate('hermitTerminalConfig.get().scheme === "custom-dracula"'), 'custom scheme selected');
    assert.equal(await evaluate(`panes.get(${JSON.stringify(id)}).terminal.options.theme.background`), '#282a36');
    assert.equal(await evaluate('document.querySelector("#app-settings .scheme-card[data-custom=true][aria-checked=true]")?.textContent.includes("Dracula")'), true);
    assert.equal(await evaluate('document.querySelector("#app-settings .scheme-remove-btn").hidden'), false);

    // 복사 → 클립보드의 묶음.
    await evaluate('document.querySelector("#app-settings .theme-copy-btn").click(); true');
    await waitFor(() => evaluate('api.readClipboard().then(t => /"format": "hermit-theme"/.test(String(t)))'), 'theme copied');

    // 다른 묶음(로즈·powerline 상태줄·글자 16px, Dracula 정의 포함)을 붙여 넣어 적용한다.
    const other = { format: 'hermit-theme', version: 1, name: '시험 테마', ricing: { palette: 'rose', statusbarStyle: 'powerline' },
      terminal: { scheme: 'custom-dracula', fontSize: 16, overrides: {} },
      schemes: { 'custom-dracula': await evaluate('hermitTerminalConfig.get().customSchemes["custom-dracula"]') } };
    await evaluate('document.querySelector("#app-settings .theme-paste-btn").click(); true');
    await waitFor(() => evaluate('byId("workbench-tools-dialog").open && !!byId("workbench-tools-dialog").querySelector(".theme-paste-text")'), 'theme paste dialog');
    await submitTool(JSON.stringify(other));
    await waitFor(() => evaluate('document.documentElement.dataset.palette === "rose"'), 'pasted theme applied');
    assert.equal(await evaluate('hermitTerminalConfig.get().fontSize'), 16);
    assert.equal(await evaluate('hermitRicing.get().statusbarStyle'), 'powerline');
    assert.equal(await evaluate('document.querySelector("#app-settings .ricing-palette-card[data-palette=rose]").getAttribute("aria-checked")'), 'true', '꾸미기 화면도 새 값으로');
    await evaluate(`document.querySelector('#app-settings .theme-share-card').scrollIntoView({ block: 'center' }); true`);
    await sleep(200);
    await shot('zzz-ui-theme-share');

    // 되돌리기.
    const undo = await evaluate(`(() => { const t = [...document.querySelectorAll('.toast')].find(n => n.textContent.includes('시험 테마')); const b = t && [...t.querySelectorAll('.toast-action')].find(x => x.textContent === '되돌리기'); b?.click(); return !!b; })()`);
    assert.equal(undo, true, '적용 알림에 되돌리기 단추가 있어야 한다');
    await waitFor(() => evaluate('document.documentElement.dataset.palette === "nacre"'), 'theme undone');
    assert.notEqual(await evaluate('hermitTerminalConfig.get().fontSize'), 16);

    // 사용자 스킴 지우기.
    await evaluate('document.querySelector("#app-settings .scheme-remove-btn").click(); true');
    await waitFor(() => evaluate('hermitTerminalConfig.get().scheme === "auto" && !hermitTerminalConfig.get().customSchemes["custom-dracula"]'), 'custom scheme removed');
    await evaluate(`closeTab(panes.get(${JSON.stringify(id)}).tab, { confirm: false }); true`);
  } finally {
    await evaluate(`(() => { const b = ${before}; hermitRicing.update(b.ricing); hermitTerminalConfig.replace(b.terminal);
      byId('workbench-tools-dialog').open && byId('workbench-tools-dialog').close(); byId('app-settings').open && byId('app-settings').close(); return true; })()`);
  }
};
