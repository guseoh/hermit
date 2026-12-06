// 하단 상태바 우측 빠른 글자 크기·UI 배율·밀도 컨트롤러(#zoom-control-button + #zoom-control-popover).
// 버튼 위에서 마우스 휠을 굴리면 터미널 글자 크기를 즉시 ±1px 조절하고, 클릭하면 팝오버에서 전역/패인별 크기·줄간격·UI 배율·밀도 프리셋을 조작한다.
export const densityPresets = [
  { id: 'compact', label: '고밀도', desc: '12px · 95%', fontSize: 12, padding: 'compact', paneGap: 0, uiZoom: 95, uiDensity: 'compact' },
  { id: 'normal', label: '표준', desc: '13px · 100%', fontSize: 13, padding: 'normal', paneGap: 4, uiZoom: 100, uiDensity: 'normal' },
  { id: 'relaxed', label: '여유', desc: '15px · 105%', fontSize: 15, padding: 'relaxed', paneGap: 8, uiZoom: 105, uiDensity: 'relaxed' }
];

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const sysGroup = document.querySelector('#agent-usage .system-segments');
  if (sysGroup) {
    const btn = document.createElement('button');
    btn.id = 'zoom-control-button';
    btn.type = 'button';
    btn.className = 'zoom-control-chip';
    btn.setAttribute('popovertarget', 'zoom-control-popover');
    btn.title = '터미널 글자 크기 · UI 배율 조절 (위에서 휠로 즉시 조절)';
    btn.setAttribute('aria-label', '터미널 글자 크기 및 UI 배율');

    const pop = document.createElement('div');
    pop.id = 'zoom-control-popover';
    pop.className = 'status-menu zoom-control-popover';
    pop.popover = 'auto';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '글자 크기 및 화면 배율');

    sysGroup.prepend(btn);
    document.body.append(pop);

    const cfg = () => window.hermitTerminalConfig?.get?.() ?? { fontSize: 14, lineHeight: 1, autoCompactSplit: false };
    const ricing = () => window.hermitRicing?.get?.() ?? { uiZoom: 100, uiDensity: 'normal' };
    const activePane = () => (typeof currentPane === 'function' ? currentPane() : null);

    function syncButton() {
      const c = cfg();
      const pane = activePane();
      const splitCount = typeof leaves === 'function' ? leaves().length : 1;
      const eff = window.hermitTerminalConfig?.effectiveFontSize
        ? window.hermitTerminalConfig.effectiveFontSize(c, { override: pane?.fontSizeOverride, splitCount })
        : c.fontSize;
      const hasOverride = Number.isFinite(pane?.fontSizeOverride);
      btn.textContent = 'Aa ' + eff + 'px' + (hasOverride ? '*' : '');
      btn.dataset.overridden = String(hasOverride);
    }

    function renderPopover() {
      const c = cfg();
      const r = ricing();
      const pane = activePane();
      const splitCount = typeof leaves === 'function' ? leaves().length : 1;
      const paneSize = window.hermitTerminalConfig?.effectiveFontSize
        ? window.hermitTerminalConfig.effectiveFontSize(c, { override: pane?.fontSizeOverride, splitCount })
        : c.fontSize;

      const mk = (tag, cls, text) => {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
      };

      pop.replaceChildren();
      const titleRow = mk('div', 'zoom-pop-title');
      const closeBtn = mk('button', 'zoom-pop-close', '×');
      closeBtn.type = 'button';
      closeBtn.title = '닫기 (Esc)';
      closeBtn.setAttribute('aria-label', '글자 크기 창 닫기');
      closeBtn.onclick = () => pop.hidePopover();
      titleRow.append(mk('strong', '', '터미널 글자 & 화면 배율'), closeBtn);
      pop.append(titleRow);

      // 1) 전역 터미널 글자 크기: [-] 슬라이더 [+] [기본]
      const gRow = mk('div', 'zoom-pop-section');
      const gHead = mk('div', 'zoom-pop-head');
      const gVal = mk('span', 'zoom-pop-val', c.fontSize + 'px');
      gHead.append(mk('span', '', '터미널 글자 크기'), gVal);
      const gCtrl = mk('div', 'zoom-pop-stepper');
      const gMinus = mk('button', 'zoom-step-btn', '−');
      gMinus.type = 'button';
      gMinus.onclick = () => { window.hermitTerminalConfig.zoomOut(); renderPopover(); };
      const gRange = document.createElement('input');
      gRange.type = 'range';
      gRange.min = '10';
      gRange.max = '28';
      gRange.step = '1';
      gRange.value = String(c.fontSize);
      gRange.setAttribute('aria-label', '터미널 글자 크기 슬라이더');
      gRange.oninput = () => {
        const next = Number(gRange.value);
        gVal.textContent = next + 'px';
        window.hermitTerminalConfig.update({ fontSize: next });
        syncButton();
      };
      const gPlus = mk('button', 'zoom-step-btn', '+');
      gPlus.type = 'button';
      gPlus.onclick = () => { window.hermitTerminalConfig.zoomIn(); renderPopover(); };
      const gReset = mk('button', 'zoom-mini-btn', '기본');
      gReset.type = 'button';
      gReset.onclick = () => { window.hermitTerminalConfig.zoomReset(); renderPopover(); };
      gCtrl.append(gMinus, gRange, gPlus, gReset);
      gRow.append(gHead, gCtrl);
      pop.append(gRow);

      // 2) 현재 패인만 독립 크기 (Ctrl+Alt+-/=/0)
      if (pane) {
        const pRow = mk('div', 'zoom-pop-section');
        const pHead = mk('div', 'zoom-pop-head');
        const pVal = mk('span', 'zoom-pop-val', pane.fontSizeOverride ? pane.fontSizeOverride + 'px (개별)' : paneSize + 'px (전역)');
        pHead.append(mk('span', '', '이 패인만 조절'), pVal);
        const pCtrl = mk('div', 'zoom-pop-inline');
        const pMinus = mk('button', 'zoom-step-btn', '−');
        pMinus.type = 'button';
        pMinus.onclick = () => { window.hermitTerminalConfig.zoomPane(pane, -1); renderPopover(); };
        const pPlus = mk('button', 'zoom-step-btn', '+');
        pPlus.type = 'button';
        pPlus.onclick = () => { window.hermitTerminalConfig.zoomPane(pane, 1); renderPopover(); };
        const pReset = mk('button', 'zoom-mini-btn', '전역 따르기');
        pReset.type = 'button';
        pReset.disabled = !pane.fontSizeOverride;
        pReset.onclick = () => { window.hermitTerminalConfig.zoomPane(pane, 0); renderPopover(); };
        pCtrl.append(pMinus, pPlus, pReset);
        pRow.append(pHead, pCtrl);
        pop.append(pRow);
      }

      // 3) 줄 간격 & 분할 자동 축소
      const lRow = mk('div', 'zoom-pop-section');
      const lHead = mk('div', 'zoom-pop-head');
      lHead.append(mk('span', '', '줄 간격'), mk('span', 'zoom-pop-val', String(c.lineHeight)));
      const lSeg = mk('div', 'zoom-pop-seg');
      for (const lh of [1, 1.1, 1.2, 1.35]) {
        const b = mk('button', 'zoom-seg-btn', String(lh));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(Math.abs(c.lineHeight - lh) < 0.03));
        b.onclick = () => { window.hermitTerminalConfig.update({ lineHeight: lh }); renderPopover(); };
        lSeg.append(b);
      }
      const splitLabel = mk('label', 'zoom-pop-check');
      const splitChk = document.createElement('input');
      splitChk.type = 'checkbox';
      splitChk.checked = Boolean(c.autoCompactSplit);
      splitChk.onchange = () => { window.hermitTerminalConfig.update({ autoCompactSplit: splitChk.checked }); renderPopover(); };
      splitLabel.append(splitChk, mk('span', '', '2분할 이상 시 자동 -1px 축소'));
      lRow.append(lHead, lSeg, splitLabel);
      pop.append(lRow);

      // 4) 앱 UI 전체 배율 (85% ~ 125%)
      const uRow = mk('div', 'zoom-pop-section');
      const uHead = mk('div', 'zoom-pop-head');
      uHead.append(mk('span', '', '앱 UI 전체 배율'), mk('span', 'zoom-pop-val', r.uiZoom + '%'));
      const uSeg = mk('div', 'zoom-pop-seg');
      for (const z of [85, 90, 100, 110, 125]) {
        const b = mk('button', 'zoom-seg-btn', z + '%');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(r.uiZoom === z));
        b.onclick = () => { window.hermitRicing?.update({ uiZoom: z }); renderPopover(); };
        uSeg.append(b);
      }
      uRow.append(uHead, uSeg);
      pop.append(uRow);

      // 5) 원클릭 밀도 프리셋 3종
      const dRow = mk('div', 'zoom-pop-section');
      dRow.append(mk('div', 'zoom-pop-head', '원클릭 밀도 프리셋'));
      const dSeg = mk('div', 'zoom-pop-seg');
      for (const preset of densityPresets) {
        const b = mk('button', 'zoom-seg-btn', preset.label);
        b.type = 'button';
        b.title = preset.desc;
        b.setAttribute('aria-pressed', String(r.uiDensity === preset.id && c.fontSize === preset.fontSize));
        b.onclick = () => {
          window.hermitTerminalConfig?.update({ fontSize: preset.fontSize, padding: preset.padding });
          window.hermitRicing?.update({ paneGap: preset.paneGap, uiZoom: preset.uiZoom, uiDensity: preset.uiDensity });
          renderPopover();
          toast(preset.label + ' 프리셋(' + preset.desc + ')을 적용했습니다.', { kind: 'info', timeout: 1800 });
        };
        dSeg.append(b);
      }
      dRow.append(dSeg);
      pop.append(dRow);
    }

    btn.addEventListener('wheel', event => {
      event.preventDefault();
      if (event.deltaY < 0) window.hermitTerminalConfig?.zoomIn?.();
      else if (event.deltaY > 0) window.hermitTerminalConfig?.zoomOut?.();
    }, { passive: false });

    pop.addEventListener('toggle', event => {
      if (event.newState === 'open') renderPopover();
    });

    document.addEventListener('hermit-terminal-config-change', () => {
      syncButton();
      if (pop.matches(':popover-open')) renderPopover();
    });
    document.addEventListener('hermit-ricing-change', () => {
      syncButton();
      if (pop.matches(':popover-open')) renderPopover();
    });
    document.addEventListener('focusin', () => requestAnimationFrame(syncButton));

    window.hermitZoomControl = { sync: syncButton, densityPresets };
    syncButton();
  }
}
