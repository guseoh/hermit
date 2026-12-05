// 창 크롬(타이틀바 오버레이 색상, 배경색, Windows 11 Mica/Acrylic 재질) 및 내장 프롬프트 테마 동기화 IPC.
const HEX = /^#[0-9a-f]{6}$/i;
const MATERIALS = new Set(['none', 'mica', 'acrylic']);
const PROMPT_THEMES = new Set(['hermit', 'powerline', 'compact', 'profile']);

let currentPromptTheme = 'hermit';

function getPromptTheme() {
  return currentPromptTheme;
}

function register({ handle, getWindow }) {
  handle('window-chrome-set', payload => {
    if (!payload || typeof payload !== 'object') return false;
    const win = getWindow?.();
    if (!win || win.isDestroyed()) return false;
    try {
      if (typeof payload.background === 'string' && HEX.test(payload.background)) {
        win.setBackgroundColor(payload.background);
      }
      const overlay = {};
      if (typeof payload.titleBarColor === 'string' && HEX.test(payload.titleBarColor)) overlay.color = payload.titleBarColor;
      if (typeof payload.symbolColor === 'string' && HEX.test(payload.symbolColor)) overlay.symbolColor = payload.symbolColor;
      if (Number.isInteger(payload.height) && payload.height >= 24 && payload.height <= 48) overlay.height = payload.height;
      if (Object.keys(overlay).length) win.setTitleBarOverlay?.(overlay);
      if (process.platform === 'win32' && typeof payload.material === 'string' && MATERIALS.has(payload.material)) {
        win.setBackgroundMaterial?.(payload.material);
      }
      return true;
    } catch {
      return false;
    }
  });

  handle('prompt-theme-set', theme => {
    currentPromptTheme = PROMPT_THEMES.has(theme) ? theme : 'hermit';
    return currentPromptTheme;
  });
}

register.getPromptTheme = getPromptTheme;
module.exports = register;
