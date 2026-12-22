// 창 크롬(타이틀바 오버레이 색상, 배경색, Windows 11 Mica/Acrylic 재질) 및 내장 프롬프트 테마 동기화 IPC.
const HEX = /^#[0-9a-f]{6}$/i;
const MATERIALS = new Set(['none', 'mica', 'acrylic']);
const PROMPT_THEMES = new Set(['sora', 'hermit', 'powerline', 'compact', 'starship-rich', 'profile']);

let currentPromptTheme = 'sora';
// '소라' 프롬프트 색: 렌더러의 색 세트 강조색 두 단(#rrggbb). 새 터미널의 HERMIT_PROMPT_ACCENT로 넘긴다.
let currentPromptAccent = '';
let currentAppTheme = 'dark';
let currentScheme = 'auto';
// 새 터미널의 Claude·Codex 휠: 'hermit'(칸마다 약 3줄로 맞춤) | 'cli'(각 CLI 설정 그대로). 터미널 설정 agentWheel.
let currentAgentWheel = 'hermit';

function getPromptTheme() {
  return currentPromptTheme;
}
function getAppTheme() {
  return currentAppTheme;
}
function getScheme() {
  return currentScheme;
}
function getAgentWheel() {
  return currentAgentWheel;
}

// '#b69cff', '#f0a6ca' → '182;156;255|240;166;202' (prompt.ps1이 truecolor 이스케이프로 쓴다). 형식이 틀리면 빈 문자열.
function promptAccentValue(accent) {
  const list = Array.isArray(accent) ? accent : [];
  if (list.length < 2 || !list.slice(0, 2).every(c => HEX.test(String(c)))) return '';
  return list.slice(0, 2).map(c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(';')).join('|');
}

function getPromptAccent() {
  return currentPromptAccent;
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
      // 맨 위 줄 높이(UI 밀도 32/36/44px × 화면 배율 85~125%).
      if (Number.isInteger(payload.height) && payload.height >= 24 && payload.height <= 64) overlay.height = payload.height;
      if (Object.keys(overlay).length) win.setTitleBarOverlay?.(overlay);
      if (process.platform === 'win32' && typeof payload.material === 'string' && MATERIALS.has(payload.material)) {
        win.setBackgroundMaterial?.(payload.material);
      }
      return true;
    } catch {
      return false;
    }
  });

  handle('prompt-theme-set', (theme, accent, meta) => {
    currentPromptTheme = PROMPT_THEMES.has(theme) ? theme : 'sora';
    currentPromptAccent = promptAccentValue(accent);
    if (meta && typeof meta === 'object') {
      if (meta.appTheme === 'light' || meta.appTheme === 'dark') currentAppTheme = meta.appTheme;
      if (typeof meta.scheme === 'string' && /^[a-z0-9_-]{1,40}$/i.test(meta.scheme)) currentScheme = meta.scheme;
      if (meta.agentWheel === 'hermit' || meta.agentWheel === 'cli') currentAgentWheel = meta.agentWheel;
    }
    return currentPromptTheme;
  });
}

register.getPromptTheme = getPromptTheme;
register.getPromptAccent = getPromptAccent;
register.getAppTheme = getAppTheme;
register.getScheme = getScheme;
register.getAgentWheel = getAgentWheel;
register.promptAccentValue = promptAccentValue;
module.exports = register;
