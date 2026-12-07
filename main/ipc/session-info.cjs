// U3-A: 세션 정보(PaneSession) 감시 IPC(폴링 금지: 훅·채팅 완료·작업 중 단일 파일 fs.watch 1초 디바운스).
const fs = require('node:fs');
const { createSessionInfoReader } = require('../session-info.cjs');
const { estimateCost } = require('../pricing.cjs');

module.exports = ({ handle, send, app, sessionBus }) => {
  const reader = createSessionInfoReader();
  const watches = new Map(); // key (paneId or chatId) -> { spec, lastJson, watcher, watchedFile, timer }

  function closeFileWatch(entry) {
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    if (entry.watcher) {
      try { entry.watcher.close(); } catch {}
      entry.watcher = null;
      entry.watchedFile = null;
    }
  }

  function ensureFileWatch(key, entry, file) {
    if (!entry.spec.active || !file) {
      closeFileWatch(entry);
      return;
    }
    if (entry.watcher && entry.watchedFile === file) return;
    closeFileWatch(entry);
    try {
      entry.watchedFile = file;
      entry.watcher = fs.watch(file, () => {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          entry.timer = null;
          refresh(key).catch(() => {});
        }, 1000);
        entry.timer.unref?.();
      });
      entry.watcher.on('error', () => closeFileWatch(entry));
    } catch {
      closeFileWatch(entry);
    }
  }

  async function refresh(key) {
    const entry = watches.get(key);
    if (!entry) return null;
    const raw = await reader.read(entry.spec).catch(() => null);
    if (!watches.has(key)) return null;
    if (raw) {
      ensureFileWatch(key, entry, raw.file);
      const { file: _omitFile, ...publicData } = raw;
      // API 환산 어림값(구독 사용자 참고용)
      const cost = estimateCost({
        provider: raw.provider,
        model: raw.model || '',
        inputTokens: raw.input,
        outputTokens: raw.output,
        cacheReadTokens: raw.cacheRead,
        cacheWriteTokens: raw.cacheWrite
      });
      const session = { ...publicData, estimatedCostUsd: cost.costUsd };
      const json = JSON.stringify(session);
      if (json !== entry.lastJson) {
        entry.lastJson = json;
        send?.('session-info-update', { key, session });
      }
      return session;
    }
    return null;
  }

  function unwatch(key) {
    const entry = watches.get(key);
    if (!entry) return false;
    closeFileWatch(entry);
    watches.delete(key);
    return true;
  }

  handle('session-watch', (spec = {}) => {
    const key = String(spec?.paneId || spec?.chatId || spec?.key || '').trim();
    if (!key || !['claude', 'codex'].includes(spec?.provider)) return null;
    const existing = watches.get(key);
    const normalized = {
      provider: spec.provider,
      sessionId: typeof spec.sessionId === 'string' ? spec.sessionId : null,
      cwd: typeof spec.cwd === 'string' ? spec.cwd : '',
      startedAt: Number.isFinite(spec.startedAt) ? spec.startedAt : null,
      active: Boolean(spec.active)
    };
    if (existing) {
      existing.spec = normalized;
      if (!normalized.active) closeFileWatch(existing);
    } else {
      watches.set(key, { spec: normalized, lastJson: '', watcher: null, watchedFile: null, timer: null });
    }
    return refresh(key);
  });

  handle('session-unwatch', key => unwatch(String(key ?? '')));

  if (sessionBus) {
    sessionBus.on('refresh', key => {
      if (key && watches.has(key)) refresh(key).catch(() => {});
    });
  }

  app?.on?.('before-quit', () => {
    for (const key of [...watches.keys()]) unwatch(key);
  });
};
