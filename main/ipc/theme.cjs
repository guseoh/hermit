// 라이트·다크·시스템 테마 연동(nativeTheme.themeSource + 타이틀바 오버레이 동기화).
const VALID = new Set(['system', 'dark', 'light']);

function getNativeTheme() {
  try {
    const electron = require('electron');
    return electron && typeof electron === 'object' ? electron.nativeTheme : null;
  } catch { return null; }
}

function applyWindowChrome(window, resolved) {
  if (!window || window.isDestroyed()) return;
  try {
    if (resolved === 'light') {
      window.setBackgroundColor('#ffffff');
      window.setTitleBarOverlay?.({ color: '#f5f5f7', symbolColor: '#18181b', height: 32 });
    } else {
      window.setBackgroundColor('#101112');
      window.setTitleBarOverlay?.({ color: '#171819', symbolColor: '#babdc0', height: 32 });
    }
  } catch { /* 테스트나 비지원 플랫폼 */ }
}

module.exports = ({ handle, getWindow, send }) => {
  const nativeTheme = getNativeTheme();
  const current = () => ({
    source: nativeTheme?.themeSource ?? 'dark',
    resolved: nativeTheme ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : 'dark'
  });

  handle('theme-get', () => current());

  handle('theme-set', source => {
    if (!VALID.has(source)) throw new Error('지원하지 않는 테마 설정입니다: ' + source);
    if (nativeTheme) nativeTheme.themeSource = source;
    const state = current();
    applyWindowChrome(getWindow(), state.resolved);
    return state;
  });

  nativeTheme?.on?.('updated', () => {
    const state = current();
    applyWindowChrome(getWindow(), state.resolved);
    send('theme-changed', state);
  });
};
