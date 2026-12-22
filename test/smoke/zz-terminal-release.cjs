// panes에서 빠진 뒤에도 검토 패널 등이 닫힌 탭을 붙잡는지 확인한다.
module.exports = async ({ evaluate, command, waitFor, fixtures, assert }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  try {
    await evaluate(`newShellTab(${cwd}).then(p => {
      window.__closedRefs = [p, p.tab, p.terminal].map(value => new WeakRef(value));
      return true;
    })`);
    await waitFor(() => evaluate('window.__closedRefs[0].deref()?.atPrompt'), 'shell prompt before close');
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
