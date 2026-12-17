// Phase 5 프리셋 공유(F21): 파이프라인 프리셋·역할, 저장된 터미널 배치, 터미널 프로필을 JSON 파일 하나로 내보내고 가져온다.
// 내용을 만들고 검사하는 일은 렌더러(renderer/core/preset-bundle.mjs)가 한다. 여기서는 파일을 고르고 읽고 쓰기만 한다.
const fs = require('node:fs/promises');
const path = require('node:path');

const maxBytes = 1024 * 1024;
const filters = [{ name: 'Hermit 프리셋', extensions: ['json'] }];
// 테마 묶음(꾸미기 분석 C7, renderer/core/theme-bundle.mjs)도 같은 방식으로 파일을 고르고 읽고 쓴다.
const themeFilters = [{ name: 'Hermit 테마', extensions: ['json'] }];
const themeMaxBytes = 256 * 1024;

module.exports = ({ handle, app, dialog, getWindow }) => {
  handle('preset-export', async text => {
    if (typeof text !== 'string' || Buffer.byteLength(text) > maxBytes) throw new Error('프리셋 묶음은 1MB까지 내보낼 수 있습니다.');
    const stamp = new Date().toISOString().slice(0, 10);
    const { filePath, canceled } = await dialog.showSaveDialog(getWindow(), {
      defaultPath: path.join(app.getPath('documents'), `hermit-presets-${stamp}.json`), filters
    });
    if (canceled || !filePath) return null;
    await fs.writeFile(filePath, text, 'utf8');
    return { file: filePath };
  });
  handle('preset-import', async () => {
    const { filePaths, canceled } = await dialog.showOpenDialog(getWindow(), { properties: ['openFile'], filters });
    if (canceled || !filePaths[0]) return null;
    const stat = await fs.stat(filePaths[0]);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('1MB 이하의 프리셋 JSON 파일을 고르세요.');
    return { file: filePaths[0], text: await fs.readFile(filePaths[0], 'utf8') };
  });
  handle('theme-export', async (text, name) => {
    if (typeof text !== 'string' || Buffer.byteLength(text) > themeMaxBytes) throw new Error('테마 묶음은 256KB까지 내보낼 수 있습니다.');
    // 파일 이름에는 영문·숫자만 남긴다(한글 이름이면 날짜).
    const slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || new Date().toISOString().slice(0, 10);
    const { filePath, canceled } = await dialog.showSaveDialog(getWindow(), {
      defaultPath: path.join(app.getPath('documents'), `hermit-theme-${slug}.json`), filters: themeFilters
    });
    if (canceled || !filePath) return null;
    await fs.writeFile(filePath, text, 'utf8');
    return { file: filePath };
  });
  handle('theme-import', async () => {
    const { filePaths, canceled } = await dialog.showOpenDialog(getWindow(), { properties: ['openFile'], filters: themeFilters });
    if (canceled || !filePaths[0]) return null;
    const stat = await fs.stat(filePaths[0]);
    if (!stat.isFile() || stat.size > themeMaxBytes) throw new Error('256KB 이하의 테마 JSON 파일을 고르세요.');
    return { file: filePaths[0], text: await fs.readFile(filePaths[0], 'utf8') };
  });
};
