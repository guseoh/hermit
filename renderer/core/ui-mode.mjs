// 새 화면(next)과 이전 화면(classic)을 고르는 곳 하나(설계 H장, D10). <html data-ui>에 달아 CSS와 화면 모듈이 함께 읽는다.
// 한 릴리스 동안 이전 화면을 남겨 두고, 그 뒤 classic 쪽 코드를 지운다.
export const uiModeKey = 'hermit-ui-v1';
export const uiModes = ['next', 'classic'];
export const defaultUiMode = 'next';

export function normalizeUiMode(value) {
  return uiModes.includes(value) ? value : defaultUiMode;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let mode = normalizeUiMode(localStorage.getItem(uiModeKey));
  document.documentElement.dataset.ui = mode;
  window.hermitUi = {
    key: uiModeKey,
    get: () => mode,
    isNext: () => mode === 'next',
    // 다시 읽지 않고 바꾼다: 각 화면 모듈이 hermit-ui-change를 듣고 자기 자리를 맞춘다.
    set(value) {
      const next = normalizeUiMode(value);
      localStorage.setItem(uiModeKey, next);
      if (next === mode) return mode;
      mode = next;
      document.documentElement.dataset.ui = mode;
      document.dispatchEvent(new CustomEvent('hermit-ui-change', { detail: mode }));
      return mode;
    }
  };
}
