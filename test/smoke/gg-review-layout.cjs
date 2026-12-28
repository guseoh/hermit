// 승인 통신 없이 다섯 건을 건너뛰고 실제로 열려 있는 셸의 배치만 옮긴다.
module.exports = async ({ evaluate, assert, shot, waitFor }) => {
  const click = async act => {
    await evaluate('document.querySelector(".control-room [data-act=' + act + ']").click();0');
  };
  await evaluate(`(() => {
    const side = hermitSidePanel;
    window.__oldEntries = side.needEntries;
    side.needEntries = () => Array.from({length: 5}, (_, i) => ({
      kind: 'waiting', key: 'demo-' + i, title: '검토 ' + (i + 1), badge: '질문', summary: '대상 확인', at: 0
    }));
    hermitControl.open({view:'flow'});
    return true;
  })()`);
  try {
    await click('review-start');
    await click('review-show');
    await shot('gg-review');
    for (let i = 0; i < 5; i++) {
      assert.equal(await evaluate('document.querySelector("[data-act=review-skip]").dataset.request'), 'demo-' + i);
      await click('review-skip');
    }
    await evaluate('hermitControl.close();hermitControl.open({view:"flow"});0');
    assert.equal(await evaluate('document.querySelector("[data-act=review-held]")?.innerText'), '건너뛴 5건 다시 보기');
    await shot('gg-held-return');
    await click('review-held');
    assert.equal(await evaluate('document.querySelector("[data-act=review-skip]").dataset.request'), 'demo-0');
    await evaluate(`(() => {
      const list = hermitSidePanel.needEntries();
      list[0].at = Date.now();
      hermitSidePanel.needEntries = () => list;
      document.querySelector('[data-act=review-skip]').click();
      return true;
    })()`);
    assert.equal(await evaluate('document.querySelector("[data-act=review-skip]").dataset.request'), 'demo-1', '같은 칸의 새 질문은 이전 검토에 포함하지 않는다');
    await click('review-close');
    assert.ok(await evaluate('!!document.querySelector("[data-act=review-start]")'));
  } finally {
    await evaluate('hermitSidePanel.needEntries=window.__oldEntries;delete window.__oldEntries;hermitControl.close();0');
  }
  await evaluate(`hermitSessionPopover.open({anchor:document.querySelector('#side-next .sn-head-main'), display:'TUI', connection:'앱 대화 연결', steer:false});0`);
  assert.equal(await evaluate('hermitSessionPopover.el.querySelectorAll(".sp-capability").length'),3);
  assert.match(await evaluate('hermitSessionPopover.el.innerText'), /미지원.*다음 차례/);
  await shot('gg-capability');
  await evaluate('hermitSessionPopover.close();0');
  await evaluate(`hermitSessionPopover.open({anchor:document.querySelector('#side-next .sn-head-main'), display:'GUI', connection:'앱 대화 연결', steer:null});0`);
  assert.match(await evaluate('hermitSessionPopover.el.querySelector(".sp-capability:last-of-type")?.textContent ?? hermitSessionPopover.el.innerText'), /확인 전/);
  await evaluate('hermitSessionPopover.close();0');
  const before = await evaluate(`(() => {
    const active = allWorkAreaTabs().filter(tab => !tab.task && tab.activePane?.running && tab.activePane.launcher === 'shell');
    const saved = active.map(tab => terminalLeaf(tab, tab.activePane)).find(entry => entry && matchOpenLayout(entry).count === 1);
    if (!saved) return null;
    const tree = { axis:'horizontal', ratio:50, first:saved, last:{...saved, cwd:saved.cwd + '/missing', focused:false} };
    const entry = {tree, cwd:saved.cwd};
    const content = toolDialog('시험 배치');
    layoutPreview(entry, content);
    content.querySelector('details').open = true;
    return [[...panes.keys()].sort(), leaves().length, allWorkAreaTabs().length];
  })()`);
  assert.ok(before, '구분 가능한 열린 터미널');
  await shot('gg-layout');
  await evaluate('document.querySelector(".layout-preview button").click();0');
  await waitFor(() => evaluate('leaves().length===1 && window.canUndoLayout()'), '열린 탭만 복원');
  assert.deepEqual(await evaluate('[...panes.keys()].sort()'),before[0]);
  assert.equal(await evaluate('window.undoLayout()'), true);
  assert.deepEqual(await evaluate('[[...panes.keys()].sort(), leaves().length, allWorkAreaTabs().length]'),before);

  // 고정 대상의 ID는 저장 파일에 넣지 않는다. 이 창에서 같은 터미널이 살아 있을 때만 복원을 제안한다.
  const pin = await evaluate(`(async () => {
    const tab = allWorkAreaTabs().find(t => !t.task && t.activePane?.running && t.activePane.launcher === 'shell' && matchOpenLayout(terminalLeaf(t)).count === 1);
    activateWorkAreaTab(tab);
    hermitReviewPin.unpin(); hermitReviewPin.toggle(tab.activePane);
    await saveWorkspaceLayout();
    const saved = loadToolSettings(layoutKey)[localStorage.getItem(lastLayoutKey)];
    hermitReviewPin.unpin();
    layoutPreview(saved, toolDialog('저장 배치 검토'));
    toolsDialog.querySelector('.layout-preview').open = true;
    return [tab.activePane.id, JSON.stringify(saved).includes(tab.activePane.id)];
  })()`);
  assert.equal(pin[1], false);
  assert.ok(await evaluate("toolsDialog.querySelector('.layout-preview .layout-pin-hint')?.innerText.includes('검토 대상')"));
  const pinButton = `[...document.querySelectorAll('#toasts .toast-action-secondary')].find(b=>b.textContent==='검토 다시 고정')`;
  assert.equal(await evaluate("toolsDialog.querySelector('.layout-preview').textContent.includes('현재 배치 유지')"), true);
  await evaluate('toolsDialog.querySelector(".layout-preview button").click();0');
  await waitFor(() => evaluate(`Boolean(${pinButton})`), '고정 복원 제안');
  assert.equal(await evaluate('hermitReviewPin.pinnedId()'), null);
  await shot('gg-review-restore');
  await evaluate(`${pinButton}.click();0`);
  assert.equal(await evaluate('hermitReviewPin.pinnedId()'), pin[0]);
  await evaluate('hermitReviewPin.unpin();window.undoLayout()');
  assert.deepEqual(await evaluate('[...panes.keys()].sort()'), before[0]);
};
