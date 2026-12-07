// M3: 네이티브 채팅 UI IPC (chat-send, chat-abort, chat-event 스트리밍).
const { createChatRunner } = require('../chat-runner.cjs');

module.exports = ({ handle, probe, shellExe, send, app, sessionBus }) => {
  const runner = createChatRunner({
    probe,
    shellExe,
    sendEvent: payload => {
      send('chat-event', payload);
      if (payload?.type === 'done' && payload.chatId) sessionBus?.emit('refresh', payload.chatId);
    }
  });

  handle('chat-send', req => runner.send(req));
  handle('chat-abort', chatId => runner.abort(chatId));
  app?.on?.('before-quit', () => runner.shutdown());
};
