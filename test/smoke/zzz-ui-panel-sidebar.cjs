// 꾸미기 분석 PR 3(패널 머리·포커스 패널·사이드바·상태 움직임)을 실제 창에서 확인한다. 배치를 바꾸므로 맨 끝에 돈다.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, sleep }) => {
  const before = await evaluate('JSON.stringify(hermitRicing.get())');
  try {
    await evaluate('hermitRicing.update({ motion: "on" }); for (const leaf of leaves()) delete leaf.dataset.maximized; document.body.classList.remove("panel-maximized"); true');
    await sleep(200);

    // 패널 머리는 어느 칸이나 한 줄(--head-h)이다.
    const heads = () => evaluate(`({ want: Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--head-h'))),
      rows: leaves().filter(l => l.dataset.top !== 'false').map(l => Math.round(l.querySelector(':scope > .pane-head')?.getBoundingClientRect().height ?? 0)) })`);
    const full = await heads();
    assert.ok(full.rows.length && full.rows.every(height => height === full.want), JSON.stringify(full));

    // 나뉜 화면: 포커스 칸의 패널 머리 아래 선 하나만 강조색이다.
    const count = await evaluate('leaves().length');
    if (count < 2) {
      await evaluate('splitArea(workAreaFor(leaves()[0]), "right"); true');
      await waitFor(() => evaluate('leaves().length >= 2'), 'split right');
      await sleep(300);
    }
    {
      const heads = await evaluate(`(() => { const probe = document.createElement('span'); probe.style.color = 'var(--accent-line)'; document.body.append(probe); const accent = getComputedStyle(probe).color; probe.remove();
        return leaves().filter(l => l.dataset.top !== 'false').map(l => ({ focused: l.dataset.focused === 'true', accent: getComputedStyle(l.querySelector('.pane-head')).borderBottomColor === accent, edge: getComputedStyle(l, '::before').content })); })()`);
      assert.ok(heads.length, JSON.stringify(heads));
      for (const head of heads) assert.deepEqual([head.accent, head.edge], [head.focused, 'none'], JSON.stringify(heads));
    }
    await shot('zzz-ui-panel-focus-edge');

    // 사이드바 현재 줄 한 겹, 줄 글자 크기, Space 색 아이콘.
    await evaluate('(() => { const pane = [...panes.values()].find(p => p.running && p.tab.workArea); selectTab(pane.tab, true); return true; })()');
    await ui.showAll();
    const [rowSelector, nameSelector] = ['.sn-row[data-terminal-row]', '.sn-name'];
    const row = await evaluate(`(() => {
      const r = document.querySelector('${ui.list} ${rowSelector}[data-current=true]') ?? document.querySelector('${ui.list} ${rowSelector}');
      const cs = getComputedStyle(r);
      return { shadow: cs.boxShadow, name: getComputedStyle(r.querySelector('${nameSelector}')).fontSize, id: r.dataset.terminalRow };
    })()`);
    // 지금 줄은 왼쪽 2px 강조선 하나다(현재 위치).
    assert.match(row.shadow, /2px 0px 0px 0px inset$/, JSON.stringify(row));
    assert.equal(row.name, '12px'); // 컴팩트 재설계(2026-12-20) 뒤 줄 이름 글자 크기
    // 줄 단추 title의 둘째 줄이 그 줄의 폴더다.
    const key = await evaluate(`(() => { const r = ${ui.row(row.id)}?.querySelector('${ui.main}'); const cwd = (r?.title ?? '').split('\\n')[1] ?? ''; return cwd.replace(/\\//g, '\\\\').replace(/\\\\+$/, '').toLowerCase(); })()`);
    assert.ok(key, '현재 줄의 폴더를 찾아야 한다');
    {
      const prior = await evaluate(`JSON.stringify(hermitSpaceMeta.get(${JSON.stringify(key)}))`);
      await evaluate(`hermitSpaceMeta.set(${JSON.stringify(key)}, { color: '#4ade80' }); tasksSidebar(); true`);
      await waitFor(() => evaluate(`[...document.querySelectorAll('#side-next .sn-card .nx-tile')].some(tile => tile.style.getPropertyValue('--p').trim() === '#4ade80')`), 'tinted row icon');
      await shot('zzz-ui-sidebar-tint');
      await evaluate(`hermitSpaceMeta.set(${JSON.stringify(key)}, { color: ${prior === 'null' ? "''" : JSON.stringify(JSON.parse(prior).color ?? '')} }); tasksSidebar(); true`);
    }

    // 메뉴 열림 움직임: 켜면 hermit-pop-in, 끄면 없음. OS가 '애니메이션 효과 끄기'면 켜도 없어야 한다(이 PC가 그렇다).
    const reduce = await evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
    const pop = async () => evaluate(`(() => { showContextMenu([['확인', () => {}]], 200, 200, '움직임 확인'); const m = document.querySelector('.context-menu'); const n = getComputedStyle(m).animationName; m.hidePopover(); return n; })()`);
    assert.equal(await pop(), reduce ? 'none' : 'hermit-pop-in');
    await evaluate('hermitRicing.update({ motion: "off" }); true');
    assert.equal(await pop(), 'none');
  } finally {
    await evaluate(`hermitRicing.update(${before}); true`);
  }
};
