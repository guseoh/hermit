// 스크래치 메모(2026-12-20): 시작 창의 '스크래치 노트'와 서랍의 '새 메모' 모두 지금 작업 영역의 일반 탭으로 연다.
module.exports = async ({ ui, evaluate, assert, shot, waitFor }) => {
  const last = '[...noteTabs.values()].at(-1)';
  await evaluate("setDrawer(false); 0");
  await ui.start('tool:scratch-note', 'tab');
  await waitFor(() => evaluate(`!!${last}?.workArea && !!${last}.host.offsetHeight`), 'quick scratch note');
  assert.equal(await evaluate('byId("floating-terminal").hidden'), true, '아래 서랍을 열지 않는다');
  await shot('scratch-quick-note');
  await evaluate(`closeDocumentTab(${last}).then(() => true)`);
  const result = await evaluate(`(async () => {
    const count = panes.size, notes = noteTabs.size;
    openScratchChooser();
    byId('floating-new-note').click();
    await Promise.resolve();
    const tab = ${last};
    const result = [panes.size - count, noteTabs.size - notes, !!tab?.workArea, tab?.workArea?.current === tab, !!tab?.host.offsetHeight];
    if (tab) await closeDocumentTab(tab);
    setDrawer(false);
    return result;
  })()`);
  assert.deepEqual(result, [0, 1, true, true, true]);
};
