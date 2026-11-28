// 로컬 프리뷰 영역 스크린샷을 캡처해 첨부 폴더에 저장하는 IPC.
const path = require('node:path');
const attachments = require('../attachments.cjs');

module.exports = ({ handle, app, getWindow }) => {
  handle('preview-capture', async rect => {
    const win = getWindow();
    if (!win || win.isDestroyed()) throw new Error('캡처할 창이 없습니다.');
    const bounds = rect && typeof rect === 'object' ? {
      x: Math.max(0, Math.round(Number(rect.x) || 0)),
      y: Math.max(0, Math.round(Number(rect.y) || 0)),
      width: Math.max(1, Math.round(Number(rect.width) || 0)),
      height: Math.max(1, Math.round(Number(rect.height) || 0))
    } : undefined;
    const image = await win.webContents.capturePage(bounds);
    const png = image.toPNG();
    if (!png || !png.length) throw new Error('프리뷰 화면을 캡처하지 못했습니다.');
    const dir = path.join(app.getPath('userData'), 'attachments');
    return attachments.saveAttachment(dir, png, 'image/png');
  });
};
