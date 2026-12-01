// 라이트·다크·시스템 테마 관리(renderer/core/theme.mjs).
// 기본값은 'dark'이며, 설정 허브의 모양 영역 또는 명령 팔레트에서 즉시 전환한다.
export const THEME_KEY = 'hermit-theme-v1';
export const VALID_THEMES = ['dark', 'light', 'system'];

export function normalizeTheme(value) {
  return VALID_THEMES.includes(value) ? value : 'dark';
}

export function resolveTheme(source, prefersDark = true) {
  const mode = normalizeTheme(source);
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  return prefersDark ? 'dark' : 'light';
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  let currentSource = normalizeTheme(localStorage.getItem(THEME_KEY));

  const syncRadios = source => {
    for (const input of document.querySelectorAll('input[name="hermit-theme"]')) {
      input.checked = input.value === source;
    }
  };

  const applyDOM = (source, resolved) => {
    document.documentElement.dataset.themeSource = source;
    const changed = document.documentElement.dataset.theme !== resolved;
    document.documentElement.dataset.theme = resolved;
    syncRadios(source);
    // 열려 있는 터미널처럼 CSS 변수를 한 번만 읽는 곳이 새 색을 다시 읽게 한다.
    if (changed) document.dispatchEvent(new CustomEvent('hermit-theme-change', { detail: { source, resolved } }));
  };

  const setTheme = async source => {
    currentSource = normalizeTheme(source);
    localStorage.setItem(THEME_KEY, currentSource);
    const localResolved = resolveTheme(currentSource, media ? media.matches : true);
    applyDOM(currentSource, localResolved);
    if (window.workbench?.themeSet) {
      try {
        const state = await window.workbench.themeSet(currentSource);
        if (state?.resolved) applyDOM(currentSource, state.resolved);
      } catch { /* ignore */ }
    }
    return { source: currentSource, resolved: document.documentElement.dataset.theme };
  };

  const injectSettingControl = () => {
    const contrastInput = document.querySelector('#chat-settings input[name="chat-contrast"]');
    const group = contrastInput?.closest('fieldset');
    if (!group || document.getElementById('hermit-theme-setting')) return;
    const row = document.createElement('div');
    row.id = 'hermit-theme-setting';
    row.className = 'chat-setting-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', '앱 테마');
    const info = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = '테마';
    const desc = document.createElement('small');
    desc.textContent = '어둡게, 밝게, 또는 Windows 시스템 테마를 따릅니다.';
    info.append(title, desc);

    const picker = document.createElement('div');
    picker.className = 'segmented';
    for (const [value, label] of [['dark', '어둡게'], ['light', '밝게'], ['system', '시스템']]) {
      const opt = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'hermit-theme';
      radio.value = value;
      radio.checked = currentSource === value;
      radio.onchange = () => { if (radio.checked) setTheme(value); };
      const text = document.createElement('span');
      text.textContent = label;
      opt.append(radio, text);
      picker.append(opt);
    }
    row.append(info, picker);
    group.insertBefore(row, group.querySelector('.chat-setting-row'));
  };

  // 초기 적용
  setTheme(currentSource);
  injectSettingControl();

  media?.addEventListener?.('change', event => {
    if (currentSource === 'system') applyDOM('system', resolveTheme('system', event.matches));
  });
  window.workbench?.onThemeChanged?.(state => {
    if (currentSource === 'system' && state?.resolved) applyDOM('system', state.resolved);
  });

  window.hermitTheme = {
    get: () => ({ source: currentSource, resolved: document.documentElement.dataset.theme || 'dark' }),
    set: setTheme,
    resolveTheme
  };
}
