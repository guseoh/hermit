// v3 6단계: 룩은 진주·그래파이트를 앞에 두고 나머지 일곱은 접어 둔다. 두 룩의 어두운·밝은 화면에서 글자 대비가 4.5:1을 지킨다.
// 관제의 실행 기록에는 순서(프리셋) 설명을 두지 않고, 여러 단계로 시키는 창에 둔다.
module.exports = async ({ evaluate, waitFor, shot, assert, sleep }) => {
  const before = await evaluate('({ ui: hermitUi.get(), theme: hermitTheme.get().source, ricing: JSON.parse(JSON.stringify(hermitRicing.get())), terminal: JSON.parse(JSON.stringify(hermitTerminalConfig.get())) })');
  // 하단 사용량 바는 색을 바꾸지 않기로 한 자리라 재지 않는다(사용자 결정). 2026-12-24에 잰 값: 밝은 화면의 주황 숫자 4.34:1, 이름 4.16:1.
  // 글자색을 실제로 겹친 바탕 위에서 계산한다. 반투명 바탕은 아래 면과 섞는다. 그림 바탕(gradient)은 잴 수 없어 뺀다.
  const lowContrast = selectors => evaluate(`(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const pen = canvas.getContext('2d', { willReadFrequently: true });
    const rgba = color => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const d = pen.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const mix = (top, under) => top.slice(0, 3).map((value, i) => value * top[3] + under[i] * (1 - top[3]));
    const lum = rgb => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const out = []; let seen = 0;
    for (const root of document.querySelectorAll(${JSON.stringify(selectors)})) for (const node of [root, ...root.querySelectorAll('*')]) {
      if (![...node.childNodes].some(child => child.nodeType === 3 && child.data.trim()) || !node.getClientRects().length || node.closest('[disabled],[aria-disabled=true],[aria-hidden=true],.xterm,svg,.scheme-preview')) continue;
      const layers = []; let image = false, opacity = 1;
      for (let at = node; at; at = at.parentElement) { const style = getComputedStyle(at); opacity *= Number(style.opacity); if (style.backgroundImage !== 'none') image = true; const c = rgba(style.backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break; }
      if (image) continue;
      const back = layers.reverse().reduce((under, top) => mix(top, under), [0, 0, 0]);
      const ink = rgba(getComputedStyle(node).color); ink[3] *= opacity;
      const a = lum(mix(ink, back)), b = lum(back), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      seen++;
      if (ratio < 4.5) out.push(ratio.toFixed(2) + ' ' + (node.className || node.tagName + '<' + (node.closest('[class]')?.className || '')) + (node.closest('[data-shape], [data-state]') ? JSON.stringify({ ...node.closest('[data-shape], [data-state]').dataset }) : '') + ' "' + node.textContent.trim().slice(0, 18) + '"');
    }
    return { seen, low: [...new Set(out)] };
  })()`);
  const surfaces = '#side-next, .pane-tabbar, .pane-head, #results-panel';
  const failures = [];
  try {
    await evaluate(`hermitUi.set('next'); openAppSettings(); hermitSettingsHub.selectPage('look'); 0`);
    await waitFor(() => evaluate('document.querySelectorAll(".look-presets .look-preset-card").length === 9'), 'look cards');
    const looks = await evaluate(`({ first: [...document.querySelectorAll('.look-preset-card-wrap > .look-presets > button')].map(n => n.dataset.look), more: document.querySelectorAll('.look-more .look-preset-card').length, open: document.querySelector('.look-more').open })`);
    assert.deepEqual(looks.first, ['nacre', 'graphite']);
    assert.equal(looks.more, 7);
    await shot('zz-6-settings');
    for (const look of ['nacre', 'graphite']) for (const theme of ['dark', 'light']) {
      await evaluate(`document.querySelector('[data-look=${look}]').click(); hermitTheme.set('${theme}'); 0`);
      await sleep(250);
      const settings = await lowContrast('#app-settings');
      await evaluate(`document.getElementById('app-settings').close?.(); document.querySelectorAll('.toast').forEach(node => node.remove()); hermitCompose.open(); 0`);
      await sleep(200);
      await shot(`zz-6-${look}-${theme}-compose`);
      const compose = await lowContrast('#compose-window');
      await evaluate('hermitCompose.close(); 0');
      await sleep(150);
      await shot(`zz-6-${look}-${theme}`);
      const main = await lowContrast(surfaces);
      // 그때그때 화면에 없을 수 있는 상태도 늘 잰다: 색이 깔린 패널 머리 셋, 지금 줄의 둘째 줄, 첫 프롬프트 대기 알림.
      const states = { seen: 0, low: [] };
      for (const kind of ['approval', 'input', 'failed']) {
        await evaluate(`(() => { const probe = document.createElement('div'); probe.id = 'contrast-probe'; probe.style.cssText = 'position:fixed;top:0;left:0;z-index:9;width:700px';
          probe.innerHTML = '<div class="pane-head" data-width="l" data-kind="${kind}"><span class="ph-branch">가지</span><span class="ph-text">하는 일</span><button class="ph-model"><span class="ph-model-name">모델</span><span class="ph-effort">높음</span><span class="ph-pending">예약</span></button><button class="ph-context">42%</button></div>'
            + '<div class="terminal-pane"><div class="shell-start-banner"><span>첫 프롬프트 대기</span><button class="shell-start-btn">기다리기</button><button class="shell-start-btn primary">새 셸</button></div></div>';
          document.body.append(probe);
          const row = document.createElement('div'); row.id = 'contrast-row'; row.className = 'sn-row'; row.dataset.current = 'true'; row.dataset.state = '${kind === 'failed' ? 'failed' : 'waiting'}';
          row.innerHTML = '<button class="sn-row-main"><span class="sn-body"><span class="sn-name">이름</span><span class="sn-now">하는 일</span></span><span class="sn-when">2분 전</span></button>';
          document.querySelector('#side-next .sn-card').append(row); return 0; })()`);
        const got = await lowContrast('#contrast-probe, #contrast-row');
        await evaluate(`document.getElementById('contrast-probe').remove(); document.getElementById('contrast-row').remove(); 0`);
        states.seen += got.seen;
        states.low.push(...got.low);
      }
      await evaluate(`hermitControl.open({ view: 'runs' }); 0`);
      await sleep(250);
      const control = await lowContrast('#control-overlay');
      assert.equal(await evaluate('document.querySelectorAll("#control-overlay .orch-preset-card").length'), 0, '실행 기록에는 순서 설명을 두지 않는다');
      await shot(`zz-6-${look}-${theme}-runs`);
      await evaluate(`hermitControl.close(); openAppSettings(); hermitSettingsHub.selectPage('look'); 0`);
      for (const [name, result] of Object.entries({ settings, compose, main, states, control })) {
        assert.ok(result.seen > 0, `${name}: 잰 글자가 없다`);
        for (const line of result.low) failures.push(`${look}/${theme}/${name} ${line}`);
      }
    }
    assert.deepEqual(failures, [], failures.length + '건\n' + failures.join('\n'));
  } finally {
    await evaluate(`document.getElementById('app-settings').close?.(); hermitCompose.close(); hermitControl?.close(); hermitTheme.set(${JSON.stringify(before.theme)}); hermitRicing.update(${JSON.stringify(before.ricing)}); hermitTerminalConfig.replace(${JSON.stringify(before.terminal)}); hermitUi.set(${JSON.stringify(before.ui)}); 0`);
  }
};
