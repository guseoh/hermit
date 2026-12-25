// 꾸미기 분석 PR 1(결함과 토큰 한 벌)을 실제 창에서 확인한다. 배치를 바꾸므로 맨 끝에 돈다.
//  - 아래로 나눈 패널의 탭 줄은 창 끌기 영역이 아니고, 빈 곳 두 번 클릭이 패널 최대화로 간다.
//  - 활성 탭 밑줄 하나가 포커스를 말한다(포커스 패널은 강조선, 다른 패널은 흐린 선). 탭 줄 전체 밑줄은 없다.
//  - 기본(hermit-dark)에서는 동기화 표시가 붙지 않아 v4 토큰 그대로, 다른 스킴으로 동기화하면 본문 면과 크롬 면이 다르다.
//  - 터미널 불투명도는 바탕 알파(allowTransparency)로만, 상태줄 한글 라벨은 본문 글꼴.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, sleep }) => {
  await evaluate('for (const leaf of leaves()) delete leaf.dataset.maximized; document.body.classList.remove("panel-maximized"); true');
  const before = await evaluate('leaves().length');
  await evaluate('splitArea(workAreaFor(leaves()[0]), "down"); true');
  await waitFor(() => evaluate(`leaves().length === ${before + 1}`), 'split down');
  await sleep(300);

  const regions = await evaluate(`(() => {
    const region = el => getComputedStyle(el).getPropertyValue('-webkit-app-region').trim();
    return leaves().map(leaf => ({
      bottom: !!leaf.closest('.workspace-split[data-axis=vertical] > :last-child, .workspace-split[data-axis=vertical] > .workspace-panel:last-child'),
      region: region(leaf.querySelector(':scope > .pane-tabbar'))
    }));
  })()`);
  assert.ok(regions.some(r => r.bottom), JSON.stringify(regions));
  for (const r of regions) assert.equal(r.region, r.bottom ? 'no-drag' : 'drag', JSON.stringify(regions));

  // 아래쪽 패널 탭 줄 빈 곳 두 번 클릭 → 패널 최대화(끌기 영역이 아니므로 앱이 받는다).
  const maximized = await evaluate(`(() => {
    const leaf = leaves().find(l => l.closest('.workspace-split[data-axis=vertical] > :last-child'));
    leaf.querySelector(':scope > .pane-tabbar .pane-tabbar-spacer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const on = leaf.dataset.maximized === 'true';
    toggleMaximizedPanel(leaf);
    return on;
  })()`);
  assert.equal(maximized, true);

  // 밑줄: 포커스 패널의 활성 탭은 강조선(--pane-border-active), 다른 패널은 흐린 선. 탭 줄에는 밑줄이 없다.
  await evaluate('focusWorkspacePanel(leaves()[0]); true');
  await sleep(150);
  const lines = await evaluate(`(() => {
    const probe = document.createElement('span');
    document.body.append(probe);
    const resolve = name => { probe.style.color = 'var(' + name + ')'; return getComputedStyle(probe).color; };
    const out = {
      accent: resolve('--pane-border-active'),
      tabs: leaves().map(leaf => ({ focused: leaf.dataset.focused === 'true',
        shadow: getComputedStyle(leaf.querySelector('.work-tab[data-active=true]')).boxShadow,
        bar: getComputedStyle(leaf.querySelector(':scope > .pane-tabbar')).boxShadow }))
    };
    probe.remove();
    return out;
  })()`);
  // 활성 탭에 밑줄을 그리지 않는다(포커스는 패널 머리 아래 선이 말한다).
  for (const tab of lines.tabs) assert.deepEqual([tab.shadow, tab.bar.includes(lines.accent)], ['none', false], JSON.stringify(lines));
  await shot('zzz-ui-ricing-split');

  // 탭을 끌 때 놓을 자리 표시선은 고른 탭 옆에서도 보인다.
  const marks = await evaluate(`(() => { const tab = document.querySelector('.workspace-panel[data-focused=true] .work-tab[data-active=true]');
    const seen = [['before', '::before'], ['after', '::after']].map(([side, part]) => { tab.dataset.dropSide = side; const style = getComputedStyle(tab, part); return [style.display, style.width, style.content]; });
    delete tab.dataset.dropSide; return seen; })()`);
  assert.deepEqual(marks, [['block', '2px', '""'], ['block', '2px', '""']]);

  // 기본 스킴: 동기화 표시 없음, v4 --line-strong 그대로.
  const base = await evaluate(`(() => { const s = getComputedStyle(document.documentElement);
    return { scheme: hermitTerminalConfig.get().scheme, sync: document.documentElement.dataset.syncChrome, sync0: hermitRicing.get().surface === 'scheme',
      line: s.getPropertyValue('--line-strong').trim(), dark: document.documentElement.dataset.hermitDark }; })()`);
  if (base.dark === 'true' && base.sync0) {
    assert.equal(base.sync, 'false', JSON.stringify(base));
    assert.equal(base.line, '#334055', JSON.stringify(base)); // tokens.css(새 화면은 next-shell.css)의 다크 --line-strong
  }

  // 다른 스킴으로 동기화: 본문 면과 크롬 면이 달라야 한다.
  const scheme = await evaluate(`(() => {
    const prev = hermitTerminalConfig.get().scheme, prevSurface = hermitRicing.get().surface;
    hermitRicing.update({ surface: 'scheme' });
    hermitTerminalConfig.update({ scheme: 'tokyo-night' });
    const probe = document.createElement('span'); document.body.append(probe);
    const col = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim().toLowerCase();
    const out = { sync: document.documentElement.dataset.syncChrome, canvas: col('--surface-canvas'), shell: col('--surface-shell'), term: col('--terminal') };
    probe.remove();
    hermitTerminalConfig.update({ scheme: prev });
    hermitRicing.update({ surface: prevSurface });
    return out;
  })()`);
  assert.equal(scheme.sync, 'true', JSON.stringify(scheme));
  assert.notEqual(scheme.canvas, scheme.shell, JSON.stringify(scheme));

  // 터미널 불투명도: 바탕 알파만, 글자색은 그대로.
  const alpha = await evaluate(`(() => {
    const pane = [...panes.values()].find(p => p.tab.workArea && p.terminal);
    const prev = hermitRicing.get().terminalOpacity;
    hermitRicing.update({ terminalOpacity: 85 });
    const on = { allow: pane.terminal.options.allowTransparency, bg: pane.terminal.options.theme.background };
    hermitRicing.update({ terminalOpacity: prev });
    return { on, off: pane.terminal.options.allowTransparency };
  })()`);
  assert.equal(alpha.on.allow, true, JSON.stringify(alpha));
  assert.match(alpha.on.bg, /^rgba\(.*0\.85\)$/, JSON.stringify(alpha));
  assert.equal(alpha.off, false, JSON.stringify(alpha));

  // 상태줄의 한글 라벨은 본문 글꼴, 사이드바 검색 안내문은 잘리지 않는다.
  await ui.showLeft();
  const fonts = await evaluate(`(() => {
    const input = ${`document.querySelector('#side-next .sn-find input')`};
    const style = getComputedStyle(input);
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.font = style.fontSize + ' ' + style.fontFamily;
    const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return { sleep: getComputedStyle(byId('sleep-label')).fontFamily, need: canvas.measureText(input.placeholder).width, room };
  })()`);
  assert.doesNotMatch(fonts.sleep, /^'?Cascadia/, JSON.stringify(fonts));
  assert.ok(fonts.need <= fonts.room, JSON.stringify(fonts));
};
