// 실행 중인 시험용 셸 세 개만 선택한다. 대상이 사라지거나 바뀌면 동시 입력을 해제한다.
module.exports = async ({ evaluate, waitFor, assert, shot }) => {
  const ids = await evaluate(`(async () => {
    const a = await newShellTab(tasks[0].cwd);
    const b = await newSplitTerminal(a.tab.workArea.panel, 'right', a.cwd, 'shell');
    const c = await newSplitTerminal(b.tab.workArea.panel, 'down', a.cwd, 'shell');
    return [a.id, b.id, c.id];
  })()`);
  const active = () => evaluate('hermitBroadcast.isActive()');
  try {
    await waitFor(() => evaluate(`${JSON.stringify(ids)}.every(id => panes.get(id)?.atPrompt)`), '동시 입력 셸', 30000);
    await evaluate('hermitBroadcast.set(true)');
    assert.ok(await active());
    assert.equal(await evaluate('document.body.dataset.overlay ?? null'), null, '입력할 칸이 패널 뒤에 가려지지 않는다');
    assert.ok(await evaluate(`${JSON.stringify(ids)}.every(id => panes.get(id).tab.workArea.panel.hasAttribute('data-broadcast'))`));
    await shot('broadcast-on');
    await evaluate(`closePane(panes.get(${JSON.stringify(ids[2])}), {confirm:false}); 0`);
    await waitFor(() => evaluate(`!panes.has(${JSON.stringify(ids[2])})`), '세 번째 셸 종료');
    assert.equal(await active(), false, '대상 종료 후 자동 해제');
    assert.equal(await evaluate('document.querySelectorAll(".workspace-panel[data-broadcast]").length'), 0);
    await evaluate('hermitBroadcast.set(true)');
    assert.ok(await active());
    const next = await evaluate(`newShellTab(tasks[0].cwd, panes.get(${JSON.stringify(ids[0])}).tab.workArea).then(p => p.id)`);
    ids.push(next);
    await waitFor(async () => !await active(), '탭 교체 후 자동 해제');
    assert.ok(await evaluate('byId("status-broadcast-badge").hidden'));
    await shot('broadcast-off');
    const kept = await evaluate(`(async () => {
      const side = hermitSidePanel.broadcast;
      side.toggle(${JSON.stringify(next)});
      try {
        const field = side.box.querySelector('textarea');
        field.value = '전송할 수 없는 셸';
        field.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', cancelable:true }));
        await new Promise(resolve => setTimeout(resolve, 50));
        return [side.box.hidden, field.value, side.box.querySelector('.sb-foot button').disabled];
      } finally { side.clear(); }
    })()`);
    assert.deepEqual(kept, [false, '전송할 수 없는 셸', true], '보낼 곳이 없으면 Enter로 초안이 지워지지 않는다');
  } finally {
    await evaluate(`(async () => {
      if (hermitBroadcast.isActive()) hermitBroadcast.set(false);
      for (const id of ${JSON.stringify(ids.reverse())}) if (panes.has(id)) await closePane(panes.get(id), { confirm:false });
      return true;
    })()`);
  }
};
