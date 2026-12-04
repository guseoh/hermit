// 오른쪽 패널 모양 보조(설계 §3.6): 선택 상자를 한 줄 글자 토글로 바꾼다.
// 값은 원래 <select>에 남기고 change 이벤트를 보내므로, 그 값을 읽는 코드는 그대로 둔다.
export function selectToggles(select) {
  const group = document.createElement('div');
  group.className = 'text-toggles';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', select.getAttribute('aria-label') ?? '');
  const sync = () => {
    for (const item of group.children) item.setAttribute('aria-pressed', String(item.dataset.value === select.value));
  };
  for (const option of select.options) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'text-toggle';
    item.dataset.value = option.value;
    item.textContent = option.textContent;
    item.onclick = () => {
      if (select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      sync();
    };
    group.append(item);
  }
  select.hidden = true;
  select.after(group);
  select.addEventListener('change', sync);
  sync();
  return group;
}

if (typeof document !== 'undefined') {
  for (const id of ['github-state', 'github-scope']) {
    const select = document.getElementById(id);
    if (select) selectToggles(select);
  }
}
