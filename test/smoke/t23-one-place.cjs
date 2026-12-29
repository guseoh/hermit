// 같은 실패는 한 자리에서만 설명하고, 가려지면 알림이 뜬다. 포커스는 한 색이다(7단계).
module.exports = async ({ evaluate, command, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, P = 'window.__t23';
  const shown = selector => `[...document.querySelectorAll(${q(selector)})].filter(node => node.checkVisibility({ opacityProperty: true }))`;
  // 이 실패 하나에 딸린 다시 시작 단추: 왼쪽(상자·줄)과 그 칸.
  const restarts = id => evaluate(`[...document.querySelectorAll('#side-next [data-key*="${id}"] button, .toast button'), ...${P}.tab.workArea.panel.querySelectorAll('button')].filter(b => b.checkVisibility({ opacityProperty: true }) && /다시 시작/.test(b.textContent)).map(b => b.textContent)`);
  // 다른 시험용 터미널의 실패는 언제든 올 수 있다. 그 상태는 건드리지 않고, 목록이 이 시험의 터미널만 보게 한다.
  const only = () => evaluate(`(() => { const all = window.__t23items = terminalItems; terminalItems = () => all().filter(item => item.id === ${P}?.id); tasksSidebar(); return 0; })()`);
  const toasts = () => evaluate(`[...document.querySelectorAll('.toast')].filter(n => !n.dataset.leaving).map(n => n.innerText)`);
  const clear = () => evaluate(`document.querySelectorAll('.toast').forEach(n => n.remove()); 0`);
  const left = await evaluate('document.body.dataset.left'), theme = await evaluate('document.documentElement.dataset.theme ?? ""');
  const fail = () => evaluate(`(async () => {
    const p = ${P} = await newShellTab(${q(fixtures[0].cwd)}, workAreaFor());
    while (!p.atPrompt) await new Promise(done => setTimeout(done, 100)); // 셸이 뜬 뒤에 상태를 바꿔야 덮이지 않는다
    Object.assign(p, { launcher: 'claude', agentName: 'claude', agentState: 'missing', hookState: 'failed', failure: { kind: 'launch', label: '시작 실패' } });
    await notifyTask({ name: 'T23 실패', paneId: p.id }, '시작 실패', 'CLI를 시작하지 못했습니다.', 't23:' + p.id, { failure: { kind: 'launch' }, pane: p });
    tasksSidebar();
    return p.id;
  })()`);
  // 알림 규칙은 창 포커스를 본다. 시험하는 동안 다른 창을 써도 '자리 비움'이 되지 않게 흉내 낸다.
  await command('Emulation.setFocusEmulationEnabled', { enabled: true });
  try {
    await waitFor(() => evaluate(`[...panes.values()].every(p => p.atPrompt || p.exited || !p.running)`), '다른 터미널이 뜸', 30000);
    await only();
    if (left === 'rail') { await evaluate(`window.openPanelOverlay('workspaces-panel'); 0`); await sleep(250); }
    await clear();
    const id = await fail();
    await sleep(300);
    const words = await evaluate(`({ box: ${shown('#side-next .sn-need-row')}.map(n => n.innerText), row: document.querySelector('#side-next [data-key="row:${id}"]')?.innerText ?? '' })`);
    assert.ok(words.box.some(text => /시작 실패/.test(text)), '상자가 까닭을 맡는다: ' + q(words));
    assert.doesNotMatch(words.row, /시작 실패|다시 시작/, '작업 줄은 아이콘과 이름만');
    assert.deepEqual((await toasts()).filter(text => /T23/.test(text)), [], '이미 보이는 실패는 알림을 또 띄우지 않는다');
    const again = await restarts(id);
    assert.ok(again.length >= 1 && again.length <= 2, q(again));
    await shot('t23-one-place');

    // 관제가 열리면 왼쪽은 한 줄.
    await evaluate('hermitControl.open(); 0');
    await waitFor(() => evaluate(`document.querySelector('#side-next .sn-need-row') === null`), '한 줄로');
    assert.match(await evaluate(`document.querySelector('#side-next .sn-need').textContent.trim()`), /^기다리는 일 \d+$/);
    await evaluate('hermitControl.close(); 0');
    await evaluate(`window.openPanelOverlay?.('workspaces-panel'); 0`);
    await waitFor(() => evaluate(`document.querySelector('#side-next .sn-need-row') !== null`), '되돌아옴');

    // 답하면 접히며 사라지고, 움직이는 것이 남지 않는다.
    await evaluate(`Object.assign(${P}, { hookState: null, agentState: 'returned', failure: null }); tasksSidebar(); 0`);
    await waitFor(() => evaluate(`document.querySelector('#side-next .sn-need').hidden && !document.querySelector('.sn-need-ghost')`), '사라짐', 2000);
    await evaluate(`closeTab(${P}.tab, { confirm: false })`);

    // 목록도 칸도 가려지면 알림이 반드시 뜬다.
    await evaluate(`window.closePanelOverlay?.(); 0`);
    await evaluate(`document.body.dataset.left = 'rail'; 0`);
    await sleep(200);
    await clear();
    await evaluate(`(async () => {
      const p = ${P} = await openProfileTerminal(${q(fixtures[0].cwd)}, undefined, workAreaFor());
      while (!p.atPrompt) await new Promise(done => setTimeout(done, 100));
      await newShellTab(${q(fixtures[0].cwd)}, p.tab.workArea).then(cover => { window.__t23cover = cover; });
      Object.assign(p, { launcher: 'claude', agentName: 'claude', agentState: 'missing', hookState: 'failed', failure: { kind: 'launch', label: '시작 실패' } });
      await notifyTask({ name: 'T23 가려짐', paneId: p.id }, '시작 실패', 'CLI를 시작하지 못했습니다.', 't23b:' + p.id, { failure: { kind: 'launch' }, pane: p });
      return 0;
    })()`);
    assert.equal(await evaluate(`hermitSidePanel.showsNeed(${P}.id)`), false, '접힌 레일의 숫자는 보인 것이 아니다');
    await waitFor(async () => (await toasts()).some(text => /T23 가려짐/.test(text)), '알림');

    // 포커스와 대기색: 어두운·밝은 테마 모두 한 색.
    for (const name of ['dark', 'light']) {
      const colors = await evaluate(`(() => {
        document.documentElement.dataset.theme = ${q(name)};
        const root = getComputedStyle(document.documentElement), probe = document.createElement('i');
        document.body.append(probe);
        const read = value => { probe.style.color = ''; probe.style.color = value; return getComputedStyle(probe).color; };
        const out = { accent: read('var(--accent-line)'), ring: read('var(--ring)'), focus: read(root.getPropertyValue('--focus-ring').replace(/^2px solid /, '')), wait: read('var(--state-waiting)'), ask: read('var(--agent-question)'), askText: read('var(--agent-question-text)'), notice: read('var(--notice-surface)'), float: read('var(--surface-float)') };
        probe.remove();
        return out;
      })()`);
      assert.equal(colors.ring, colors.accent, name + q(colors));
      assert.equal(colors.focus, colors.accent, name + q(colors));
      assert.deepEqual([colors.ask, colors.askText], [colors.wait, colors.wait], name + q(colors));
      assert.equal(colors.notice, colors.float, name + q(colors));
      // 토큰만이 아니라 실제로 포커스한 모양을 본다. 보이는 단추와 입력칸을 하나씩 짚는다(사용량 바와 터미널 입력은 뺀다).
      const odd = await evaluate(`(() => {
        const back = document.activeElement, bad = {}, ruler = document.createElement('i'); let seen = 0;
        // 화면 배율에 따라 2px이 1.6px 등으로 계산되므로 같은 화면에서 잰 2px과 견준다.
        ruler.style.outline = 'var(--focus-ring)'; document.body.append(ruler);
        const wide = getComputedStyle(ruler).outlineWidth; ruler.remove();
        const all = [...document.querySelectorAll('button, input:not([type=hidden]), select, textarea, [tabindex="0"]')]
          .filter(n => !n.disabled && n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !n.closest('#agent-usage, .xterm, [inert]'));
        for (const n of all) {
          n.style.transition = 'none';
          n.focus({ focusVisible: true, preventScroll: true });
          if (document.activeElement === n) {
            seen++;
            const c = getComputedStyle(n), accent = ${q(colors.accent)};
            const line = c.outlineStyle !== 'none' && c.outlineWidth === wide && c.outlineColor === accent;
            const box = c.outlineStyle === 'none' && c.boxShadow.includes(accent);
            const bar = n.getAttribute('role') === 'separator' && c.backgroundColor === accent; // 손잡이는 막대 자체를 칠한다
            if (!line && !box && !bar) bad[(n.id ? '#' + n.id : n.tagName.toLowerCase() + '.' + [...n.classList].join('.'))] = [c.outlineStyle, c.outlineWidth, c.outlineColor, c.boxShadow].join(' ');
          }
          n.style.transition = '';
        }
        back?.focus?.({ preventScroll: true });
        return { seen, bad };
      })()`);
      assert.ok(odd.seen > 15, name + ' ' + odd.seen);
      assert.deepEqual(odd.bad, {}, name);
    }

    // 강조색 세트를 무엇으로 바꾸어도 포커스 선이 바탕에서 보인다(3:1).
    const faint = await evaluate(`(() => {
      const root = document.documentElement, before = root.dataset.palette, probe = document.createElement('i'), pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      document.body.append(probe);
      const light = value => { probe.style.color = ''; probe.style.color = value; pen.clearRect(0, 0, 1, 1); pen.fillStyle = getComputedStyle(probe).color; pen.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const low = [];
      for (const theme of ['dark', 'light']) for (const palette of ['nacre', 'graphite', 'ocean', 'forest', 'sunset', 'rose']) {
        root.dataset.theme = theme; root.dataset.palette = palette;
        for (const face of ['--background', '--sidebar', '--surface-float']) {
          const [a, b] = [light('var(--ring)'), light('var(' + face + ')')].sort((x, y) => y - x), ratio = (a + 0.05) / (b + 0.05);
          if (!(ratio >= 3)) low.push([theme, palette, face, ratio.toFixed(2)].join(' '));
        }
      }
      if (before) root.dataset.palette = before; else delete root.dataset.palette;
      probe.remove();
      return low;
    })()`);
    assert.deepEqual(faint, []);
  } finally {
    await command('Emulation.setFocusEmulationEnabled', { enabled: false });
    await evaluate(`(async () => {
      document.documentElement.dataset.theme = ${q(theme)} || 'dark'; document.body.dataset.left = ${q(left)};
      hermitControl.close(); window.closePanelOverlay?.();
      if (window.__t23items) terminalItems = window.__t23items;
      for (const p of [${P}, window.__t23cover]) if (p && panes.has(p.id)) await closeTab(p.tab, { confirm: false });
      delete ${P}; delete window.__t23cover; delete window.__t23items; tasksSidebar();
      return 0;
    })()`).catch(() => {});
  }
};
