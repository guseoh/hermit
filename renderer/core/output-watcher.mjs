// Phase C: 터미널 출력 패턴 감지 워처(hermit-watchers-v1).
// 정규식 규칙이 터미널 출력과 일치하면(비활성 탭·창일 때 우선) 토스트 및 Windows 알림을 띄운다.
// 순수 로직(normalizeWatchers, matchWatchers)은 DOM 없이 node --test로 검증한다.
export const storageKey = 'hermit-watchers-v1';

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export const defaultWatchers = Object.freeze([
  { id: 'build-fail', name: '치명적 오류 감지', pattern: '(?:FATAL|EADDRINUSE|UnhandledPromiseRejection)', enabled: false, notify: true },
  { id: 'server-ready', name: '서버 준비 완료', pattern: '(?:ready in \\d+|listening on (?:http|port))', enabled: false, notify: false }
]);

export function normalizeWatchers(raw) {
  if (!Array.isArray(raw)) return defaultWatchers.map(w => ({ ...w }));
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim().slice(0, 40) || ('w-' + out.length);
    if (seen.has(id)) continue;
    const pattern = String(item.pattern ?? '').trim().slice(0, 200);
    if (!pattern) continue;
    try { new RegExp(pattern, 'i'); } catch { continue; }
    seen.add(id);
    out.push({
      id,
      name: String(item.name || pattern).trim().slice(0, 60),
      pattern,
      enabled: Boolean(item.enabled),
      notify: Boolean(item.notify)
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function matchWatchers(watchers, chunk) {
  if (!Array.isArray(watchers) || !chunk) return [];
  const clean = String(chunk).replace(ANSI_RE, '');
  if (!clean.trim()) return [];
  const hits = [];
  for (const rule of watchers) {
    if (!rule?.enabled || !rule.pattern) continue;
    try {
      const re = new RegExp(rule.pattern, 'i');
      const m = clean.match(re);
      if (m) hits.push({ rule, match: m[0].slice(0, 100) });
    } catch {}
  }
  return hits;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let rules;
  try {
    const stored = localStorage.getItem(storageKey);
    rules = stored ? normalizeWatchers(JSON.parse(stored)) : defaultWatchers.map(w => ({ ...w }));
  } catch {
    rules = defaultWatchers.map(w => ({ ...w }));
  }

  const cooldown = new Map(); // paneId:ruleId -> timestamp
  const COOLDOWN_MS = 5000;

  function save(next) {
    rules = normalizeWatchers(next);
    localStorage.setItem(storageKey, JSON.stringify(rules));
    return rules;
  }

  function feed(pane, chunk) {
    if (!pane || !chunk || !rules.some(r => r.enabled)) return [];
    const hits = matchWatchers(rules, chunk);
    if (!hits.length) return [];
    const now = Date.now();
    const fired = [];
    for (const hit of hits) {
      const key = pane.id + ':' + hit.rule.id;
      if (now - (cooldown.get(key) ?? 0) < COOLDOWN_MS) continue;
      cooldown.set(key, now);
      fired.push(hit);
      const label = pane.tab?.name || '터미널';
      toast(`[감지] ${hit.rule.name} · ${label}: ${hit.match}`, { kind: 'info', timeout: 4000 });
      if (hit.rule.notify && (document.hidden || !document.hasFocus() || (typeof currentPane === 'function' && currentPane() !== pane))) {
        window.workbench?.notify?.({ title: `${hit.rule.name} · ${label}`, body: hit.match }).catch?.(() => {});
      }
    }
    return fired;
  }

  function openManager() {
    if (typeof toolDialog !== 'function') return;
    const content = toolDialog('출력 패턴 감지 워처');
    const list = document.createElement('div');
    list.className = 'watcher-list';
    const render = () => {
      list.replaceChildren(...rules.map((rule, idx) => {
        const row = document.createElement('div');
        row.className = 'settings-hub-row';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = rule.enabled;
        chk.onchange = () => { const copy = rules.map(r => ({ ...r })); copy[idx].enabled = chk.checked; save(copy); };
        const info = document.createElement('span');
        const strong = document.createElement('strong');
        strong.textContent = rule.name;
        const small = document.createElement('small');
        small.textContent = '/' + rule.pattern + '/i';
        info.append(strong, small);
        const del = button('삭제', () => { save(rules.filter((_, i) => i !== idx)); render(); });
        del.className = 'ghost';
        row.append(chk, info, del);
        return row;
      }));
    };
    const addForm = document.createElement('div');
    addForm.className = 'settings-hub-inline';
    const nameIn = document.createElement('input');
    nameIn.placeholder = '규칙 이름';
    const patIn = document.createElement('input');
    patIn.placeholder = '정규식 (예: Build succeeded)';
    const addBtn = button('추가', () => {
      if (!patIn.value.trim()) return;
      try { new RegExp(patIn.value.trim(), 'i'); }
      catch { toast('올바른 정규식이 아닙니다.', { kind: 'warn' }); return; }
      save([...rules, { id: 'w-' + Date.now(), name: nameIn.value.trim() || patIn.value.trim(), pattern: patIn.value.trim(), enabled: true, notify: true }]);
      nameIn.value = patIn.value = '';
      render();
    });
    addBtn.className = 'primary';
    addForm.append(nameIn, patIn, addBtn);
    render();
    content.append(list, addForm);
  }

  window.hermitOutputWatcher = {
    storageKey,
    get: () => rules.map(r => ({ ...r })),
    update: save,
    feed,
    openManager
  };
}
