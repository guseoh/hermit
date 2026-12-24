// 꾸미기 분석 PR 2(강조색·색 세트·상태줄 스킨·꾸미기 화면)를 실제 창에서 확인한다.
//  - 기본 진주 세트: 포커스 패널 활성 탭 밑줄이 강조색, 작업 중 상태색은 파랑 그대로.
//  - 꾸미기 화면 색 세트 카드를 누르면 <html data-palette>와 강조색이 바로 바뀌고, 카드마다 자기 세트 색을 미리 보인다.
//  - '스킴 따르기'는 터미널 스킴에서 뽑은 색을 인라인으로 넣는다.
//  - 상태줄 스킨 powerline은 사용량 항목까지 칸 모양(clip-path)을 바꾼다.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, sleep }) => {
  const prop = name => evaluate(`getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(name)}).trim()`);
  const before = await evaluate('JSON.stringify(hermitRicing.get())');
  try {
    await evaluate('hermitRicing.update({ palette: "nacre", statusbarStyle: "pipe" }); true');
    assert.equal(await evaluate('document.documentElement.dataset.palette'), 'nacre');
    assert.equal(await prop('--accent-1'), '#b69cff');
    assert.equal(await prop('--state-working'), '#8cc6ff', '작업 중 파랑은 색 세트와 무관해야 한다(tokens.css 값)');
    if (ui.next) {
      // 새 화면은 탭에 강조색을 쓰지 않는다. 나뉜 화면에서 포커스 칸의 패널 머리 아래 선만 강조색이다.
      const line = await evaluate(`(() => { const probe = document.createElement('span'); probe.style.color = 'var(--accent-line)'; document.body.append(probe); const accent = getComputedStyle(probe).color; probe.remove();
        const heads = leaves().map(leaf => [leaf.dataset.focused === 'true', getComputedStyle(leaf.querySelector('.pane-head')).borderBottomColor]);
        return { accent, heads, split: Boolean(panelTree.querySelector('.workspace-split')), merged: leaves().map(leaf => leaf.dataset.top === 'false'), tab: getComputedStyle(document.querySelector('.workspace-panel[data-focused=true] .work-tab[data-active=true]')).boxShadow }; })()`);
      assert.equal(line.tab, 'none', JSON.stringify(line));
      line.heads.forEach(([focused, color], index) => { if (!line.merged[index]) assert.equal(color === line.accent, line.split && focused, JSON.stringify(line)); });
    } else {
    const tabShadow = await evaluate(`getComputedStyle(document.querySelector('.workspace-panel[data-focused=true] .work-tab[data-active=true]') ?? document.querySelector('.work-tab[data-active=true]')).boxShadow`);
    assert.match(tabShadow, /rgb\(182, 156, 255\)/, '활성 탭 밑줄이 진주 강조색이어야 한다: ' + tabShadow);
    }

    // 꾸미기 화면(외관 탭)의 색 세트 카드.
    await evaluate("openAppSettings(); 0");
    await waitFor(() => evaluate('byId("app-settings").open === true'), 'settings hub opened');
    await evaluate('hermitSettingsHub.selectTab("appearance"); 0');
    await waitFor(() => evaluate('document.querySelectorAll("#app-settings .ricing-palette-card").length === 7'), 'palette cards');
    const cards = await evaluate(`[...document.querySelectorAll('#app-settings .ricing-palette-card')].map(c => ({
      id: c.dataset.palette, checked: c.getAttribute('aria-checked'), accent: getComputedStyle(c).getPropertyValue('--accent-1').trim(),
      name: c.textContent }))`);
    assert.deepEqual(cards.map(c => c.id), ['nacre', 'graphite', 'ocean', 'forest', 'sunset', 'rose', 'scheme']);
    assert.equal(cards.find(c => c.id === 'nacre').checked, 'true');
    assert.equal(cards.find(c => c.id === 'ocean').accent, '#5ccfcf', '카드가 자기 세트 색을 받아야 한다');
    assert.equal(new Set(cards.map(c => c.accent)).size, 7, '카드 7장의 강조색이 서로 달라야 한다: ' + JSON.stringify(cards));
    await evaluate(`document.querySelector('#app-settings .ricing-palette-card').scrollIntoView({ block: 'center' }); true`);
    await sleep(200);
    await shot('zzz-ui-accent-palette-cards');

    await evaluate(`document.querySelector('#app-settings .ricing-palette-card[data-palette=ocean]').click(); true`);
    await waitFor(() => evaluate('document.documentElement.dataset.palette === "ocean"'), 'ocean palette applied');
    assert.equal(await prop('--accent-1'), '#5ccfcf');
    assert.equal(await prop('--pane-border-active'), '#5ccfcf');
    assert.equal(await evaluate(`document.querySelector('#app-settings .ricing-palette-card[data-palette=ocean]').getAttribute('aria-checked')`), 'true');

    // 스킴 따르기: 인라인 값이 들어가고, 다른 세트로 돌아가면 지워진다.
    await evaluate(`document.querySelector('#app-settings .ricing-palette-card[data-palette=scheme]').click(); true`);
    await waitFor(() => evaluate('document.documentElement.style.getPropertyValue("--accent-1") !== ""'), 'scheme accent inline');
    await evaluate(`document.querySelector('#app-settings .ricing-palette-card[data-palette=rose]').click(); true`);
    await waitFor(() => evaluate('document.documentElement.style.getPropertyValue("--accent-1") === ""'), 'scheme accent cleared');
    assert.equal(await prop('--accent-1'), '#f590b6');

    await evaluate('byId("app-settings").close(); true');

    // 상태줄 스킨 powerline: 사용량 항목까지 칸 모양이 바뀐다.
    await evaluate('hermitRicing.update({ statusbarStyle: "powerline" }); true');
    const seg = await evaluate(`(() => { const n = document.querySelector('#agent-usage .usage-agent, #agent-usage .system-segments > button'); return n ? getComputedStyle(n).clipPath : 'none-found'; })()`);
    assert.match(seg, /polygon/, 'powerline 칸 모양이 상태줄 항목에도 있어야 한다: ' + seg);
    await shot('zzz-ui-accent-statusbar-powerline');
    await evaluate('hermitRicing.update({ statusbarStyle: "capsule" }); true');
    const pill = await evaluate(`getComputedStyle(document.querySelector('#agent-usage .system-segments > button')).borderRadius`);
    assert.equal(pill, '999px');
  } finally {
    await evaluate(`hermitRicing.update(${before}); byId("app-settings").open && byId("app-settings").close(); true`);
  }
};
