// U3-A: 세션 정보(PaneSession) 감시 IPC(폴링 금지: 훅·채팅 완료·작업 중 단일 파일 fs.watch 1초 디바운스).
const fs = require('node:fs');
const { createSessionInfoReader } = require('../session-info.cjs');
const { estimateCost } = require('../pricing.cjs');

module.exports = ({ handle, send, app, sessionBus, getRuns = () => null, readerOptions = undefined }) => {
  const reader = createSessionInfoReader(readerOptions);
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
      const readSoon = () => {
        // 쉬지 않고 쓰는 동안에도 1초마다 읽는다(마지막 변경 뒤 1초로 미루면 긴 작업 내내 화면이 멈춰 있다).
        if (entry.timer) return;
        entry.timer = setTimeout(() => {
          entry.timer = null;
          refresh(key).catch(() => {});
        }, 1000);
        entry.timer.unref?.();
      };
      entry.watcher = fs.watch(file, readSoon);
      entry.watcher.on('error', () => closeFileWatch(entry));
      readSoon(); // 방금 읽은 뒤 감시를 걸기 전에 적힌 줄은 알림이 오지 않는다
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
      const { file: _omitFile, work, ...publicData } = raw;
      // 요청·활동은 실행 기록에 적는다(화면은 실행 기록만 읽는다). 어느 세션인지 추정한 것이고 같은 폴더에 같은 CLI가 또 있으면 남의 요청일 수 있어 적지 않는다.
      if (!(raw.sessionGuess && sharesFolder(key, entry))) getRuns()?.note?.(key, work, { keepText: entry.spec.keepText });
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
    // 막 시작한 세션은 기록 파일이 아직 없다. 일하는 동안만 잠시 뒤 다시 찾는다.
    if (entry.spec.active && !entry.timer && (entry.retries = (entry.retries ?? 0) + 1) <= 20) {
      entry.timer = setTimeout(() => { entry.timer = null; refresh(key).catch(() => {}); }, 1500);
      entry.timer.unref?.();
    }
    return null;
  }

  const folderKey = value => String(value ?? '').replace(/[\\/]+$/, '').toLowerCase();
  function sharesFolder(key, entry) {
    for (const [other, item] of watches)
      if (other !== key && item.spec.provider === entry.spec.provider && folderKey(item.spec.cwd) === folderKey(entry.spec.cwd)) return true;
    return false;
  }

  function unwatch(key) {
    const entry = watches.get(key);
    if (!entry) return false;
    clearTimeout(entry.settle);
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
      not: typeof spec.not === 'string' ? spec.not : null,
      cwd: typeof spec.cwd === 'string' ? spec.cwd : '',
      startedAt: Number.isFinite(spec.startedAt) ? spec.startedAt : null,
      active: Boolean(spec.active),
      keepText: spec.keepText !== false
    };
    if (existing) {
      existing.spec = normalized;
      existing.retries = 0;
      if (!normalized.active) closeFileWatch(existing);
    } else {
      watches.set(key, { spec: normalized, lastJson: '', watcher: null, watchedFile: null, timer: null });
    }
    // 훅은 CLI가 마지막 답을 기록에 다 쓰기 전에 올 수 있다. 감시를 멈춘 뒤 한 번 더 읽는다.
    const entry = watches.get(key);
    clearTimeout(entry.settle);
    if (!normalized.active) { entry.settle = setTimeout(() => refresh(key).catch(() => {}), 1200); entry.settle.unref?.(); }
    return refresh(key);
  });

  // 요청 글 저장을 끄면 이미 남긴 것도 지운다(D12).
  handle('session-forget-requests', () => {
    // 이미 감시 중인 세션도 지금부터 저장하지 않는다(다음 훅이 새 설정을 다시 알려 준다).
    for (const entry of watches.values()) entry.spec.keepText = false;
    return getRuns()?.forgetText?.() ?? 0;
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
