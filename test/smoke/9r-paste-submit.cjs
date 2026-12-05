// 붙여넣기 후 자동 제출(FN-01, F04): 고정 지연으로 Enter를 보내지 않고, 붙여 넣은 글이 터미널에 들어간 것(출력)을 확인한 뒤
// 보낸다. 한글 조합 중이거나 확인하지 못하면 보내지 않고 알리며, 닫힌 터미널에는 붙여 넣지 않는다.
module.exports = async ({ evaluate, waitFor, assert }) => {
  const shell = await evaluate(`(() => { const pane = [...panes.values()].find(p => p.tab.workArea && !p.tab.task && !isAgentLauncher(p.launcher) && !p.exited && p.running && p.prompt); return pane?.id ?? null; })()`);
  assert.ok(shell, '프롬프트가 뜬 셸이 있어야 한다');
  const pane = `panes.get(${JSON.stringify(shell)})`;
  const has = text => `(() => { const b = ${pane}.terminal.buffer.active; for (let i = b.length - 1; i >= 0 && i > b.length - 60; i--) if (b.getLine(i)?.translateToString(true).includes(${JSON.stringify(text)})) return true; return false; })()`;
  const deliver = (text, extra = '') => evaluate(`new Promise(resolve => {
    window.ptyBridge.pasteToActiveTerminal(${JSON.stringify(text)}, { pane: ${pane}, submit: true, focus: false, label: '스모크', onSubmit: resolve ${extra} })
      .then(pasted => { if (!pasted) resolve('not-pasted'); });
  })`);

  // 들어간 것을 확인하면 보낸다: 셸이 명령을 실행해 결과가 찍힌다.
  assert.equal(await deliver('Write-Output ("paste-" + "submit-ok")'), 'submit');
  await waitFor(() => evaluate(has('paste-submit-ok')), 'submitted command ran', 15000);

  // 한글 조합 중: 기다리다 확인 시간이 지나면 보내지 않는다(명령이 실행되지 않는다).
  await evaluate(`(() => { ${pane}.composing = true; return true; })()`);
  try {
    assert.equal(await deliver('Write-Output ("compose-" + "should-not-run")'), 'manual');
  } finally {
    await evaluate(`(() => { ${pane}.composing = false; return true; })()`);
  }
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await evaluate(has('compose-should-not-run')), false, '조합 중에는 Enter를 보내지 않는다');
  assert.ok(await evaluate('[...byId("toasts").querySelectorAll(".toast")].some(node => node.textContent.includes("확인하지 못해 보내지 않았습니다"))'));
  // 입력줄에 남은 글을 지운다(Esc는 PowerShell 입력줄을 비운다).
  await evaluate(`api.input(${JSON.stringify(shell)}, "\\u001b").then(() => true)`);

  // 닫힌 터미널(목록에 없는 객체): 붙여 넣지 않고 클립보드로 돌린다.
  const gone = await evaluate(`(async () => {
    const fake = { id: 'smoke-gone-pane', running: true, exited: false, tab: { name: '없음' }, terminal: { paste() { throw new Error('붙여 넣으면 안 된다'); }, focus() {} } };
    return window.ptyBridge.pasteToActiveTerminal('x', { pane: fake, submit: true, focus: false });
  })()`);
  assert.equal(gone, false);
};
