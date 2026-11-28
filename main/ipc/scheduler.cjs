// 예약·반복 작업 IPC 및 30초 주기 타이머.
const path = require('node:path');
const { createScheduler } = require('../scheduler.cjs');

module.exports = ({ handle, app, shellExe, send }) => {
  let instance = null;
  let timer = null;

  const scheduler = () => {
    if (!instance) {
      instance = createScheduler({
        file: path.join(app.getPath('userData'), 'schedules.json'),
        shellExe,
        onRun: result => send('schedule-ran', result)
      });
      timer = setInterval(() => instance.tick(), 30000);
      timer.unref?.();
    }
    return instance;
  };

  handle('scheduler-list', () => scheduler().list());
  handle('scheduler-save', job => scheduler().upsert(job));
  handle('scheduler-delete', id => scheduler().remove(id));
  handle('scheduler-run', id => scheduler().runNow(id));
};
