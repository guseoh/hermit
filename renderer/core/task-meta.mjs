// 작업 메타데이터(고정·아카이브·태그) 순수 관리 모듈(renderer/core/task-meta.mjs).
export const TASK_META_KEY = 'hermit-task-meta-v1';

export function loadTaskMeta(storage) {
  try {
    const raw = storage?.getItem?.(TASK_META_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTaskMeta(storage, meta) {
  storage?.setItem?.(TASK_META_KEY, JSON.stringify(meta));
}

export function getTaskMeta(meta, taskId) {
  const entry = meta?.[taskId];
  return {
    pinned: entry?.pinned === true,
    archived: entry?.archived === true,
    tags: Array.isArray(entry?.tags) ? entry.tags.filter(t => typeof t === 'string' && t) : []
  };
}

export function parseTags(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,\s]+/);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item ?? '').trim().replace(/^#+/, '').slice(0, 24);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

export function updateEntry(meta, taskId, patch) {
  const next = { ...meta };
  const current = getTaskMeta(meta, taskId);
  const merged = { ...current, ...patch };
  if (!merged.pinned && !merged.archived && !merged.tags.length) {
    delete next[taskId];
  } else {
    next[taskId] = merged;
  }
  return next;
}

export function togglePin(meta, taskId) {
  return updateEntry(meta, taskId, { pinned: !getTaskMeta(meta, taskId).pinned });
}

export function toggleArchive(meta, taskId) {
  const cur = getTaskMeta(meta, taskId);
  return updateEntry(meta, taskId, { archived: !cur.archived, pinned: !cur.archived ? false : cur.pinned });
}

export function setTaskTags(meta, taskId, rawTags) {
  return updateEntry(meta, taskId, { tags: parseTags(rawTags) });
}

