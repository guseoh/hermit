// 터미널 하나의 모델·강도·권한을 읽고 바꾸는 조작. 패널 머리가 쓴다. 화면은 그리지 않는다.
import { saidModel, seenModel } from '../core/model-facts.mjs';
import { effortShortLabel, isModelMismatch, openPermissionMenu } from './composer-bar.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const changed = pane => document.dispatchEvent(new CustomEvent('hermit-agent-config', { detail: { pane } }));

  function resolveProvider(pane) {
    if (!pane) return '';
    const running = window.hermitTerminalConfig?.runningAgent?.(pane);
    if (running) return running;
    if (pane.agentState === 'returned' || pane.agentState === 'missing') return '';
    if (pane.tab?.task?.provider && window.hermitAgents?.isAgent?.(pane.tab.task.provider)) return pane.tab.task.provider;
    if (window.hermitAgents?.isAgent?.(pane.launcher)) return pane.launcher;
    return '';
  }

  function applyConfigPatch(pane, patch) {
    if (!pane || !patch) return;
    const dock = window.hermitComposerDock;
    if (window.hermitModelSwitch?.applyTerminalConfig && dock) {
      window.hermitModelSwitch.applyTerminalConfig(pane, patch, {
        sendToPane: dock.sendToPane,
        queue: dock.queue,
        sync: () => { changed(pane); dock.sync?.(); }
      });
      return;
    }
    const task = pane.tab?.task ?? null;
    if (patch.model !== undefined) {
      if (task) { task.model = patch.model; typeof persist === 'function' && persist(); }
      else pane.nextModel = patch.model;
    }
    if (patch.effort !== undefined) {
      if (task) { task.effort = patch.effort; typeof persist === 'function' && persist(); }
      else pane.nextEffort = patch.effort;
    }
    if (patch.permission !== undefined) {
      if (task) { task.permission = patch.permission; typeof persist === 'function' && persist(); }
      else pane.nextPermission = patch.permission;
    }
    changed(pane);
    dock?.sync?.();
  }

  function buildContext(pane) {
    const provider = resolveProvider(pane);
    const task = pane?.tab?.task ?? null;
    const item = typeof paneItem === 'function' ? paneItem(pane) : null;
    const session = pane ? (window.hermitSessions?.get?.(pane.id) ?? item?.session ?? null) : null;
    return {
      provider,
      cwd: pane?.promptDirectory || pane?.cwd || '',
      branch: item?.branch || '',
      worktree: Boolean(task?.worktree),
      model: task?.model ?? pane?.nextModel ?? null,
      effort: task?.effort ?? pane?.nextEffort ?? null,
      permission: task?.permission ?? pane?.nextPermission ?? pane?.launchPermission ?? 'default',
      session,
      pane,
      item,
      switchStatus: pane ? window.hermitModelSwitch?.statusOf?.(pane.id) ?? null : null
    };
  }

  function openSessionPopoverFor(pane, anchor) {
    const ctx = buildContext(pane);
    window.hermitSessionPopover?.open?.({
      anchor,
      mode: 'terminal',
      provider: ctx.provider || 'claude',
      session: ctx.session,
      sessionId: ctx.session?.sessionId || pane.session?.id || pane.tab?.task?.sessionId || null
    });
  }

  // 고른 모델이 아직 도는 프로그램에 적용되지 않았으면 그 말(적용 중·예약·다음 시작 때 적용). 적용됐으면 null.
  function pendingNote(pane, ctx = buildContext(pane)) {
    if (ctx.switchStatus) return ctx.switchStatus;
    const { provider } = ctx, owner = pane.tab?.task ?? pane;
    const kept = owner.modelReservation?.provider === provider && (owner !== pane || owner.modelReservation.runId === pane.runId) ? owner.modelReservation : null;
    if (kept && (kept.model || kept.effort)) {
      const parts = [kept.model && (window.hermitAgents?.displayModel?.(provider, kept.model) || kept.model), kept.effort && effortShortLabel(kept.effort)];
      return { text: '예약 · ' + parts.filter(Boolean).join(' · '), kind: 'info', openModel: true };
    }
    const said = saidModel(ctx.session), seen = seenModel(ctx.session), nameOf = id => window.hermitAgents?.displayModel?.(provider, id) || id;
    if (said && (!seen || window.hermitAgents?.sameModel?.(provider, said, seen.model) !== true)) return { text: '다음 요청부터 ' + nameOf(said), kind: 'info', openModel: true };
    if (isModelMismatch(provider, ctx.model, said ?? seen?.model)) return { text: '다음 시작 때 적용', kind: 'info', openModel: true };
    if (seen) return seen.screen ? { text: '화면 기준', kind: 'info' } : null;
    const started = pane.launchConfig?.model;
    return started ? { text: nameOf(started) + '(으)로 시작함', kind: 'info' } : null;
  }

  window.hermitAgentControls = {
    pendingNote,
    resolveProvider,
    applyConfigPatch,
    buildContext,
    openSession: openSessionPopoverFor,
    openPermission: (pane, anchor, onSync) => openPermissionMenu({ anchorEl: anchor, mode: 'terminal', getContext: () => buildContext(pane), onConfigChange: patch => applyConfigPatch(pane, patch), onSync })
  };
}
