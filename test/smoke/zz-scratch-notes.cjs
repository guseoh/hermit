module.exports = async ({ evaluate, assert, shot, waitFor }) => {
  await evaluate("setDrawer(false); byId('quick-scratch-note').click(); true");
  await waitFor(() => evaluate('!!window.scratchNotes.current?.host.offsetHeight'), 'quick scratch note');
  await shot('scratch-quick-note');
  await evaluate('scratchNotes.close(scratchNotes.current)');
  const result = await evaluate(`(async () => {
    const count = panes.size;
    openScratchChooser();
    byId('floating-new-note').click();
    await Promise.resolve();
    const tab = window.scratchNotes.current;
    const result = [panes.size - count, !!tab, byId('terminals').contains(tab?.host),
      !!byId('scratch-tabs').querySelector('[aria-selected=true]'), !!tab?.host.offsetHeight];
    if (tab) await scratchNotes.close(tab);
    setDrawer(false);
    return result;
  })()`);
  assert.deepEqual(result, [0,true,true,true,true]);
};
