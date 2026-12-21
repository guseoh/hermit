// 하단 상태바 위젯 켜고 끄기 및 게이지/리셋 표시 설정.
// 설정은 hermit-statusbar-v1({ hidden, left, right, gaugeStyle, showReset })에 하위 호환으로 저장한다.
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
  gaugeStyle: 'block',
  showReset: true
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
    showReset: typeof input.showReset === 'boolean' ? input.showReset : defaultConfig.showReset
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
      node.hidden = config.hidden.includes(node.dataset.statusbarWidget);
    }
    document.documentElement.dataset.gaugeStyle = config.gaugeStyle;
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

    container.replaceChildren(...widgetRows, gaugeRow, resetRow);
  };

  document.getElementById('agent-usage')?.addEventListener('contextmenu', event => {
    event.preventDefault();
    showContextMenu([
      ...widgets.map(widget => [(isVisible(widget.id) ? '✓ ' : '　 ') + widget.label, () => setVisible(widget.id, !isVisible(widget.id))]),
      null,
      [(config.gaugeStyle === 'block' ? '✓ ' : '　 ') + '블록 게이지', () => update({ gaugeStyle: config.gaugeStyle === 'block' ? 'text' : 'block' })],
      [(config.showReset ? '✓ ' : '　 ') + '초기화 시간 표시', () => update({ showReset: !config.showReset })],
      null,
      ['상태바 설정…', () => { openAppSettings(); window.hermitSettingsHub?.selectTab('shortcuts', true); }]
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
