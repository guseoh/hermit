// 하단 상태바 위젯 켜고 끄기. 상태바의 [data-statusbar-widget] 요소를 숨기거나 보인다.
// 설정은 hermit-statusbar-v1({ hidden: [id…] })에 저장하고, 상태바 오른쪽 단추 메뉴와 설정 > 단축키 & 상태바에서 바꾼다.
export const storageKey = 'hermit-statusbar-v1';
export const widgets = [
  { id: 'claude', label: 'Claude 한도' },
  { id: 'codex', label: 'Codex 한도' },
  { id: 'agy', label: 'Antigravity 상태' },
  { id: 'sleep', label: '절전 방지' },
  { id: 'resource', label: '리소스' }
];

export function normalizeHidden(raw) {
  const ids = new Set(widgets.map(widget => widget.id));
  return [...new Set(Array.isArray(raw?.hidden) ? raw.hidden.filter(id => ids.has(id)) : [])];
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let hidden;
  try { hidden = normalizeHidden(JSON.parse(localStorage.getItem(storageKey) ?? '{}')); } catch { hidden = []; }
  const listeners = new Set();

  function apply() {
    for (const node of document.querySelectorAll('[data-statusbar-widget]')) node.hidden = hidden.includes(node.dataset.statusbarWidget);
  }

  function setVisible(id, visible) {
    hidden = visible ? hidden.filter(item => item !== id) : [...new Set([...hidden, id])];
    localStorage.setItem(storageKey, JSON.stringify({ hidden }));
    apply();
    for (const listener of listeners) listener();
  }

  const isVisible = id => !hidden.includes(id);

  // 설정 > 단축키 & 상태바의 '상태바 위젯' 카드.
  window.renderStatusbarSettings = container => {
    container.replaceChildren(...widgets.map(widget => {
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
    }));
  };

  document.getElementById('agent-usage')?.addEventListener('contextmenu', event => {
    event.preventDefault();
    showContextMenu([
      ...widgets.map(widget => [(isVisible(widget.id) ? '✓ ' : '　 ') + widget.label, () => setVisible(widget.id, !isVisible(widget.id))]),
      null,
      ['상태바 설정…', () => { openAppSettings(); window.hermitSettingsHub?.selectTab('shortcuts', true); }]
    ], event.clientX, event.clientY, '상태바 위젯');
  });

  apply();
  window.hermitStatusbar = { widgets, isVisible, setVisible, onChange: listener => listeners.add(listener) };
}
