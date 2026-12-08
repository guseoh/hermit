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
  function capitalize(token) {
    return token ? token[0].toUpperCase() + token.slice(1).toLowerCase() : '';
  }

  const CLAUDE_ALIASES = new Set(['opus', 'sonnet', 'haiku']);
  const CODEX_TAIL_MAP = Object.freeze({
    codex: 'Codex',
    max: 'Max',
    pro: 'Pro',
    mini: 'mini',
    nano: 'nano'
  });
  const AGY_EFFORT_SUFFIX_RE = /\s*\((?:low|medium|high|very\s+high|extra\s+high|xhigh|max|minimal|낮음|중간|높음|매우\s*높음|최대)\)\s*$/i;

  function isModelAlias(provider, raw) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (!s) return false;
    if (provider === 'claude' || !provider) return CLAUDE_ALIASES.has(s);
    return false;
  }

  function inferAliasFromModel(provider, raw) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (!s) return null;
    if (provider && provider !== 'claude') return null;
    if (CLAUDE_ALIASES.has(s)) return null;
    if (!/^claude-/i.test(s) && provider !== 'claude') return null;
    for (const alias of CLAUDE_ALIASES) {
      if (new RegExp(`(?:^|[-\\s])${alias}(?:[-\\s\\[]|$)`, 'i').test(s)) return alias;
    }
    return null;
  }

  function displayClaudeModel(raw, { compact = false, resolved = null } = {}) {
    let s = raw.trim();
    let has1m = false;
    if (/\[\s*1m\s*\]$/i.test(s)) {
      has1m = true;
      s = s.replace(/\[\s*1m\s*\]$/i, '').trim();
    }
    const lower = s.toLowerCase();
    if (CLAUDE_ALIASES.has(lower)) {
      if (resolved && !CLAUDE_ALIASES.has(String(resolved).trim().toLowerCase())) {
        return displayClaudeModel(String(resolved), { compact });
      }
      return capitalize(lower) + ' · 최신';
    }
    // 이미 사람 이름 형태("Opus 5.5", "Sonnet 5.5 · 1M")로 들어온 경우 정리
    if (/^[A-Za-z]+\s+\d+(?:\.\d+)?(?:\s*·\s*1M)?$/i.test(s)) {
      return compact ? s.replace(/\s*·\s*1M$/i, '') : s;
    }
    let body = s.replace(/^claude-/i, '').replace(/-\d{8}$/, '');
    let family = '';
    let version = '';
    // 새 형식: <계열>-<주>-<부> 또는 <계열>-<주>.<부> 또는 <계열>-<주>
    let m = /^([a-z]+)-(\d+)[-.](\d+)$/i.exec(body);
    if (m) {
      family = capitalize(m[1]);
      version = `${m[2]}.${m[3]}`;
    } else if ((m = /^(\d+)[-.](\d+)-([a-z]+)$/i.exec(body))) {
      // 옛 형식: <주>-<부>-<계열> (예: claude-3-5-sonnet-20241022)
      family = capitalize(m[3]);
      version = `${m[1]}.${m[2]}`;
    } else if ((m = /^(\d+)-([a-z]+)$/i.exec(body))) {
      // 옛 형식: <주>-<계열> (예: claude-3-haiku-20240307)
      family = capitalize(m[2]);
      version = m[1];
    } else if ((m = /^([a-z]+)-(\d+)$/i.exec(body))) {
      family = capitalize(m[1]);
      version = m[2];
    }
    if (family) {
      const base = version ? `${family} ${version}` : family;
      return has1m && !compact ? `${base} · 1M` : base;
    }
    return raw.length > 24 ? raw.slice(0, 24) : raw;
  }

  function displayCodexModel(raw) {
    const s = raw.trim();
    if (/^o\d(?:[-a-z0-9.]*)?$/i.test(s)) return s.length > 24 ? s.slice(0, 24) : s;
    if (/^gpt-/i.test(s)) {
      const parts = s.slice(4).split('-').filter(Boolean);
      if (!parts.length) return 'GPT';
      const version = parts[0];
      const tail = parts.slice(1).map(tok => CODEX_TAIL_MAP[tok.toLowerCase()] ?? tok);
      return `GPT-${version}` + (tail.length ? ' ' + tail.join(' ') : '');
    }
    return s.length > 24 ? s.slice(0, 24) : s;
  }

  function displayAgyModel(raw) {
    const s = raw.trim().replace(AGY_EFFORT_SUFFIX_RE, '').trim();
    if (!s) return '';
    if (s.includes('-') && !s.includes(' ')) {
      return s.split('-').filter(Boolean).map(tok => (/^\d+(?:\.\d+)*$/.test(tok) ? tok : capitalize(tok))).join(' ');
    }
    return s.length > 24 ? s.slice(0, 24) : s;
  }

  // A5: 모든 화면에서 모델 표시 이름을 하나로 통일한다(원래 ID는 호출부가 툴팁으로 유지).
  function displayModel(provider, raw, options = {}) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    const p = String(provider ?? '').trim().toLowerCase();
    if (p === 'claude' || (!p && (/^claude-/i.test(s) || CLAUDE_ALIASES.has(s.toLowerCase())))) {
      return displayClaudeModel(s, options);
    }
    if (p === 'codex' || (!p && (/^gpt-/i.test(s) || /^o\d(?:-|$)/i.test(s)))) {
      return displayCodexModel(s);
    }
    if (p === 'agy' || (!p && /^gemini(?:[-\s]|$)/i.test(s))) {
      return displayAgyModel(s);
    }
    return s.length > 24 ? s.slice(0, 24) : s;
  }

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
    contextWindowFor,
    displayModel,
    isModelAlias,
    inferAliasFromModel
  });
  if (typeof module === 'object' && module.exports) module.exports = registry;
  if (root) root.hermitAgents = registry;
})(typeof window !== 'undefined' ? window : globalThis);
