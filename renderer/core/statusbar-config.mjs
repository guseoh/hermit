// 하단 상태바 위젯 켜고 끄기 및 게이지/리셋/최소화 표시 설정.
// 설정은 hermit-statusbar-v1({ hidden, left, right, gaugeStyle, showReset, compactUsage, showSystemChips, usageLayout })에 하위 호환으로 저장한다.
// usageLayout: 사용량 기본 모양의 판. 1판(요약 1개)은 기본값도 true로 저장해 사용자가 고른 것과 구별되지 않으므로,
// 2판(모두 보이기)이 되면서 요약 설정을 한 번 새 기본값으로 되돌린다. 그 뒤 다시 켜면 그대로 지킨다.
export const usageLayout = 2;
export const storageKey = 'hermit-statusbar-v1';
export const gaugeStyles = Object.freeze(['text', 'block']);
export const widgets = [
  { id: 'claude', label: 'Claude 사용량' },
  { id: 'codex', label: 'Codex 사용량' },
  { id: 'agy', label: 'agy 사용량' },
  { id: 'sleep', label: '절전 방지' },
  { id: 'resource', label: '리소스' }
];
export const defaultConfig = Object.freeze({
  hidden: [],
  left: ['claude', 'codex', 'agy'],
  right: ['sleep', 'resource'],
  gaugeStyle: 'text',
  showReset: true,
  compactUsage: false,
  showSystemChips: false,
  usageLayout
});

export function normalizeHidden(raw) {
  const ids = new Set(widgets.map(widget => widget.id));
  return [...new Set(Array.isArray(raw?.hidden) ? raw.hidden.filter(id => ids.has(id)) : [])];
}

