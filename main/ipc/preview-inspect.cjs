const { createInspector } = require('../preview-inspect.cjs');

module.exports = ({ handle, getWindow, send }) => {
  const made = new WeakMap();
  const inspector = () => {
    const contents = getWindow()?.webContents;
    if (!contents || contents.isDestroyed()) throw new Error('미리보기를 볼 창이 없습니다.');
    if (!made.has(contents)) {
      const mine = createInspector(contents, (name, value) => send('preview-log', name, value));
      made.set(contents, mine);
      // 창을 다시 불러오면 예전 미리보기는 없다.
      contents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) mine.reset(); });
    }
    return made.get(contents);
  };
  handle('preview-watch', (name, on) => inspector().watch(name, on === true));
  handle('preview-pick', name => inspector().pick(name));
  handle('preview-pick-stop', name => inspector().stop(name));
};
