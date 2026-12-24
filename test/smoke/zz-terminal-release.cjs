// panes에서 빠진 뒤에도 검토 패널 등이 닫힌 탭을 붙잡는지 확인한다.
module.exports = async ({ evaluate, command, waitFor, fixtures, assert }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  try {
    await evaluate(`newShellTab(${cwd}).then(p => {
      window.__closedRefs = [p, p.tab, p.terminal].map(value => new WeakRef(value));
      return true;
    })`);
    await waitFor(() => evaluate('window.__closedRefs[0].deref()?.atPrompt'), 'shell prompt before close');
    // 포커스를 받았던 터미널이어야 한다. '마지막 포커스'를 기억하는 화면이 닫은 터미널을 붙잡은 적이 있다(관제).
    assert.equal(await evaluate('(() => { const p = window.__closedRefs[0].deref(); p.terminal.focus(); return p.section.contains(document.activeElement); })()'), true);
    await evaluate('window.dispatchEvent(new Event("blur")); closePane(window.__closedRefs[0].deref(), { confirm: false }).then(() => true)');
    await waitFor(async () => {
      await command('HeapProfiler.collectGarbage');
      return evaluate('window.__closedRefs.every(ref => !ref.deref())');
    }, 'closed pane, tab and terminal released');
    assert.equal(await evaluate('window.__closedRefs.length'), 3);
  } finally {
    await evaluate('delete window.__closedRefs');
  }
};
