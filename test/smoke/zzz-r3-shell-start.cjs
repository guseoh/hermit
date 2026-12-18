// 3차 분석 B1: 셸 시작 진단. 프롬프트가 늦으면 한 번 이유를 알리고, 멈추면 '프로필 없이 다시 열기'로
// 같은 자리에 -NoProfile 셸을 다시 연다. 실제 프로필을 멈추게 할 수는 없으므로 기준 시간을 줄여서 본다.
module.exports = async ({ evaluate, waitFor, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  const toastWith = text => `[...document.querySelectorAll('#toasts .toast')].find(node => !node.dataset.leaving && node.querySelector('.toast-text')?.textContent.includes(${JSON.stringify(text)}))`;
  const saved = await evaluate('({ slowMs: hermitShellStart.slowMs, stuckMs: hermitShellStart.stuckMs })');
  try {
    // 1) 느린 시작: 프롬프트가 기준(여기서는 1ms)보다 늦으면 한 번만 알린다.
    await evaluate('Object.assign(hermitShellStart, { slowMs: 1, stuckMs: 60000, slowShown: false }); 0');
    await evaluate(`newShellTab(${cwd}, workAreaFor()).then(p => { window.__r3 = { slow: p }; return true; })`);
    await waitFor(() => evaluate('__r3.slow.running && __r3.slow.atPrompt === true'), 'slow shell prompt');
    await waitFor(() => evaluate(`!!${toastWith('프롬프트까지')}`), 'slow start notice');
    assert.equal(await evaluate(`${toastWith('프롬프트까지')}.querySelector('.toast-action').textContent`), '프로필 없이 새 터미널');
    assert.equal(await evaluate('hermitShellStart.slowShown'), true);

    // 2) 멈춘 시작: 기준 안에 프롬프트가 없으면 경고와 다시 열기 단추. 누르면 같은 자리에 -NoProfile 셸이 열리고 옛 탭은 닫힌다.
    await evaluate('Object.assign(hermitShellStart, { slowMs: 60000, stuckMs: 1 }); 0');
    await evaluate(`newShellTab(${cwd}, workAreaFor()).then(p => { __r3.stuck = p; return true; })`);
    await waitFor(() => evaluate(`!!${toastWith('프롬프트를 띄우지 못했습니다')}`), 'stuck start notice');
    const stuckId = await evaluate('__r3.stuck.id');
    // 프롬프트가 뒤늦게 뜨면 경고는 스스로 거둔다. 거두기 전에 단추를 눌러 다시 연다.
    await evaluate(`(() => { const node = ${toastWith('프롬프트를 띄우지 못했습니다')}; if (node) { node.querySelector('.toast-action').click(); return true; } return window.hermitReopenWithoutProfile(__r3.stuck).then(() => true); })()`);
    await waitFor(() => evaluate(`!panes.has(${JSON.stringify(stuckId)}) && [...panes.values()].some(p => p.tab?.noProfile && p.running && p.atPrompt === true)`), 'reopened without profile');
    const reopened = await evaluate(`(() => { const p = [...panes.values()].find(p => p.tab?.noProfile); __r3.reopened = p; return { badge: p.badge.textContent, launcher: p.launcher }; })()`);
    assert.deepEqual(reopened, { badge: '프로필 없이 열림', launcher: 'shell' });
    // 실제로 -NoProfile로 떴는지 셸에게 묻는다(명령 줄 자체에도 글자가 있으므로 출력 줄만 본다).
    await evaluate(`api.input(__r3.reopened.id, "if ([Environment]::GetCommandLineArgs() -contains '-NoProfile') { 'hermit-r3-' + 'noprofile' }\\r"); 0`);
    await waitFor(() => evaluate(`(() => { const b = __r3.reopened.terminal.buffer.active; for (let i = 0; i < b.length; i++) if (b.getLine(i)?.translateToString(true).trim() === 'hermit-r3-noprofile') return true; return false; })()`), 'shell started with -NoProfile');
  } finally {
    await evaluate(`(async () => { Object.assign(hermitShellStart, ${JSON.stringify(saved)}); for (const p of [__r3?.slow, __r3?.stuck, __r3?.reopened]) if (p && panes.has(p.id)) await closePane(p, { confirm: false }); delete window.__r3; return true; })()`).catch(() => {});
  }
};