export function normalizeStatusbarConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const ids = new Set(widgets.map(widget => widget.id));
  const cleanList = (list, fallback) => {
    if (!Array.isArray(list)) return [...fallback];
    return [...new Set(list.filter(id => ids.has(id)))];
  };
  return {
    hidden: normalizeHidden(input),
    left: cleanList(input.left, defaultConfig.left),
    right: cleanList(input.right, defaultConfig.right),
    gaugeStyle: gaugeStyles.includes(input.gaugeStyle) ? input.gaugeStyle : defaultConfig.gaugeStyle,
    showReset: typeof input.showReset === 'boolean' ? input.showReset : defaultConfig.showReset,
    compactUsage: typeof input.compactUsage === 'boolean' && input.usageLayout >= usageLayout ? input.compactUsage : defaultConfig.compactUsage,
    showSystemChips: typeof input.showSystemChips === 'boolean' ? input.showSystemChips : defaultConfig.showSystemChips,
    usageLayout
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let config;
  try { config = normalizeStatusbarConfig(JSON.parse(localStorage.getItem(storageKey) ?? '{}')); }
  catch { config = normalizeStatusbarConfig({}); }
  const listeners = new Set();

  function save() {
    localStorage.setItem(storageKey, JSON.stringify(config));
  }

  function apply() {
    for (const node of document.querySelectorAll('[data-statusbar-widget]')) {
      if (node instanceof HTMLElement) node.hidden = config.hidden.includes(node.dataset.statusbarWidget);
    }
    document.documentElement.dataset.gaugeStyle = config.gaugeStyle;
    const bar = document.getElementById('agent-usage');
    if (bar) bar.dataset.minimalSystem = String(!config.showSystemChips);
  }

  function notify() {
    apply();
    for (const listener of listeners) listener(config);
    document.dispatchEvent(new CustomEvent('hermit-statusbar-change', { detail: { ...config } }));
  }

  function setVisible(id, visible) {
    config = normalizeStatusbarConfig({
      ...config,
      hidden: visible ? config.hidden.filter(item => item !== id) : [...new Set([...config.hidden, id])]
    });
    save();
    notify();
  }

  function update(patch) {
    config = normalizeStatusbarConfig({ ...config, ...(patch && typeof patch === 'object' ? patch : {}) });
    save();
    notify();
    return { ...config };
  }

  const isVisible = id => !config.hidden.includes(id);

  // 우측 끝 통합 시스템 도구 버튼(#status-system-button) 및 메뉴(#status-system-menu)
  const sysIcon = document.getElementById('status-system-icon');
  if (sysIcon && typeof window.setPanelIcon === 'function') window.setPanelIcon(sysIcon, 'gauge');
  const sysMenu = document.getElementById('status-system-menu');

  function openTargetPopover(id) {
    sysMenu?.hidePopover?.();
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target && typeof target.showPopover === 'function') target.showPopover();
    });
  }

  function renderSystemMenu() {
    if (!sysMenu) return;
    const mk = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text != null) node.textContent = text;
      return node;
    };
    const item = (icon, label, meta, onClick, pressed = null) => {
      const btn = mk('button', 'status-sys-item');
      btn.type = 'button';
      btn.setAttribute('role', pressed === null ? 'menuitem' : 'menuitemcheckbox');
      if (pressed !== null) btn.setAttribute('aria-checked', String(Boolean(pressed)));
      const ico = mk('span', 'status-sys-icon');
      if (typeof window.setPanelIcon === 'function') window.setPanelIcon(ico, icon);
      const name = mk('span', 'status-sys-label', label);
      const val = mk('span', 'status-sys-meta', meta || '');
      btn.append(ico, name, val);
      btn.onclick = onClick;
      return btn;
    };

    const zoomText = document.getElementById('zoom-control-button')?.textContent?.trim() || 'Aa';
    const uiZoom = window.hermitRicing?.get?.().uiZoom ?? 100;
    const sleepLabel = document.getElementById('sleep-label')?.textContent?.trim() || '절전 허용';
    const sleepActive = document.getElementById('sleep-button')?.dataset?.active === 'true';
    const composerOpen = Boolean(window.hermitComposerDock?.isOpen?.());

    sysMenu.replaceChildren(
      mk('strong', '', '화면 및 시스템 도구'),
      item('eye', '글자 크기 · 화면 배율', `${zoomText} · ${uiZoom}%`, () => openTargetPopover('zoom-control-popover')),
      item('message-square', '스마트 컴포저', composerOpen ? '열림' : 'Ctrl+Shift+Space', () => {
        sysMenu.hidePopover?.();
        window.hermitComposerDock?.toggle?.();
      }),
      item(sleepActive ? 'coffee' : 'moon', '절전 방지', sleepLabel, () => openTargetPopover('sleep-menu')),
      item('resource', '리소스 관리자', '메모리', () => openTargetPopover('resource-menu')),
      item('terminal', '리더 키 단축키 안내', '^B ?', () => {
        sysMenu.hidePopover?.();
        window.hermitPrefix?.toggleHelp?.();
      }),
      document.createElement('hr'),
      item('check', '가장 부족한 한도 하나만', config.compactUsage ? '켜짐' : '모두 보임', () => {
        update({ compactUsage: !config.compactUsage });
        renderSystemMenu();
      }, config.compactUsage),
      item('pin', '상태바에 시스템 버튼 고정', config.showSystemChips ? '켜짐' : '꺼짐', () => {
        update({ showSystemChips: !config.showSystemChips });
        renderSystemMenu();
      }, config.showSystemChips),
      item('settings', '상태바 설정…', '', () => {
        sysMenu.hidePopover?.();
        window.openAppSettings?.();
        window.hermitSettingsHub?.[window.hermitUi?.isNext() ? 'selectPage' : 'selectTab'](window.hermitUi?.isNext() ? 'statusbar' : 'shortcuts', true);
      })
    );
  }

  sysMenu?.addEventListener('toggle', event => {
    if (event.newState === 'open') renderSystemMenu();
  });

  // 설정 > 단축키 & 상태바의 '상태바 위젯' 카드.
  window.renderStatusbarSettings = container => {
    const widgetRows = widgets.map(widget => {
      const row = document.createElement('label');
      row.className = 'settings-hub-row';
      const text = document.createElement('span');
      text.textContent = widget.label;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = isVisible(widget.id);
      box.onchange = () => setVisible(widget.id, box.checked);
      row.append(text, box);
      return row;
    });
    const compactRow = document.createElement('label');
    compactRow.className = 'settings-hub-row';
    const compactText = document.createElement('span');
    compactText.textContent = '가장 부족한 한도 하나만 표시(누르면 모두 보임)';
    const compactBox = document.createElement('input');
    compactBox.type = 'checkbox';
    compactBox.checked = config.compactUsage;
    compactBox.onchange = () => update({ compactUsage: compactBox.checked });
    compactRow.append(compactText, compactBox);

    const sysChipsRow = document.createElement('label');
    sysChipsRow.className = 'settings-hub-row';
    const sysChipsText = document.createElement('span');
    sysChipsText.textContent = '시스템 버튼(Aa·절전·리소스) 상태바에 직접 표시';
    const sysChipsBox = document.createElement('input');
    sysChipsBox.type = 'checkbox';
    sysChipsBox.checked = config.showSystemChips;
    sysChipsBox.onchange = () => update({ showSystemChips: sysChipsBox.checked });
    sysChipsRow.append(sysChipsText, sysChipsBox);

    const gaugeRow = document.createElement('label');
    gaugeRow.className = 'settings-hub-row';
    const gaugeText = document.createElement('span');
    gaugeText.textContent = '사용량 게이지 스타일';
    const gaugeSel = document.createElement('select');
    gaugeSel.setAttribute('aria-label', '사용량 게이지 스타일');
    for (const [val, label] of [['block', '블록 게이지 (████░)'], ['text', '텍스트/미니바']]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      gaugeSel.append(opt);
    }
    gaugeSel.value = config.gaugeStyle;
    gaugeSel.onchange = () => update({ gaugeStyle: gaugeSel.value });
    gaugeRow.append(gaugeText, gaugeSel);

    const resetRow = document.createElement('label');
    resetRow.className = 'settings-hub-row';
    const resetText = document.createElement('span');
    resetText.textContent = '초기화 남은 시간 표시';
    const resetBox = document.createElement('input');
    resetBox.type = 'checkbox';
    resetBox.checked = config.showReset;
    resetBox.onchange = () => update({ showReset: resetBox.checked });
    resetRow.append(resetText, resetBox);

    container.replaceChildren(compactRow, sysChipsRow, ...widgetRows, gaugeRow, resetRow);
  };

  document.getElementById('agent-usage')?.addEventListener('contextmenu', event => {
    event.preventDefault();
    showContextMenu([
      [(config.compactUsage ? '✓ ' : '　 ') + '가장 부족한 한도 하나만', () => update({ compactUsage: !config.compactUsage })],
      [(config.showSystemChips ? '✓ ' : '　 ') + '시스템 버튼 상태바에 고정', () => update({ showSystemChips: !config.showSystemChips })],
      null,
      ...widgets.map(widget => [(isVisible(widget.id) ? '✓ ' : '　 ') + widget.label, () => setVisible(widget.id, !isVisible(widget.id))]),
      null,
      [(config.gaugeStyle === 'block' ? '✓ ' : '　 ') + '블록 게이지', () => update({ gaugeStyle: config.gaugeStyle === 'block' ? 'text' : 'block' })],
      [(config.showReset ? '✓ ' : '　 ') + '초기화 시간 표시', () => update({ showReset: !config.showReset })],
      null,
      ['상태바 설정…', () => { openAppSettings(); window.hermitSettingsHub?.[window.hermitUi?.isNext() ? 'selectPage' : 'selectTab'](window.hermitUi?.isNext() ? 'statusbar' : 'shortcuts', true); }]
    ], event.clientX, event.clientY, '상태바 위젯');
  });

  apply();
  window.hermitStatusbar = {
    widgets,
    gaugeStyles,
    defaultConfig,
    getConfig: () => ({ ...config, hidden: [...config.hidden], left: [...config.left], right: [...config.right] }),
    update,
    isVisible,
    setVisible,
    onChange: listener => listeners.add(listener)
  };
}
