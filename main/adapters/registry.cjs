// 공통 AgentAdapter 레지스트리: Codex · Claude Code · Google Antigravity(agy)를 같은 세션 규격으로 통합한다.
// 각 어댑터의 connect()는 { session, payload }를 돌려주며, session은 항상
// sendTurn / stopTurn / resolve / close / provider / threadId / turnId / sending / approvals를 갖춘다.
const path = require('node:path');
const ClaudeSession = require('../../claude.cjs');
const claudeHistory = require('../claude-history-sync.cjs');
const { claudeAuthStatus } = require('../../agent.cjs');
const { AntigravitySession, probeModels: probeAgyModels, loadAgyHistory } = require('./antigravity.cjs');

const PROVIDERS = [
  { id: 'codex', name: 'Codex', short: 'Codex', missing: 'Codex CLI를 찾지 못했습니다.' },
  { id: 'claude', name: 'Claude Code', short: 'Claude', missing: 'Claude Code CLI를 찾지 못했습니다.' },
  { id: 'agy', name: 'Antigravity', short: 'Antigravity', missing: 'Antigravity(agy) CLI를 찾지 못했습니다.' }
];

const byId = new Map(PROVIDERS.map(entry => [entry.id, entry]));

function isProvider(provider) {
  return byId.has(provider);
}

function listProviders() {
  return PROVIDERS.map(entry => ({ ...entry }));
}

function getProviderMeta(provider) {
  const meta = byId.get(provider);
  if (!meta) throw new Error('지원하지 않는 에이전트입니다: ' + provider);
  return meta;
}

// 공용 CodexSession에 sendTurn/stopTurn 인터페이스를 붙여 Claude·Antigravity와 같은 방식으로 다룬다.
function attachCodexMethods(session) {
  session.provider = 'codex';
  session.sendTurn = async (text, clientUserMessageId, { model, effort, images = [] } = {}) => {
    session.sending = true;
    try {
      const { turn } = await session.request('turn/start', {
        threadId: session.threadId,
        clientUserMessageId,
        input: [{ type: 'text', text, text_elements: [] }, ...images.map(image => ({ type: 'localImage', path: image.path }))],
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {})
      });
      if (session.completedTurn !== turn.id) session.turnId = turn.id;
      return turn.id;
    } finally {
      session.sending = false;
    }
  };
  session.stopTurn = () => {
    if (session.turnId) return session.request('turn/interrupt', { threadId: session.threadId, turnId: session.turnId });
  };
  return session;
}

function attachClaudeMethods(session) {
  session.provider = 'claude';
  session.sendTurn = (text, clientUserMessageId, options = {}) => {
    if (session.loggedIn === false) throw new Error('Claude Code에 먼저 로그인하세요.');
    return session.send(text, clientUserMessageId, options);
  };
  session.stopTurn = () => session.stop();
  return session;
}

async function connectAdapter({
  provider = 'codex',
  id,
  cwd,
  threadId,
  installed,
  emit,
  userData,
  codexHost,
  onCodexExecutable,
  setSession,
  isAlive
}) {
  const meta = getProviderMeta(provider);
  if (!installed) throw new Error(meta.missing);

  if (provider === 'claude') {
    if (!/\.exe$/i.test(installed.file)) throw new Error('채팅 연동에는 Claude Code 네이티브 Windows 설치가 필요합니다.');
    const historyFile = claudeHistory.historyPath(path.join(userData, 'claude-history'), id);
    const history = await claudeHistory.syncHistory(historyFile, cwd);
    const loggedIn = await claudeAuthStatus(installed.file, cwd).catch(() => null);
    if (!isAlive()) throw new Error('The task was closed.');
    const session = attachClaudeMethods(new ClaudeSession(installed.file, cwd, historyFile, history, emit));
    session.loggedIn = loggedIn;
    setSession(session);
    const catalog = loggedIn === true ? await ClaudeSession.probeModels(installed.file, cwd).catch(() => null) : null;
    if (!isAlive(session)) throw new Error('The task was closed.');
    return { session, payload: { threadId: session.threadId, turns: [history], loggedIn, catalog } };
  }

  if (provider === 'agy') {
    const historyFile = claudeHistory.historyPath(path.join(userData, 'agy-history'), id);
    const history = loadAgyHistory(historyFile);
    if (threadId && !history.sessionId) history.sessionId = threadId;
    if (!isAlive()) throw new Error('The task was closed.');
    const session = new AntigravitySession(installed.file, cwd, historyFile, history, emit);
    setSession(session);
    const catalog = await probeAgyModels(installed.file, cwd).catch(() => ({ models: [], defaultModel: null }));
    if (!isAlive(session)) throw new Error('The task was closed.');
    return {
      session,
      payload: {
        threadId: session.threadId,
        turns: [history],
        models: catalog.models,
        model: catalog.defaultModel?.id
      }
    };
  }

  // Codex (default)
  onCodexExecutable?.(installed.file);
  if (!isAlive()) throw new Error('The task was closed.');
  const session = attachCodexMethods(await codexHost.open(id, emit));
  if (!isAlive()) throw new Error('The task was closed.');
  setSession(session);
  const result = threadId
    ? await session.request('thread/resume', { threadId, cwd, excludeTurns: true })
    : await session.request('thread/start', { cwd });
  session.bind(result.thread.id, cwd);
  const turns = threadId
    ? (await session.request('thread/turns/list', { threadId: session.threadId, limit: 30, sortDirection: 'desc', itemsView: 'full' })).data.reverse()
    : [];
  const models = await session.request('model/list', {}).then(page => page.data.filter(model => !model.hidden).map(model => ({
    id: model.model,
    name: model.displayName || model.model,
    isDefault: model.isDefault,
    efforts: model.supportedReasoningEfforts.map(option => option.reasoningEffort),
    defaultEffort: model.defaultReasoningEffort
  })), () => []);
  return {
    session,
    payload: { threadId: session.threadId, model: result.model, effort: result.reasoningEffort, models, turns }
  };
}

module.exports = { isProvider, listProviders, getProviderMeta, connectAdapter, attachCodexMethods, attachClaudeMethods };
