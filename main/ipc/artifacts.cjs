// Phase 5 리뷰 산출물(main/artifacts.cjs): 검증 로그·미리보기 캡처를 작업별로 보존하고 다시 연다.
const path = require('node:path');
const { createArtifactStore } = require('../artifacts.cjs');

module.exports = ({ handle, app, shell }) => {
  let store = null;
  const get = () => store ??= createArtifactStore({
    directory: path.join(app.getPath('userData'), 'artifacts'),
    attachments: path.join(app.getPath('userData'), 'attachments')
  });
  handle('artifact-save', entry => get().add(entry));
  handle('artifact-list', taskId => get().list(taskId));
  handle('artifact-read', id => get().read(id));
  handle('artifact-remove', id => get().remove(id));
  handle('artifact-open', async id => {
    const failure = await shell.openPath(get().file(id));
    if (failure) throw new Error(failure);
    return true;
  });
};
