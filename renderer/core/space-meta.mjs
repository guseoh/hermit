// Phase 3: Space(프로젝트) 커스텀 아이콘·배지 색상(hermit-space-meta-v1) 및 Space별 패인 롤업 집계.
// 순수 함수(normalizeSpaceMeta, groupBySpace)는 DOM 없이 node --test로 검증한다.
export const storageKey = 'hermit-space-meta-v1';
export const sidebarModeKey = 'hermit-sidebar-mode-v1';

export const spaceIcons = [
  { id: 'folder', svg: 'folder', glyph: '\uf07b', ascii: 'd/', label: '폴더' },
  { id: 'terminal', svg: 'terminal', glyph: '\uf489', ascii: '>_', label: '터미널' },
  { id: 'code', svg: 'code', glyph: '\uf121', ascii: '<>', label: '코드' },
  { id: 'git', svg: 'branch', glyph: '\ue725', ascii: 'br', label: 'Git' },
  { id: 'rocket', svg: 'sparkles', glyph: '\uf135', ascii: 'rk', label: '서비스' },
  { id: 'bolt', svg: 'power', glyph: '\uf0e7', ascii: '!!', label: '빠른 작업' },
  { id: 'db', svg: 'list', glyph: '\uf1c0', ascii: 'db', label: 'DB' },
  { id: 'cloud', svg: 'web', glyph: '\uf0c2', ascii: 'cl', label: '클라우드' },
  { id: 'web', svg: 'web', glyph: '\uf0ac', ascii: 'wb', label: '웹' },
  { id: 'gear', svg: 'settings', glyph: '\uf013', ascii: 'cf', label: '도구' },
  { id: 'book', svg: 'note', glyph: '\uf02d', ascii: 'dc', label: '문서' },
  { id: 'bug', svg: 'alert', glyph: '\uf188', ascii: 'bg', label: '디버그' },
  { id: 'star', svg: 'sparkles', glyph: '\uf005', ascii: '**', label: '핵심' },
  { id: 'home', svg: 'home', glyph: '\uf015', ascii: '~~', label: '홈' }
];

export const spaceColors = [
  '', '#4ade80', '#60a5fa', '#f97316', '#c084fc', '#f43f5e', '#fbbf24', '#2dd4bf', '#94a3b8'
];

const colorPattern = /^#[0-9a-f]{6}$/i;
export function folderKey(folder) {
  return String(folder ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

export function normalizeSpaceMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!key || typeof val !== 'object' || !val) continue;
    const icon = typeof val.icon === 'string' && val.icon.length <= 16 ? val.icon : '';
    const color = typeof val.color === 'string' && colorPattern.test(val.color) ? val.color.toLowerCase() : '';
    const pinned = val.pinned === true;
    if (icon || color || pinned) {
      const entry = {};
      if (icon) entry.icon = icon;
      if (color) entry.color = color;
      if (pinned) entry.pinned = true;
      out[key] = entry;
    }
  }
  return out;
}

export function normalizeSidebarMode(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    view: value.view === 'priority' ? 'priority' : 'spaces',
    rail: ['expanded', 'compact', 'hidden'].includes(value.rail) ? value.rail : 'expanded'
  };
}

// 프로젝트 줄의 순서(F-22): 고정(★) → 이름. 상태로는 옮기지 않는다.
export function sortSpaces(groups, isPinned = () => false) {
  return groups.sort((a, b) => Number(Boolean(isPinned(b))) - Number(Boolean(isPinned(a)))
    || a.project.localeCompare(b.project, 'ko') || a.key.localeCompare(b.key));
}

// 열린 터미널 목록을 프로젝트(Space) 단위로 묶고 상태 롤업 카운트를 계산한다.
export function groupBySpace(items = []) {
  const map = new Map();
  for (const item of items) {
    const folder = item.projectFolder ?? '';
    const name = item.project || '기타';
    const key = folder ? 'folder:' + folderKey(folder) : 'name:' + name;
    if (!map.has(key)) {
      map.set(key, { key, project: name, folder, items: [], counts: {} });
    }
    const group = map.get(key);
    group.items.push(item);
    if (item.state && item.state !== 'idle') group.counts[item.state] = (group.counts[item.state] ?? 0) + 1;
  }
  return sortSpaces([...map.values()]);
}

export function resolveSpaceIcon(metaEntry, pack = 'sharp-svg') {
  const id = metaEntry?.icon || 'folder';
  const preset = spaceIcons.find(s => s.id === id);
  if (preset) {
    if (pack === 'ascii') return preset.ascii;
    if (pack === 'nerd') return preset.glyph;
    return preset.svg || 'folder';
  }
  return id;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  let meta;
  try { meta = normalizeSpaceMeta(JSON.parse(localStorage.getItem(storageKey) ?? '{}')); }
  catch { meta = {}; }

  let mode;
  try { mode = normalizeSidebarMode(JSON.parse(localStorage.getItem(sidebarModeKey) ?? '{}')); }
  catch { mode = normalizeSidebarMode({}); }

  const listeners = new Set();
  const notify = () => { for (const fn of listeners) fn(); };

  function saveMeta() {
    localStorage.setItem(storageKey, JSON.stringify(meta));
    notify();
  }

  function saveMode() {
    localStorage.setItem(sidebarModeKey, JSON.stringify(mode));
    notify();
  }

  window.hermitSpaceMeta = {
    storageKey,
    sidebarModeKey,
    spaceIcons,
    spaceColors,
    groupBySpace,
    sortSpaces,
    resolveSpaceIcon,
    get: key => meta[key] ?? null,
    set(key, patch) {
      if (!key) return;
      const next = { ...(meta[key] ?? {}), ...patch };
      const cleaned = normalizeSpaceMeta({ [key]: next })[key];
      if (cleaned) meta[key] = cleaned;
      else delete meta[key];
      saveMeta();
    },
    getMode: () => ({ ...mode }),
    setMode(patch) {
      mode = normalizeSidebarMode({ ...mode, ...patch });
      saveMode();
      return { ...mode };
    },
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); }
  };
}
