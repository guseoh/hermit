// 라이트·다크·시스템 테마 연동(nativeTheme.themeSource + 타이틀바 오버레이 동기화) + user.css / 배경 이미지 IPC.
const fs = require('node:fs');
const path = require('node:path');

const VALID = new Set(['system', 'dark', 'light']);
const USER_CSS_MAX_BYTES = 64 * 1024;
const BG_MAX_BYTES = 8 * 1024 * 1024;
const BG_NAME_RE = /^[a-z0-9._-]{1,80}\.(png|jpe?g|webp|gif)$/i;
const MIME_BY_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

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

module.exports = ({ handle, app, dialog, shell, getWindow, send }) => {
  const nativeTheme = getNativeTheme();
  const userDataDir = () => (typeof app?.getPath === 'function' ? app.getPath('userData') : null);
  const userCssFile = () => { const d = userDataDir(); return d ? path.join(d, 'user.css') : null; };
  const bgDir = () => { const d = userDataDir(); return d ? path.join(d, 'backgrounds') : null; };
  const safeMode = () => process.argv.includes('--no-user-css');

  const current = () => ({
    source: nativeTheme?.themeSource ?? 'dark',
    resolved: nativeTheme ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : 'dark'
  });

  handle('theme-get', () => current());
  const cliThemes = require('../cli-themes.cjs').createCliThemes();
  handle('theme:readCli', cliThemes.read);
  handle('theme:saveCli', cliThemes.save);
  const studio = require('../status-studio.cjs').createStudio(path.join(userDataDir() || '.', 'cli-status'));
  if (userDataDir()) {
    try { studio.initialize(); } catch (error) { console.warn('CLI 상태줄 초기화 실패', error.message); }
  }
  handle('theme:readStatus', studio.read);
  handle('theme:saveStatus', studio.save);

  handle('theme-set', source => {
    if (!VALID.has(source)) throw new Error('지원하지 않는 테마 설정입니다: ' + source);
    if (nativeTheme) nativeTheme.themeSource = source;
    const state = current();
    applyWindowChrome(getWindow(), state.resolved);
    return state;
  });

  handle('theme:readUserCss', () => {
    const file = userCssFile();
    if (!file) return { text: '', path: '', safeMode: safeMode() };
    try {
      const buf = fs.readFileSync(file);
      return { text: buf.subarray(0, USER_CSS_MAX_BYTES).toString('utf8'), path: file, safeMode: safeMode() };
    } catch {
      return { text: '', path: file, safeMode: safeMode() };
    }
  });

  handle('theme:writeUserCss', text => {
    const file = userCssFile();
    if (!file) throw new Error('userData 경로를 찾을 수 없습니다.');
    const buf = Buffer.from(String(text ?? ''), 'utf8');
    const capped = buf.length > USER_CSS_MAX_BYTES ? buf.subarray(0, USER_CSS_MAX_BYTES) : buf;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, capped);
    fs.renameSync(tmp, file);
    return { ok: true, bytes: capped.length, truncated: buf.length > USER_CSS_MAX_BYTES, path: file };
  });

  handle('theme:openUserCssDir', () => {
    const file = userCssFile();
    if (!file) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && shell?.showItemInFolder) shell.showItemInFolder(file);
    else shell?.openPath?.(path.dirname(file));
    return true;
  });

  handle('theme:pickBackground', async () => {
    const dir = bgDir();
    if (!dir || !dialog?.showOpenDialog) return null;
    const win = getWindow?.();
    const res = await dialog.showOpenDialog(win ?? undefined, {
      title: '배경 이미지 선택',
      properties: ['openFile'],
      filters: [{ name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
    });
    if (res.canceled || !res.filePaths?.[0]) return null;
    const src = res.filePaths[0];
    const ext = path.extname(src).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (!mime) throw new Error('지원하지 않는 이미지 형식입니다.');
    const data = fs.readFileSync(src);
    if (data.length > BG_MAX_BYTES) throw new Error('배경 이미지는 8MB 이하만 사용할 수 있습니다.');
    fs.mkdirSync(dir, { recursive: true });
    const name = `bg-${Date.now()}${ext}`;
    fs.writeFileSync(path.join(dir, name), data);
    return { name, dataUrl: `data:${mime};base64,${data.toString('base64')}` };
  });

  handle('theme:readBackground', name => {
    const dir = bgDir();
    if (!dir || typeof name !== 'string' || !BG_NAME_RE.test(name)) return null;
    const ext = path.extname(name).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (!mime) return null;
    try {
      const target = path.join(dir, name);
      if (path.dirname(path.resolve(target)) !== path.resolve(dir)) return null;
      const data = fs.readFileSync(target);
      if (data.length > BG_MAX_BYTES) return null;
      return { name, dataUrl: `data:${mime};base64,${data.toString('base64')}` };
    } catch { return null; }
  });

  handle('theme:clearBackground', name => {
    const dir = bgDir();
    if (!dir || typeof name !== 'string' || !BG_NAME_RE.test(name)) return false;
    try {
      const target = path.join(dir, name);
      if (path.dirname(path.resolve(target)) !== path.resolve(dir)) return false;
      fs.rmSync(target, { force: true });
      return true;
    } catch { return false; }
  });

  nativeTheme?.on?.('updated', () => {
    const state = current();
    applyWindowChrome(getWindow(), state.resolved);
    send('theme-changed', state);
  });
};
