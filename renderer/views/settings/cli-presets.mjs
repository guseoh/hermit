import { el, select } from './controls.mjs';
import { parseCliPreset } from '../../core/cli-colors.mjs';

export function buildCliPresets(provider, keys, draft, apply, status) {
  const storage = 'hermit-cli-presets-v1-' + provider;
  const parse = value => parseCliPreset(value, provider, keys);
  const read = () => JSON.parse(localStorage.getItem(storage) || '[]').map(parse);
  const bar = el('div', 'actions cli-preset-actions');
  const name = el('input', 'settings-hub-text');
  name.placeholder = '새 프리셋 이름';
  name.setAttribute('aria-label', '프리셋 이름');
  name.maxLength = 48;
  const pick = select([], '', () => {
    const preset = read().find(p => p.name === pick.value);
    if (preset) load(preset);
  }, '저장한 CLI 테마');
  function load(preset) {
    name.value = preset.name;
    apply(preset);
    status.textContent = '미리보기 중입니다. 적용하려면 테마 저장을 누르세요.';
  }
  function refresh(list, current = '') {
    pick.replaceChildren(new Option('프리셋 선택', ''), ...list.map(p => new Option(p.name, p.name)));
    pick.value = current;
  }
  function button(label, action) {
    const btn = el('button', 'ghost', label);
    btn.type = 'button';
    btn.onclick = async () => {
      try { await action(); } catch (error) { status.textContent = error.message; }
    };
    bar.append(btn);
  }
  function current() {
    if (!name.value.trim()) throw new Error('프리셋 이름을 입력하세요.');
    return parse({ ...draft(), name: name.value });
  }
  bar.append(pick, name);
  button('프리셋 저장', () => {
    const preset = current();
    const list = read();
    const i = list.findIndex(p => p.name === preset.name);
    if (i >= 0 && !window.confirm('같은 이름의 프리셋을 덮어쓸까요?')) return;
    if (i >= 0) list[i] = preset;
    else list.push(preset);
    localStorage.setItem(storage, JSON.stringify(list));
    refresh(list, preset.name);
    status.textContent = '프리셋을 이 기기에 저장했습니다.';
  });
  button('삭제', () => {
    if (!pick.value || !window.confirm(pick.value + ' 프리셋을 삭제할까요?')) return;
    const list = read().filter(p => p.name !== pick.value);
    localStorage.setItem(storage, JSON.stringify(list));
    refresh(list);
    name.value = '';
    status.textContent = '프리셋을 삭제했습니다. 적용 중인 테마는 유지됩니다.';
  });
  button('JSON 내보내기', async () => {
    const preset = parse({ ...draft(), name: name.value.trim() || 'Hermit Studio' });
    const result = await api.themeExport(JSON.stringify(preset, null, 2), provider + '-' + preset.name);
    if (result) status.textContent = '내보냈습니다. ' + result.file;
  });
  button('JSON 가져오기', async () => {
    const file = await api.themeImport();
    if (!file) return;
    const preset = parse(JSON.parse(file.text));
    pick.value = '';
    load(preset);
  });
  try { refresh(read()); } catch { refresh([]); }
  return bar;
}
