// 창이 가진 터미널: 프로그램이 상태 신호(OSC 7501)를 지원하는지 물으면 바로 답한다. PowerShell을 거친 실제 터미널로 본다.
module.exports = async ({ evaluate, waitFor, assert, fs, path, profile, fixtures }) => {
  const probe = require('../program-status-probe.cjs').write(fs, path, profile);
  await evaluate(`newShellTab(${JSON.stringify(fixtures[0].cwd)}, workAreaFor()).then(p => { window.__probe = p; return 0; })`);
  try {
    await waitFor(() => evaluate('__probe.running && __probe.atPrompt'), 'shell ready', 60000);
    await evaluate(`api.input(__probe.id, ${JSON.stringify(probe.command + '\r')}); 0`);
    await waitFor(() => probe.result(), 'probe finished', 20000);
    const result = probe.result();
    assert.equal(result.answered, true, JSON.stringify(result));
    console.log('  상태 신호의 답: ' + result.ms + 'ms');
    await waitFor(() => evaluate('__probe.atPrompt'), 'prompt again', 20000);
  } finally {
    await evaluate('closeTab(__probe.tab, { confirm: false }).then(() => { delete window.__probe; return 0; })').catch(() => {});
  }
};
