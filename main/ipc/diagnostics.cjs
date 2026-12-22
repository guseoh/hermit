// 진단 파일과 앱 로그 IPC. 내용은 main/diagnostics.cjs, 로그는 main/app-log.cjs.
const fs = require('node:fs/promises');
const path = require('node:path');
const { buildReport } = require('../diagnostics.cjs');

module.exports = ({ handle, app, shell, dialog, getWindow, appLog, diagnosticState = () => ({}) }) => {
  const report = () => buildReport({
    app: { version: app.getVersion(), packaged: app.isPackaged },
    state: diagnosticState(), metrics: app.getAppMetrics(), gpu: app.getGPUFeatureStatus(),
    dataRoot: app.getPath('userData'), log: appLog.tail(), home: app.getPath('home')
  });
  handle('diagnostics-text', report);
  handle('diagnostics-save', async () => {
    const name = 'hermit-진단-' + new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-') + '.txt';
    const { canceled, filePath } = await dialog.showSaveDialog(getWindow(), {
      title: '진단 파일 저장', defaultPath: path.join(app.getPath('desktop'), name), filters: [{ name: '텍스트', extensions: ['txt'] }]
    });
    if (canceled || !filePath) return null;
    await fs.writeFile(filePath, report(), 'utf8');
    return filePath;
  });
  handle('logs-open', async () => {
    await fs.mkdir(appLog.directory, { recursive: true });
    const problem = await shell.openPath(appLog.directory);
    if (problem) throw new Error(problem);
    return true;
  });
};
