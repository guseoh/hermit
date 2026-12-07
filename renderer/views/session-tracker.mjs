// U3-A: 렌더러 측 세션 정보 구독·캐시(window.hermitSessions).
// 패인·채팅별 최신 PaneSession을 보관하고, 훅·채팅 이벤트에 맞춰 session-watch를 갱신한다.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const sessions = new Map(); // paneId/chatId -> PaneSession
  const watchedKeys = new Set();
  const listeners = new Set();

  function emit(key, session) {
    for (const fn of listeners) {
      try { fn(key, session); } catch {}
    }
    window.scheduleTerminalList?.();
    document.dispatchEvent(new CustomEvent('hermit-session-info', { detail: { key, session } }));
    document.dispatchEvent(new CustomEvent('hermit-session-update', { detail: { key, session } }));
  }

  api?.onSessionInfoUpdate?.(payload => {
    if (!payload?.key || !payload.session) return;
    sessions.set(payload.key, payload.session);
    emit(payload.key, payload.session);
  });

  function watch(spec) {
    const key = String(spec?.paneId || spec?.chatId || spec?.key || '').trim();
    if (!key || !api?.sessionWatch) return;
    if (!['claude', 'codex'].includes(spec?.provider)) return;
    watchedKeys.add(key);
    api.sessionWatch(spec).then(session => {
      if (session) {
        sessions.set(key, session);
        emit(key, session);
      }
    }).catch(() => {});
  }

  function unwatch(key) {
    const k = String(key ?? '').trim();
    if (!k) return;
    watchedKeys.delete(k);
    sessions.delete(k);
    api?.sessionUnwatch?.(k).catch?.(() => {});
  }

  // 패인 훅 이벤트 시 구독 등록·active 상태(working일 때만 단일 파일 감시) 동기화
  document.addEventListener('hermit-agent-hook', event => {
    const { pane, state, run } = event.detail ?? {};
    if (!pane) return;
    const provider = run?.agent || (typeof paneAgent === 'function' ? paneAgent(pane) : pane.launcher);
    if (state === 'ended' || pane.exited) {
      unwatch(pane.id);
      return;
    }
    if (provider !== 'claude' && provider !== 'codex') return;
    watch({
      paneId: pane.id,
      provider,
      sessionId: run?.session || pane.session?.id || pane.tab?.task?.sessionId || pane.tab?.task?.threadId || null,
      cwd: pane.promptDirectory || pane.cwd || pane.tab?.task?.cwd || '',
      startedAt: run?.startedAt ?? null,
      active: state === 'working'
    });
  });

  document.addEventListener('workbench-terminal-ended', event => {
    if (event.detail) unwatch(event.detail);
  });

  window.hermitSessions = {
    get: key => sessions.get(key) ?? null,
    watch,
    unwatch,
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    setForTest: (key, session) => {
      if (!key) return;
      if (session) { sessions.set(key, session); emit(key, session); }
      else sessions.delete(key);
    }
  };
}
