// 기본 크기에서 깨지지 않기(9단계 가운데 3): 1320·1600px 창, 나란한 두 칸, UI 밀도 셋에서 글자와 단추가 자기 영역을 넘지 않는다.
// 단추 크기만 재면 '설정'처럼 글자가 밖으로 나온 것을 놓친다. 글자 폭도 잰다.
module.exports = async ({ command, evaluate, waitFor, sleep, shot, assert, fs, path, profile }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 't18-repo'), q = JSON.stringify;
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { stdio: 'pipe' });
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  const file = 'renderer-workspace-session-items.js', lines = Array.from({ length: 60 }, (_, i) => 'line ' + i);
  fs.writeFileSync(path.join(repo, file), lines.join('\n') + '\n');
  git('add', '.'); git('commit', '-q', '-m', 'init');
  for (const i of [2, 30, 55]) lines[i] += ' changed';
  fs.writeFileSync(path.join(repo, file), lines.join('\n') + '\n');
  const before = await evaluate(`({ ricing: hermitRicing.get(), ids: [...tabs.keys()], caption: document.documentElement.style.getPropertyValue('--caption-w') })`);
  await evaluate("document.documentElement.style.setProperty('--caption-w', '138px'); 0");
  await command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  const problems = [];
  try {
    const id = await evaluate(`openWorkspace(${q(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
    const pane = `panes.get(${q(id)})`;
    await waitFor(() => evaluate(`!!${pane}?.shellReady`), 'shell ready', 60000);
    await evaluate(`newSplitTerminal(${pane}.tab.workArea.panel, 'right', ${q(repo)}, 'shell').then(p => p.id)`);
    await evaluate(`(() => { const p = ${pane}; focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); return openDiffTab(${q(repo)}, { name: ${q(file)}, kind: 'unstaged' }); })().then(() => 0)`);
    const area = `${pane}.tab.workArea`;
    await waitFor(() => evaluate(`!!${area}.current?.diffEntry && !!${area}.current.host.querySelector('.diff-line.hunk')`), 'diff tab', 20000);
    const measure = () => evaluate(`(() => {
      const bad = [], seen = node => node.checkVisibility({ visibilityProperty: true }) && node.getBoundingClientRect().width > 0;
      const textBox = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
      const name = node => (node.getAttribute('aria-label') || node.textContent || node.className).trim().slice(0, 24);
      const check = (where, root, selector) => {
        const box = root.getBoundingClientRect();
        for (const node of root.querySelectorAll(selector)) {
          if (!seen(node)) continue;
          const r = node.getBoundingClientRect(), t = textBox(node);
          if (r.left < box.left - 1 || r.right > box.right + 1) bad.push([where, '줄 밖', name(node), Math.round(r.right - box.right)]);
          if (t.width && (t.left < r.left - 1 || t.right > r.right + 1)) bad.push([where, '글자가 단추 밖', name(node), Math.round(t.width) + '>' + Math.round(r.width)]);
        }
      };
      check('왼쪽 아래', document.querySelector('#side-next .sn-foot'), 'button');
      const area = ${area}, header = area.current.host.querySelector('.source-header');
      check('diff 도구줄', header, 'button');
      const position = header.querySelector('.diff-hunk-position'), file = header.querySelector('span');
      if (!position.textContent) bad.push(['diff 도구줄', '위치 빈칸']);
      if (file.getBoundingClientRect().width < 60) bad.push(['diff 도구줄', '파일 이름', Math.round(file.getBoundingClientRect().width)]);
      for (const leaf of leaves()) {
        const label = leaf.querySelector('.work-tab[data-active=true] .work-tab-label');
        if (label && (!seen(label) || label.getBoundingClientRect().width < Math.min(40, label.scrollWidth) - 1)) bad.push(['현재 탭 이름', Math.round(label.getBoundingClientRect().width) + '/' + label.scrollWidth, '칸 ' + Math.round(leaf.getBoundingClientRect().width)]);
      }
      const tabs = document.querySelector('#results-panel .review-tabs'), gaps = [];
      if (seen(tabs)) {
        check('오른쪽 탭', tabs, '.review-tab-btn');
        const rows = [...tabs.querySelectorAll('.review-tab-btn')].filter(seen).map(node => { const parts = [...node.querySelectorAll('.review-tab-icon, .review-tab-label')].filter(seen).map(n => n.getBoundingClientRect()); return [Math.min(...parts.map(r => r.left)), Math.max(...parts.map(r => r.right))]; });
        for (let i = 1; i < rows.length; i++) gaps.push(Math.round(rows[i][0] - rows[i - 1][1]));
        if (gaps.length && Math.max(...gaps) - Math.min(...gaps) > 12) bad.push(['오른쪽 탭', '간격', gaps.join('/'), tabs.dataset.labelMode]);
      }
      return bad;
    })()`);
    // 좁은 칸: 나머지 도구는 ⋯에 있고 실제로 동작한다.
    await evaluate(`${area}.current.host.querySelector('.diff-more').click(); 0`);
    const items = await evaluate(`[...document.querySelectorAll('#context-menu button, .context-menu:popover-open button')].map(node => node.innerText.trim())`);
    assert.ok(['한 줄 보기', '좌우 보기', '공백 무시', '편집기에서 열기'].every(text => items.includes(text)), items.join());
    await evaluate(`[...document.querySelectorAll('.context-menu:popover-open button')].find(node => node.innerText.trim() === '공백 무시').click(); 0`);
    assert.equal(await evaluate(`${area}.current.diffEntry.ignoreWhitespace`), true);
    for (const width of [1320, 1600]) {
      await command('Emulation.setDeviceMetricsOverride', { width, height: 860, deviceScaleFactor: 1, mobile: false });
      for (const density of ['compact', 'normal', 'relaxed']) for (const dock of [true, false]) for (const side of [300, 250]) {
        await evaluate(`hermitRicing.update({ uiDensity: '${density}' }); toggleSidebar('workspaces-panel', false); toggleSidebar('results-panel', ${!dock}); 0`);
        await evaluate(`(() => { document.body.style.setProperty('--workspaces-custom', '${side}px'); fitSidebars(); scheduleFit(); return 0; })()`);
        await sleep(180);
        const found = await measure();
        if (found.length) problems.push({ at: [width, density, dock ? '오른쪽 열림' : '닫힘', side].join(' '), found });
        if (density === 'normal' && side === 300) await shot(`t18-${width}-${dock ? 'dock' : 'wide'}`);
      }
    }
  } finally {
    await evaluate(`(async () => {
      hermitRicing.update(${q(before.ricing)});
      for (const [id, tab] of [...tabs]) if (!${q(before.ids)}.includes(id)) for (const p of [...(tab.panes ?? [tab.activePane])]) await closePane(p, { confirm: false });
      return 0;
    })()`).catch(() => {});
    await evaluate("document.body.style.removeProperty('--workspaces-custom'); 0");
    await evaluate(`document.documentElement.style.setProperty('--caption-w', ${q(before.caption)}); 0`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
  assert.deepEqual(problems, [], JSON.stringify(problems));
};
