// M3/U3: 네이티브 채팅 UI IPC (chat-send, chat-abort, chat-event 스트리밍).
const path = require('node:path');
const { createChatRunner } = require('../chat-runner.cjs');
const { capabilities } = require('../agent-diagnose.cjs');
const { providerHostFor } = require('../provider-host.cjs');

module.exports = ({ handle, probe, shellExe, send, app, sessionBus, capTokens = null, statusFile = null, service = () => null, providerHost: injectedHost = null }) => {
  // T25: 외부 공급자 등록·기록(창 프로세스). 시험은 감시용 호스트를 넣을 수 있고, app이 없으면 쓰지 않는다.
  const providerHost = injectedHost ?? (app?.getPath ? providerHostFor(app) : null);
  const runner = createChatRunner({
    probe,
    shellExe,
    onUsage: row => providerHost?.usage(row),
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
    if (req?.provider && !['claude', 'codex', 'agy'].includes(req.provider) && !providerHost?.isExternal(req.provider)) throw new Error('등록되지 않은 공급자입니다: ' + String(req.provider).slice(0, 48));
    // T25: 외부 공급자는 처음 보낼 때 대상과 보낼 범위를 확인받고, 서비스가 켜져 있어도 창 프로세스에서 돈다.
    if (providerHost?.isExternal(req?.provider)) {
      if (!providerHost.allowed()) throw new Error('외부 공급자가 꺼져 있습니다. 설정 › 셸 & 에이전트 프로필 › 외부 공급자에서 켜세요(HERMIT_PROVIDER_ADAPTER=0이면 늘 꺼짐).');
      const ask = providerHost.needsConfirm(req.provider);
      if (ask) return { needsConfirm: ask };
      return runner.send({ ...req, capabilities: null, extraEnv: null });
    }
    // T22: 실행 서비스가 켜져 있으면 서비스가 채팅 실행을 가진다(창을 닫아도 턴이 끝까지 돈다). 사건은 main.cjs가 받아 넘긴다.
    const host = service();
    if (host) return host.chatSend({ ...req, capabilities: caps, extraEnv });
    return runner.send({ ...req, capabilities: caps, extraEnv });
  });
  handle('chat-abort', async chatId => {
    // 창 프로세스에서 도는 채팅(외부 공급자·서비스 꺼짐)을 먼저, 아니면 서비스.
    if (await runner.abort(chatId)) return true;
    const host = service();
    return host ? host.chatAbort(chatId) : false;
  });
  // T25 도구 승인 카드의 답. 답이 없으면 실행기가 60초 뒤 거절한다.
  handle('chat-approve', (chatId, requestId, allowed) => typeof chatId === 'string' && typeof requestId === 'string' ? runner.approve(chatId, requestId, allowed === true) : false);
  // 다시 켠 창: 서비스에서 진행 중이거나 막 끝난 채팅 목록, 그 턴의 사건 재생.
  handle('chat-live', () => service()?.chatLive().catch(() => []) ?? []);
  handle('chat-replay', chatId => typeof chatId === 'string' ? service()?.chatReplay(chatId) ?? { active: false, events: 0 } : null);
  app?.on?.('before-quit', () => runner.shutdown());
};
