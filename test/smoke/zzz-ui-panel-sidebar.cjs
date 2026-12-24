// 꾸미기 분석 PR 3(패널 머리·포커스 패널·사이드바·상태 움직임)을 실제 창에서 확인한다. 배치를 바꾸므로 맨 끝에 돈다.
module.exports = async ({ evaluate, waitFor, shot, assert, sleep }) => {
  const before = await evaluate('JSON.stringify(hermitRicing.get())');
  try {
    await evaluate('hermitRicing.update({ contextBar: "full", motion: "on" }); for (const leaf of leaves()) delete leaf.dataset.maximized; document.body.classList.remove("panel-maximized"); true');
    await sleep(200);

    // 경로 줄은 32px이다. (예전에는 왼쪽 검색 줄과 아래 선을 맞췄지만, 검색 아래에 보기 탭이 붙은 지금 사이드바에서는 맞추지 않는다.)
    const rows = await evaluate(`(() => {
      const ctx = [...document.querySelectorAll('.workspace-context')].find(r => !r.hidden && r.offsetParent);
      const search = document.querySelector('#workspaces-panel .project-search');
      const r = ctx.getBoundingClientRect(), s = search.getBoundingClientRect();
      const leaf = ctx.closest('.workspace-panel');
      const label = leaf.querySelector('.work-tab[data-active=true] .work-tab-label')?.textContent.trim().toLowerCase() ?? '';
      const folder = ctx.querySelector('.context-location span:last-child').textContent.trim().toLowerCase();
      return { h: r.height, ctxBottom: Math.round(r.bottom), searchBottom: Math.round(s.bottom),
        repeat: !!folder && label.includes(folder), locationHidden: ctx.querySelector('.context-location').hidden };
    })()`);
    assert.equal(rows.h, 32, JSON.stringify(rows));
    assert.equal(rows.locationHidden, rows.repeat, '탭 제목에 보이는 폴더 이름만 경로 줄에서 뺀다: ' + JSON.stringify(rows));

    // 경로 줄 접기: 줄은 숨고 도구는 탭 줄로 간다. 펼치면 되돌아온다.
    await evaluate('hermitRicing.update({ contextBar: "collapsed" }); true');
    await waitFor(() => evaluate(`leaves().every(l => !l.querySelector(':scope > .workspace-context') || l.querySelector(':scope > .workspace-context').hidden)`), 'context rows hidden');
    assert.ok(await evaluate(`leaves().some(l => l.querySelector(':scope > .pane-tabbar > .context-tools:not([hidden])'))`), '도구가 탭 줄에 있어야 한다');
    // 도구가 들어가도 활성 탭은 보여야 한다(좁은 패널에서 탭 줄이 0이 되던 것).
    const tabWidths = await evaluate(`leaves().map(l => Math.round(l.querySelector('.work-tab[data-active=true]')?.getBoundingClientRect().width ?? -1))`);
    for (const w of tabWidths) assert.ok(w === -1 || w >= 60, '접었을 때 활성 탭 폭: ' + JSON.stringify(tabWidths));
    await shot('zzz-ui-panel-collapsed');
    await evaluate('hermitRicing.update({ contextBar: "full" }); true');
    await waitFor(() => evaluate(`!document.querySelector('.pane-tabbar > .context-tools')`), 'tools back in context row');

    // 나뉜 화면: 포커스 패널만 위 2px 강조선.
    const count = await evaluate('leaves().length');
    if (count < 2) {
      await evaluate('splitArea(workAreaFor(leaves()[0]), "right"); true');
      await waitFor(() => evaluate('leaves().length >= 2'), 'split right');
      await sleep(300);
    }
    const edges = await evaluate(`leaves().map(l => { const b = getComputedStyle(l, '::before'); return { attention: l.dataset.attention ?? '', focused: l.dataset.focused === 'true', h: b.height, bg: b.backgroundColor, content: b.content }; })`);
    const accent = await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--accent-1').trim()`);
    const toRgb = hex => 'rgb(' + [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';
    const focused = edges.filter(e => e.focused);
    assert.equal(focused.length, 1, JSON.stringify(edges));
    assert.equal(focused[0].h, '2px', JSON.stringify(edges));
    assert.equal(focused[0].bg, toRgb(accent), JSON.stringify(edges));
    // 포커스가 없는 패널의 선은 승인 대기·실패일 때만 있다(STYLEGUIDE '패인 상태').
    for (const e of edges.filter(e => !e.focused)) assert.equal(e.content !== 'none', ['waiting', 'failed'].includes(e.attention), JSON.stringify(edges));
    await shot('zzz-ui-panel-focus-edge');

    // 사이드바 현재 줄 한 겹, 줄 글자 크기, Space 색 아이콘.
    const row = await evaluate(`(() => {
      const r = document.querySelector('#terminal-rows .terminal-row-2l[data-current=true]') ?? document.querySelector('#terminal-rows .terminal-row-2l');
      const cs = getComputedStyle(r);
      return { shadow: cs.boxShadow, name: getComputedStyle(r.querySelector('.terminal-agent')).fontSize, id: r.dataset.terminalRow };
    })()`);
    assert.equal(row.shadow, 'none', JSON.stringify(row));
    assert.equal(row.name, '12px'); // 컴팩트 재설계(2026-12-20) 뒤 줄 이름 글자 크기
    // 줄 단추 title의 둘째 줄이 그 줄의 폴더다(sidebar-row.mjs).
    const key = await evaluate(`(() => { const r = document.querySelector('#terminal-rows [data-terminal-row=' + JSON.stringify(${JSON.stringify(row.id)}) + '] .terminal-row-main'); const cwd = (r?.title ?? '').split('\\n')[1] ?? ''; return cwd.replace(/\\//g, '\\\\').replace(/\\\\+$/, '').toLowerCase(); })()`);
    assert.ok(key, '현재 줄의 폴더를 찾아야 한다');
    {
      const prior = await evaluate(`JSON.stringify(hermitSpaceMeta.get(${JSON.stringify(key)}))`);
      await evaluate(`hermitSpaceMeta.set(${JSON.stringify(key)}, { color: '#4ade80' }); tasksSidebar(); true`);
      await waitFor(() => evaluate(`!!document.querySelector('#terminal-rows .agent-tile[data-tinted=true]')`), 'tinted row icon');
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
