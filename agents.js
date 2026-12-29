// 에이전트 정의 한 곳(설계 §14 4단계 'Provider Registry'). main은 require로, 렌더러는 <script>로 읽어 window.hermitAgents로 쓴다.
// 새 에이전트 CLI를 더하거나 이름을 바꿀 때 여기만 고친다. 순서는 상태바·설정에 보이는 순서다.
(function (root) {
  const list = [
    // Claude 권한 메뉴는 기본 선택이 Yes이고 거절은 (esc)다. Codex·agy는 실측 확인 전까지 승인 키를 두지 않는다.
    {
      id: 'claude', name: 'Claude Code', short: 'Claude',
      // 사용자 스킬을 읽는 자리(홈 폴더 아래). 같은 자리를 여럿이 함께 쓸 수 있다. legacy: 예전에 쓰던 자리.
      skills: Object.freeze({ dir: '.claude' }),
      approvalKeys: Object.freeze({ allow: '\r', deny: '\x1b' }),
      actions: Object.freeze({
        model: Object.freeze({ method: 'slash', command: '/model {id}', confirm: 'Set model to', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        effort: Object.freeze({ method: 'restart-resume', flag: '--effort {value}', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        permission: Object.freeze({ method: 'restart-resume', flag: '--permission-mode {value}', note: 'shift+tab 순환은 표시만', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        abort: Object.freeze({ method: 'key', key: '\x1b', label: 'Esc', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        compact: Object.freeze({ method: 'slash', command: '/compact', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        newSession: Object.freeze({ method: 'slash', command: '/clear', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        usage: Object.freeze({ method: 'ui', target: 'session-popover', note: 'CLI /usage는 보내지 않음', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) }),
        resume: Object.freeze({ method: 'flag', template: '--resume {uuid}', verified: Object.freeze({ date: '2026-12-08', cliVersion: '2' }) })
      }),
      models: Object.freeze([
        Object.freeze({ id: 'fable', label: 'Fable', desc: '최신 별칭 · 계정별 지원 확인 필요', contextWindow: null }),
        Object.freeze({ id: 'opus', label: 'Opus', desc: '깊은 추론·복잡한 설계', contextWindow: 200000 }),
        Object.freeze({ id: 'sonnet', label: 'Sonnet', desc: '일상 개발·속도와 정확도 균형', contextWindow: 200000 }),
        Object.freeze({ id: 'haiku', label: 'Haiku', desc: '빠른 응답·가벼운 작업', contextWindow: 200000 })
      ])
    },
    {
      id: 'codex', name: 'Codex', short: 'Codex',
      skills: Object.freeze({ dir: '.agents', legacy: '.codex' }),
      actions: Object.freeze({
        model: Object.freeze({ method: 'restart-resume', flag: '-m {id}', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        effort: Object.freeze({ method: 'restart-resume', flag: '-c model_reasoning_effort={value}', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        permission: Object.freeze({ method: 'restart-resume', flag: '--sandbox {value}', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        abort: Object.freeze({ method: 'key', key: '\x1b', label: 'Esc', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        compact: Object.freeze({ method: 'none', reason: 'Codex는 실행 중 대화 압축 명령이 확인되지 않았습니다', verified: null }),
        newSession: Object.freeze({ method: 'slash', command: '/new', reason: 'Codex /new는 실측 확인 전이라 실행하지 않습니다 · 다음 시작 때 새 대화를 여세요', verified: null }),
        usage: Object.freeze({ method: 'ui', target: 'session-popover', note: 'CLI /status는 보내지 않음', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        resume: Object.freeze({ method: 'subcommand', template: 'resume {uuid}', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        fork: Object.freeze({ method: 'subcommand', template: 'fork {uuid}', note: '일하는 중인 대화도 복사된다 · 원래 대화는 그대로', verified: Object.freeze({ date: '2026-12-25', cliVersion: '0' }) })
      }),
      models: Object.freeze([
        Object.freeze({ id: 'gpt-5.4', label: 'GPT-5.4', desc: '기존 모델 · 계정별 지원 확인 필요', contextWindow: null }),
        Object.freeze({ id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', desc: 'Codex 전용 코딩 모델', contextWindow: null }),
        Object.freeze({ id: 'gpt-5-mini', label: 'GPT-5 mini', desc: '가볍고 빠른 작업', contextWindow: null })
      ])
    },
    {
      id: 'agy', name: 'Antigravity', short: 'Antigravity',
      skills: Object.freeze({ dir: '.agents' }),
      actions: Object.freeze({
        model: Object.freeze({ method: 'next-start', reason: 'agy는 실행 중 모델 변경을 지원하지 않습니다 · 다음 시작 때 적용', verified: null }),
        effort: Object.freeze({ method: 'next-start', reason: 'agy는 실행 중 추론 수준 변경이 실측되지 않았습니다 · 다음 시작 때 적용', verified: null }),
        permission: Object.freeze({ method: 'next-start', reason: 'agy는 실행 중 권한 모드 변경이 실측되지 않았습니다 · 다음 시작 때 적용', verified: null }),
        abort: Object.freeze({ method: 'none', reason: 'agy 중단 키가 실측되지 않았습니다', verified: null }),
        compact: Object.freeze({ method: 'none', reason: 'agy는 대화 압축을 지원하지 않습니다', verified: null }),
        newSession: Object.freeze({ method: 'none', reason: 'agy는 실행 중 새 대화 전환이 실측되지 않았습니다', verified: null }),
        usage: Object.freeze({ method: 'ui', target: 'statusbar-quota', verified: Object.freeze({ date: '2026-12-08', cliVersion: '0' }) }),
        resume: Object.freeze({ method: 'flag', template: '--conversation {uuid}', note: '훅이 알려 준 대화 ID만 쓴다 · 없으면 새로 시작 + 인계', verified: Object.freeze({ date: '2026-12-23', cliVersion: '1' }) })
      }),
      models: Object.freeze([])
    }
  ];
  const byId = Object.fromEntries(list.map(agent => [agent.id, agent]));
  function capitalize(token) {
    return token ? token[0].toUpperCase() + token.slice(1).toLowerCase() : '';
  }

  const CLAUDE_ALIASES = new Set(['fable', 'opus', 'sonnet', 'haiku']);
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

  // 두 이름이 같은 모델인가. 별칭을 골랐으면 계열만, 버전을 골랐으면 버전까지 본다. 견줄 수 없으면 null이다(다르다고 하지 않는다).
  function sameModel(provider, wanted, seen) {
    const clean = value => String(value ?? '').trim().replace(/\s*(?:\[\s*1m\s*\]|·\s*1M)$/i, '').toLowerCase();
    const a = clean(wanted), b = clean(seen);
    if (!a || !b) return null;
    if (a === b) return true;
    if (provider !== 'claude') return displayModel(provider, a).toLowerCase() === displayModel(provider, b).toLowerCase();
    const family = value => (CLAUDE_ALIASES.has(value) ? value : inferAliasFromModel('claude', value));
    const fa = family(a), fb = family(b);
    if (!fa || !fb) return null;
    if (fa !== fb) return false;
    if (CLAUDE_ALIASES.has(a)) return true;
    return CLAUDE_ALIASES.has(b) ? null : displayClaudeModel(a).toLowerCase() === displayClaudeModel(b).toLowerCase();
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
      return capitalize(lower) + ' · 별칭';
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

  function displayClaudeChip(raw, { resolved = null } = {}) {
    const full = displayClaudeModel(raw, { compact: true, resolved });
    const first = full.replace(/\s*·.*$/, '').trim().split(/\s+/)[0];
    return first || full.slice(0, 8);
  }

  function displayCodexChip(raw) {
    const s = raw.trim().toLowerCase();
    if (/^o\d+$/i.test(s)) return s;
    const oMini = /^(o\d+)-mini$/i.exec(s);
    if (oMini) return oMini[1] + 'm';
    if (s.startsWith('gpt-')) {
      const parts = s.slice(4).split('-').filter(Boolean);
      const ver = parts[0] || '';
      const rest = parts.slice(1);
      if (!ver) return 'GPT';
      if (rest.includes('codex') && rest.includes('max')) return `${ver}c+`;
      if (rest.includes('codex')) return `${ver}c`;
      if (rest.includes('mini')) return `${ver}m`;
      if (rest.includes('nano')) return `${ver}n`;
      if (rest.includes('pro')) return `${ver}p`;
      return ver;
    }
    return s.length > 8 ? s.slice(0, 8) : s;
  }

  function displayAgyChip(raw) {
    const full = displayAgyModel(raw);
    if (!full) return '';
    const codename = /\b(Neon|Carbon|Helium|Hydrogen|Orchestrator)\b/i.exec(full);
    if (codename) return capitalize(codename[1]);
    const verMatch = /(\d+(?:\.\d+)?)\s*(pro|flash\s*lite|flash|ultra)\b/i.exec(full);
    if (verMatch) {
      const tier = verMatch[2].toLowerCase().replace(/\s+/g, '');
      const suffix = tier === 'pro' ? 'p' : tier === 'flashlite' ? 'fl' : tier === 'flash' ? 'f' : 'u';
      return verMatch[1] + suffix;
    }
    const tokens = full.split(/\s+/).filter(Boolean);
    const tail = tokens.at(-1) || full;
    return tail.length > 8 ? tail.slice(0, 8) : tail;
  }

  // A5: 모든 화면에서 모델 표시 이름을 하나로 통일한다(원래 ID는 호출부가 툴팁으로 유지).
  // chip: true일 때는 사이드바 카드에서 말줄임 없이 고정 표시할 짧은 모델 칩(Opus, 5.3c, 5.4, Neon 등)을 돌려준다.
  function displayModel(provider, raw, options = {}) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    const p = String(provider ?? '').trim().toLowerCase();
    const chip = Boolean(options?.chip);
    if (p === 'claude' || (!p && (/^claude-/i.test(s) || CLAUDE_ALIASES.has(s.toLowerCase())))) {
      return chip ? displayClaudeChip(s, options) : displayClaudeModel(s, options);
    }
    if (p === 'codex' || (!p && (/^gpt-/i.test(s) || /^o\d(?:-|$)/i.test(s)))) {
      return chip ? displayCodexChip(s) : displayCodexModel(s);
    }
    if (p === 'agy' || (!p && /^gemini(?:[-\s]|$)/i.test(s))) {
      return chip ? displayAgyChip(s) : displayAgyModel(s);
    }
    if (chip) return s.length > 8 ? s.slice(0, 8) : s;
    return s.length > 24 ? s.slice(0, 24) : s;
  }

  function displayModelChip(provider, raw, options = {}) {
    return displayModel(provider, raw, { ...(options || {}), chip: true });
  }

  const MODEL_PREFS_KEY = 'hermit-model-list-prefs-v1';
  const RECENT_MODELS_KEY = 'hermit-recent-models-v1';
  const SESSION_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const MODEL_ID_SAFE_RE = /^[A-Za-z0-9._:[\]-]{1,64}$/;

  function readStorageJson(key, fallback) {
    try {
      if (typeof localStorage === 'undefined') return fallback;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function writeStorageJson(key, value) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  function normalizeModelListPrefs(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {};
    for (const id of Object.keys(byId)) {
      const entry = src[id] && typeof src[id] === 'object' ? src[id] : {};
      const hidden = Array.isArray(entry.hidden)
        ? [...new Set(entry.hidden.map(v => String(v ?? '').trim()).filter(Boolean))]
        : [];
      const added = Array.isArray(entry.added)
        ? entry.added
          .map(item => {
            const mId = String(typeof item === 'string' ? item : item?.id ?? '').trim();
            if (!mId || !MODEL_ID_SAFE_RE.test(mId)) return null;
            const desc = typeof item === 'object' && typeof item?.desc === 'string' ? item.desc.trim().slice(0, 80) : '사용자 추가 모델';
            return { id: mId, label: displayModel(id, mId) || mId, desc };
          })
          .filter(Boolean)
          .slice(0, 20)
        : [];
      out[id] = { hidden, added };
    }
    return out;
  }

  function getModelListPrefs() {
    return normalizeModelListPrefs(readStorageJson(MODEL_PREFS_KEY, {}));
  }
  function saveModelListPrefs(next) {
    const clean = normalizeModelListPrefs(next);
    writeStorageJson(MODEL_PREFS_KEY, clean);
    return clean;
  }
  function visibleModels(provider, catalog) {
    const defaults = catalog?.length ? catalog : byId[provider]?.models ?? [];
    const prefs = getModelListPrefs()[provider] ?? { hidden: [], added: [] };
    const hiddenSet = new Set(prefs.hidden);
    const seen = new Set();
    const out = [];
    for (const m of defaults) {
      if (m.hidden || seen.has(m.id) || hiddenSet.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
    for (const m of prefs.added) {
      if (seen.has(m.id) || hiddenSet.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
    return out;
  }
  function visibleRecentModels(provider,catalog) {
    const blocked = new Set(getModelListPrefs()[provider]?.hidden ?? []);
    for (const m of catalog ?? []) if (m.hidden || m.removed) blocked.add(m.id);
    return recentCustomModels(provider).filter(id=>!blocked.has(id));
  }
  function setModelHidden(provider, modelId, hidden) {
    const prefs = getModelListPrefs();
    const entry = prefs[provider];
    if (!entry) return prefs;
    const set = new Set(entry.hidden);
    if (hidden) set.add(modelId);
    else set.delete(modelId);
    entry.hidden = [...set];
    return saveModelListPrefs(prefs);
  }
  function addCustomModel(provider, modelId, desc = '사용자 추가 모델') {
    const clean = String(modelId ?? '').trim();
    if (!byId[provider] || !MODEL_ID_SAFE_RE.test(clean)) return getModelListPrefs();
    const prefs = getModelListPrefs();
    const entry = prefs[provider];
    entry.hidden = entry.hidden.filter(v => v !== clean);
    if (!entry.added.some(m => m.id === clean) && !(byId[provider].models ?? []).some(m => m.id === clean)) {
      entry.added.push({ id: clean, label: displayModel(provider, clean) || clean, desc: String(desc ?? '').trim().slice(0, 80) || '사용자 추가 모델' });
    }
    return saveModelListPrefs(prefs);
  }
  function removeCustomModel(provider, modelId) {
    const prefs = getModelListPrefs();
    const entry = prefs[provider];
    if (!entry) return prefs;
    entry.added = entry.added.filter(m => m.id !== modelId);
    return saveModelListPrefs(prefs);
  }
  function recentCustomModels(provider) {
    const map = readStorageJson(RECENT_MODELS_KEY, {});
    const arr = Array.isArray(map?.[provider]) ? map[provider] : [];
    return arr.filter(v => typeof v === 'string' && MODEL_ID_SAFE_RE.test(v)).slice(0, 5);
  }
  function rememberCustomModel(provider, modelId) {
    const clean = String(modelId ?? '').trim();
    if (!byId[provider] || !MODEL_ID_SAFE_RE.test(clean)) return [];
    const map = readStorageJson(RECENT_MODELS_KEY, {});
    const prev = Array.isArray(map?.[provider]) ? map[provider] : [];
    const next = [clean, ...prev.filter(v => v !== clean)].slice(0, 5);
    writeStorageJson(RECENT_MODELS_KEY, { ...(map && typeof map === 'object' ? map : {}), [provider]: next });
    return next;
  }

  function contextWindowFor(provider, modelName) {
    const models = byId[provider]?.models ?? [];
    const name = String(modelName ?? '').toLowerCase();
    if (!name) return null;
    if (provider === 'claude' && /\[\s*1m\s*\]/.test(name)) return 1000000;
    for (const m of models) {
      if (name === m.id.toLowerCase() || name.includes(m.id.toLowerCase())) return m.contextWindow ?? null;
    }
    return null;
  }
  const templateOf = (id, action) => byId[id]?.actions?.[action]?.template ?? '';
  function sessionArgs(id, action, sessionId) {
    const template = templateOf(id, action);
    if (!template || !SESSION_ID_RE.test(String(sessionId ?? ''))) return [];
    return template.split(' ').map(part => part.replace('{uuid}', sessionId));
  }
  const registry = Object.freeze({
    list: Object.freeze(list.map(agent => Object.freeze(agent))),
    ids: Object.freeze(list.map(agent => agent.id)),
    // 에이전트 CLI인가(셸·사용자 정의 CLI는 아니다).
    isAgent: id => Object.prototype.hasOwnProperty.call(byId, id),
    name: id => byId[id]?.name ?? '',
    short: id => byId[id]?.short ?? '',
    approvalKeys: id => byId[id]?.approvalKeys ?? null,
    actions: id => byId[id]?.actions ?? null,
    models: id => byId[id]?.models ?? [],
    // 대화를 이어 여는 CLI 인자. 정의의 template에서 만든다(ID가 UUID가 아니거나 재개를 모르는 에이전트면 빈 배열).
    resumeArgs: (id, sessionId) => sessionArgs(id, 'resume', sessionId),
    canResume: id => Boolean(templateOf(id, 'resume')),
    // 대화를 복사해서 여는 인자. 원래 대화는 그대로 남는다.
    forkArgs: (id, sessionId) => sessionArgs(id, 'fork', sessionId),
    canFork: id => Boolean(templateOf(id, 'fork')),
    visibleModels,
    getModelListPrefs,
    saveModelListPrefs,
    normalizeModelListPrefs,
    setModelHidden,
    addCustomModel,
    removeCustomModel,
    recentCustomModels,
    visibleRecentModels,
    rememberCustomModel,
    contextWindowFor,
    displayModel,
    displayModelChip,
    isModelAlias,
    inferAliasFromModel,
    sameModel
  });
  if (typeof module === 'object' && module.exports) module.exports = registry;
  if (root) root.hermitAgents = registry;
})(typeof window !== 'undefined' ? window : globalThis);
