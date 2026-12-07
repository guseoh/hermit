// M3/U3: 네이티브 채팅 UI IPC (chat-send, chat-abort, chat-event 스트리밍).
const path = require('node:path');
const { createChatRunner } = require('../chat-runner.cjs');
const { capabilities } = require('../agent-diagnose.cjs');

module.exports = ({ handle, probe, shellExe, send, app, sessionBus, capTokens = null, statusFile = null }) => {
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
    // U6-C: 리드가 'CLI로 스레드를 다룸'을 켰을 때만 그 대화의 능력 토큰을 env로 준다(스레드 터미널에는 주지 않는다).
    let extraEnv = null;
    if (capTokens && req?.lead && typeof req.lead === 'object') {
      if (req.lead.cliControl === true) {
        const token = capTokens.issue(req.chatId);
        const file = statusFile?.();
        if (token) extraEnv = { HERMIT_CAP: token, ...(file ? { HERMIT_STATUS_FILE: file } : {}) };
      } else capTokens.revoke(req.chatId);
    }
    return runner.send({ ...req, capabilities: caps, extraEnv });
  });
  handle('chat-abort', chatId => runner.abort(chatId));
  app?.on?.('before-quit', () => runner.shutdown());
};
