// 셸 시작 진단: 첫 프롬프트를 기다리는 동안 패인 안 배너가 뜨고, 기준 시간을 넘기면 '프로필 없이 새 셸 열기'를 보인다.
// 누르면 -NoProfile 셸이 새 탭으로 열린다. 프롬프트가 뜨면 배너는 사라진다. 실제 프로필을 멈추게 할 수는 없으므로 기준 시간을 줄여서 본다.
module.exports = async ({ evaluate, waitFor, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  const banner = 'window.__r3.slow.section.querySelector(".shell-start-banner")';
  const saved = await evaluate('({ ...hermitShellStart })');
  try {
    await evaluate('Object.assign(hermitShellStart, { showMs: 1, slowMs: 20, stuckMs: 40 }); 0');
    await evaluate(`newShellTab(${cwd}, workAreaFor()).then(p => { window.__r3 = { slow: p }; return true; })`);

    // 1) 프롬프트 전: 배너가 뜨고, 기준을 넘기면 버튼이 보인다.
    await waitFor(() => evaluate(`!!${banner} && !${banner}.querySelector(".shell-start-actions").hidden`), 'shell start banner with actions');
    const view = await evaluate(`(() => { const b = ${banner}; return { msg: b.querySelector(".shell-start-msg").textContent.startsWith("첫 프롬프트 대기"),
      buttons: [...b.querySelectorAll(".shell-start-btn")].map(x => x.textContent) }; })()`);
    assert.deepEqual(view, { msg: true, buttons: ['계속 기다리기', '프로필 없이 새 셸 열기'] });

    // 2) '프로필 없이 새 셸 열기' → -NoProfile 셸이 새 탭으로 열린다.
    const before = await evaluate('panes.size');
    await evaluate(`${banner}.querySelector(".shell-start-btn.primary").click(); 0`);
    await waitFor(() => evaluate(`panes.size > ${before}`), 'no-profile shell opened');
    await evaluate('window.__r3.noProfile = [...panes.values()].at(-1); 0');
    assert.deepEqual(await evaluate('({ noProfile: !!__r3.noProfile.tab.noProfile, launcher: __r3.noProfile.launcher, name: __r3.noProfile.tab.customName })'),
      { noProfile: true, launcher: 'shell', name: 'PowerShell (프로필 생략)' });

    // 3) 프롬프트가 뜨면 배너는 사라진다.
    await waitFor(() => evaluate('__r3.slow.atPrompt === true'), 'slow shell prompt');
    await waitFor(() => evaluate(`!${banner}`), 'banner removed after prompt');

    // 4) 실제로 -NoProfile로 떴는지 셸에게 묻는다(명령 줄 자체에도 글자가 있으므로 출력 줄만 본다).
    await waitFor(() => evaluate('__r3.noProfile.atPrompt === true'), 'no-profile shell prompt');
    await evaluate(`api.input(__r3.noProfile.id, "if ([Environment]::GetCommandLineArgs() -contains '-NoProfile') { 'hermit-r3-' + 'noprofile' }\\r"); 0`);
    await waitFor(() => evaluate(`(() => { const b = __r3.noProfile.terminal.buffer.active; for (let i = 0; i < b.length; i++) if (b.getLine(i)?.translateToString(true).trim() === 'hermit-r3-noprofile') return true; return false; })()`), 'shell started with -NoProfile');
  } finally {
    await evaluate(`(async () => { Object.assign(hermitShellStart, ${JSON.stringify(saved)}); for (const p of [window.__r3?.slow, window.__r3?.noProfile]) if (p && panes.has(p.id)) await closePane(p, { confirm: false }); delete window.__r3; return true; })()`).catch(() => {});
  }
};
