// 에이전트 정의 한 곳(설계 §14 4단계 'Provider Registry'). main은 require로, 렌더러는 <script>로 읽어 window.hermitAgents로 쓴다.
// 새 에이전트 CLI를 더하거나 이름을 바꿀 때 여기만 고친다. 순서는 상태바·설정에 보이는 순서다.
(function (root) {
  const list = [
    // Claude 권한 메뉴는 기본 선택이 Yes이고 거절은 (esc)다. Codex·agy는 실측 확인 전까지 승인 키를 두지 않는다.
    {
      id: 'claude', name: 'Claude Code', short: 'Claude',
      approvalKeys: Object.freeze({ allow: '\r', deny: '\x1b' }),
      models: Object.freeze([
        Object.freeze({ id: 'opus', label: 'Opus', desc: '깊은 추론·복잡한 설계', contextWindow: 200000 }),
        Object.freeze({ id: 'sonnet', label: 'Sonnet', desc: '일상 개발·속도와 정확도 균형', contextWindow: 200000 }),
        Object.freeze({ id: 'haiku', label: 'Haiku', desc: '빠른 응답·가벼운 작업', contextWindow: 200000 })
      ])
    },
    {
      id: 'codex', name: 'Codex', short: 'Codex',
      models: Object.freeze([
        Object.freeze({ id: 'gpt-5.4', label: 'GPT-5.4', desc: '최신 범용·코딩 모델', contextWindow: null }),
        Object.freeze({ id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', desc: 'Codex 전용 코딩 모델', contextWindow: null }),
        Object.freeze({ id: 'gpt-5-mini', label: 'GPT-5 mini', desc: '가볍고 빠른 작업', contextWindow: null })
      ])
    },
    { id: 'agy', name: 'Antigravity', short: 'Antigravity', models: Object.freeze([]) }
  ];
  const byId = Object.fromEntries(list.map(agent => [agent.id, agent]));
  function contextWindowFor(provider, modelName) {
    const models = byId[provider]?.models ?? [];
    const name = String(modelName ?? '').toLowerCase();
    if (!name) return null;
    for (const m of models) {
      if (name === m.id.toLowerCase() || name.includes(m.id.toLowerCase())) return m.contextWindow ?? null;
    }
    return null;
  }
  const registry = Object.freeze({
    list: Object.freeze(list.map(agent => Object.freeze(agent))),
    ids: Object.freeze(list.map(agent => agent.id)),
    // 에이전트 CLI인가(셸·사용자 정의 CLI는 아니다).
    isAgent: id => Object.prototype.hasOwnProperty.call(byId, id),
    name: id => byId[id]?.name ?? '',
    short: id => byId[id]?.short ?? '',
    approvalKeys: id => byId[id]?.approvalKeys ?? null,
    models: id => byId[id]?.models ?? [],
    contextWindowFor
  });
  if (typeof module === 'object' && module.exports) module.exports = registry;
  if (root) root.hermitAgents = registry;
})(typeof window !== 'undefined' ? window : globalThis);
