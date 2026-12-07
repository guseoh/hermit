// M3/U3: 네이티브 채팅 UI IPC (chat-send, chat-abort, chat-event 스트리밍).
const path = require('node:path');
const { createChatRunner } = require('../chat-runner.cjs');
const { capabilities } = require('../agent-diagnose.cjs');

module.exports = ({ handle, probe, shellExe, send, app, sessionBus }) => {
  const runner = createChatRunner({
    probe,
    shellExe,
    sendEvent: payload => {
      send('chat-event', payload);
      if (payload?.type === 'done' && payload.chatId) sessionBus?.emit('refresh', payload.chatId);
    }
  });
  const capCacheFile = () => (app?.getPath ? path.join(app.getPath('userData'), 'agent-capabilities.json') : null);

  handle('chat-send', async req => {
    let caps = null;
    if (req?.provider && ['claude', 'codex'].includes(req.provider)) {
      caps = await capabilities(req.provider, {
        probe, shellExe, home: app?.getPath?.('home'), cacheFile: capCacheFile()
      }).catch(() => null);
    }
    return runner.send({ ...req, capabilities: caps });
  });
  handle('chat-abort', chatId => runner.abort(chatId));
  app?.on?.('before-quit', () => runner.shutdown());
};
