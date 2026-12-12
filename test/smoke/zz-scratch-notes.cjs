module.exports = async ({ evaluate, assert }) => {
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
