// 에이전트 정의 한 곳(설계 §14 4단계 'Provider Registry'). main은 require로, 렌더러는 <script>로 읽어 window.hermitAgents로 쓴다.
// 새 에이전트 CLI를 더하거나 이름을 바꿀 때 여기만 고친다. 순서는 상태바·설정에 보이는 순서다.
(function (root) {
  const list = [
    { id: 'claude', name: 'Claude Code', short: 'Claude' },
    { id: 'codex', name: 'Codex', short: 'Codex' },
    { id: 'agy', name: 'Antigravity', short: 'Antigravity' }
  ];
  const byId = Object.fromEntries(list.map(agent => [agent.id, agent]));
  const registry = Object.freeze({
    list: Object.freeze(list.map(agent => Object.freeze(agent))),
    ids: Object.freeze(list.map(agent => agent.id)),
    // 에이전트 CLI인가(셸·사용자 정의 CLI는 아니다).
    isAgent: id => Object.prototype.hasOwnProperty.call(byId, id),
    name: id => byId[id]?.name ?? '',
    short: id => byId[id]?.short ?? ''
  });
  if (typeof module === 'object' && module.exports) module.exports = registry;
  if (root) root.hermitAgents = registry;
})(typeof window !== 'undefined' ? window : globalThis);
