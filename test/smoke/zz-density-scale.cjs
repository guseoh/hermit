// 표시 옵션을 바꿔도 현재 터미널과 탭 두 단추가 화면에 남아 실제로 눌리는지 검사한다.
module.exports = async ({ command, evaluate, assert, fixtures, waitFor, shot }) => {
  const before = await evaluate(`({ theme: hermitTheme.get().source, ricing: hermitRicing.get(),
    terminal: hermitTerminalConfig.get(), looks: hermitLookPresets.lookPresets.map(p => p.id),
    caption: document.documentElement.style.getPropertyValue('--caption-w') })`);
  assert.equal(before.looks.length, 9);
  const id = await evaluate(`newShellTab(${JSON.stringify(fixtures[0].cwd)}).then(p => p.id)`);
  const pane = `panes.get(${JSON.stringify(id)})`;
  const issues = [];
  let checked = 0;
  try {
    await waitFor(() => evaluate(`${pane}?.shellReady`), '밀도 시험 셸', 60000);
    await evaluate("document.documentElement.style.setProperty('--caption-w','138px'); 0");
    for (const scale of [1, 1.25, 1.5, 2]) {
      const width = Math.round(1920 / scale), height = Math.round(1080 / scale);
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      for (const theme of ['dark', 'light', 'system']) {
        await evaluate(`hermitTheme.set('${theme}')`);
        for (const look of before.looks) {
          const rows = await evaluate(`(async () => {
            const root = document.documentElement;
            const options = hermitLookPresets.applyLookPreset(${JSON.stringify(look)}, ${JSON.stringify({ricing:before.ricing,terminal:before.terminal})});
            hermitTerminalConfig.replace(options.terminal);
            const frame = () => new Promise(r => requestAnimationFrame(r));
            const errors = [];
            for (const density of ['compact', 'normal', 'relaxed']) {
              hermitRicing.update({...options.ricing, uiDensity: density});
              fitSidebars(); scheduleFit();
              await frame(); await frame();
              const leaf = ${pane}.tab.workArea.panel;
              const visible = selector => [...leaf.querySelectorAll(selector)].filter(b => b.offsetWidth && b.offsetHeight);
              const hit = button => {
                const r = button.getBoundingClientRect();
                return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 &&
                  button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
              };
              if (root.dataset.uiDensity !== density || root.dataset.themeSource !== '${theme}' ||
                  Math.abs(devicePixelRatio - ${scale}) > .01 || innerWidth !== ${width}) errors.push([density, '표시 설정', devicePixelRatio, innerWidth]);
              if (currentPane() !== ${pane} || ${pane}.host.clientHeight < 1 || root.scrollWidth > innerWidth+1) errors.push([density, '작업 영역']);
              for (const selector of ['.pane-add', '.pane-head [data-act=menu], .pane-bar-actions .icon-button']) {
                if (!visible(selector).some(hit)) errors.push([density, selector]);
              }
            }
            return errors;
          })()`);
          checked += 3;
          if (rows.length) {
            if (!issues.length) await shot('density-failure');
            issues.push({ scale, theme, look, rows });
          }
          if ((look === 'nacre' && theme === 'light' && scale === 1.25) ||
              (look === 'graphite' && theme === 'dark' && scale === 2)) await shot('density-' + look);
        }
      }
    }
  } finally {
    await command('Emulation.clearDeviceMetricsOverride');
    await evaluate(`(async () => {
      document.documentElement.style.setProperty('--caption-w', ${JSON.stringify(before.caption)});
      hermitTerminalConfig.replace(${JSON.stringify(before.terminal)});
      hermitRicing.update(${JSON.stringify(before.ricing)});
      await hermitTheme.set(${JSON.stringify(before.theme)});
      if (${pane}) await closeTab(${pane}.tab, { confirm: false });
      fitSidebars(); scheduleFit(); return true;
    })()`);
  }
  console.log('밀도·배율 검사', checked, '조합, 오류', JSON.stringify(issues));
  assert.equal(issues.length, 0, JSON.stringify(issues.slice(0, 2)));
};
