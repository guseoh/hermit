// U6-C: 능력 토큰(F9, docs/design/u5-u7-design.md §6.3).
// 리드 대화마다 그 대화가 띄운 스레드 패인만 다룰 수 있는 토큰. 메모리에만 두고(앱을 끄면 사라짐) 파일에 쓰지 않는다.
// 토큰은 리드의 'CLI로 스레드를 다룸'(D4, 기본 끔)을 켰을 때만 발급하고, 리드 채팅 프로세스 env HERMIT_CAP으로만 건넨다.
const { randomBytes, timingSafeEqual } = require('node:crypto');

const CONVERSATION_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const PANE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const RUN_RE = /^pipe-[\w-]{1,60}$/;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const NODE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
// spawn은 -Parent(임시 노드)만, agent-start는 -Run·-Node가 그 패인의 노드와 맞을 때만(status-pipe가 본다).
const CAP_OPS = Object.freeze(['status', 'wait', 'tail', 'prompt', 'send-keys', 'spawn', 'agent-start']);

function createCapTokens({ random = randomBytes } = {}) {
  const byConversation = new Map(); // conversationId -> { conversationId, token, panes:Set, nodes:Map<pane,{runId,nodeId}>, runIds:Set, ops:Set }

  function record(conversationId) {
    if (!CONVERSATION_RE.test(String(conversationId ?? ''))) return null;
    let entry = byConversation.get(conversationId);
    if (!entry) {
      entry = { conversationId, token: null, panes: new Set(), nodes: new Map(), runIds: new Set(), ops: new Set(CAP_OPS) };
      byConversation.set(conversationId, entry);
    }
    return entry;
  }

  // 대화의 토큰(없으면 만든다). 같은 대화는 같은 토큰을 다시 쓴다.
  function issue(conversationId) {
    const entry = record(conversationId);
    if (!entry) return null;
    entry.token ??= random(32).toString('hex');
    return entry.token;
  }

  // 토큰만 거둔다(패인 기록은 남겨 다시 켜면 이어 쓴다).
  function revoke(conversationId) {
    const entry = byConversation.get(conversationId);
    if (entry) entry.token = null;
  }

  // 대화 탭을 닫았다: 기록째 지운다.
  function forget(conversationId) { byConversation.delete(conversationId); }

  function addPane(conversationId, paneId, runId = null, nodeId = null) {
    const entry = record(conversationId);
    if (!entry || !PANE_RE.test(String(paneId ?? ''))) return false;
    entry.panes.add(paneId);
    if (RUN_RE.test(String(runId ?? ''))) {
      entry.runIds.add(runId);
      if (NODE_RE.test(String(nodeId ?? ''))) entry.nodes.set(paneId, { runId, nodeId });
    }
    return true;
  }

  function removePane(paneId) {
    for (const entry of byConversation.values()) { entry.panes.delete(paneId); entry.nodes.delete(paneId); }
  }

  // 토큰으로 찾는다(상수 시간 비교). 없으면 null.
  function lookup(token) {
    const given = String(token ?? '');
    if (!TOKEN_RE.test(given)) return null;
    const a = Buffer.from(given);
    for (const entry of byConversation.values()) {
      if (!entry.token) continue;
      const b = Buffer.from(entry.token);
      if (a.length === b.length && timingSafeEqual(a, b)) return entry;
    }
    return null;
  }

  function clear() { byConversation.clear(); }

  return { issue, revoke, forget, addPane, removePane, lookup, clear, size: () => byConversation.size };
}

module.exports = { createCapTokens, CAP_OPS };
