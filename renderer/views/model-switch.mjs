// U4-B·E3: 터미널 모델·추론·권한 전환 및 재개 재시작 컨트롤러(window.hermitModelSwitch).
// Claude 모델은 가드 통과 시 /model 전송 + 10초 확인, Codex 모델·추론·권한 및 Claude 추론·권한은
// 동작 표(E2)와 사전 조건(UUID 세션·기록·유휴·도구 미실행)이 맞을 때 확인 대화상자(T-D11) 후 재개 재시작(E3)을 수행한다.
import { canSendModelSwitch, nextInputDirty, didModelSwitchConfirm, didConfigSwitchConfirm, VALID_MODEL_RE } from '../core/model-switch.mjs';
import { initialPromptBlock } from '../agents/initial-prompt.mjs';
import { queueOwnerForPane } from '../core/composer-queue.mjs';
import { resolveAgentAction, formatRestartConfirm } from '../core/agent-actions.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const dirtyByPane = new Map(); // paneId -> boolean
  const stateByPane = new Map(); // paneId -> { status, pending, timer, clearTimer }

  function emitChange(paneId) {
    document.dispatchEvent(new CustomEvent('hermit-model-switch-change', { detail: { paneId } }));
  }

  function clearTimers(entry) {
    if (!entry) return;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    if (entry.clearTimer) { clearTimeout(entry.clearTimer); entry.clearTimer = null; }
  }

  function setStatus(paneId, status, autoClearMs = 0) {
    let entry = stateByPane.get(paneId);
    if (!entry) {
      entry = { status: null, pending: null, timer: null, clearTimer: null };
      stateByPane.set(paneId, entry);
    }
    if (entry.clearTimer) { clearTimeout(entry.clearTimer); entry.clearTimer = null; }
    entry.status = status;
    if (autoClearMs > 0) {
      entry.clearTimer = setTimeout(() => {
        entry.clearTimer = null;
        if (entry.status === status) {
          entry.status = null;
          emitChange(paneId);
        }
      }, autoClearMs);
    }
    emitChange(paneId);
  }

  function recordUserInput(paneId, data) {
    if (!paneId) return false;
    const next = nextInputDirty(dirtyByPane.get(paneId) ?? false, data);
    dirtyByPane.set(paneId, next);
    return next;
  }

  function isInputDirty(paneId) {
    return dirtyByPane.get(paneId) === true;
  }

  function startConfirmationWatch(pane, targetModel, { provider = 'claude', targetEffort = null, isRestart = false } = {}) {
    const paneId = pane.id;
    let entry = stateByPane.get(paneId);
    if (!entry) {
      entry = { status: null, pending: null, timer: null, clearTimer: null };
      stateByPane.set(paneId, entry);
    }
    clearTimers(entry);
    const curSession = window.hermitSessions?.get?.(paneId) ?? null;
    entry.pending = {
      executionId:pane.runId, provider, sessionId:pane.session?.id ?? curSession?.sessionId,
      targetModel: targetModel || null,
      targetEffort: targetEffort || null,
      baselineModel: curSession?.model ?? null,
      baselineSwitchAt: curSession?.lastModelSwitch?.at ?? Date.now(),
      sentAt: Date.now(),
      isRestart
    };
    setStatus(paneId, { text: '적용 중…', kind: 'pending' });
    if (pane.session?.id || pane.cwd) {
      window.hermitSessions?.watch?.({
        paneId,
        provider: provider === 'codex' ? 'codex' : 'claude',
        sessionId: pane.session?.id ?? pane.tab?.task?.sessionId ?? pane.tab?.task?.threadId ?? null,
        cwd: pane.promptDirectory || pane.cwd || '',
        startedAt: pane.createdAt ?? Date.now(),
        active: true
      });
    }
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (entry.pending) {
        const wasRestart = entry.pending.isRestart;
        entry.pending = null;
        setStatus(paneId, { text: wasRestart ? '확인 대기 · 세션 기록 열기' : '확인 대기', kind: 'warn', openSession: wasRestart }, 8000);
      }
    }, 10000);
  }

  function checkConfirmation(paneId, session) {
    const entry = stateByPane.get(paneId);
    if (!entry?.pending || (entry.pending.executionId && panes.get(paneId)?.runId !== entry.pending.executionId)) return;
    if ((session.provider && session.provider!==entry.pending.provider) ||
        (entry.pending.sessionId && session.sessionId && session.sessionId!==entry.pending.sessionId)) return;
    const ok = entry.pending.isRestart
      ? didConfigSwitchConfirm({
        targetModel: entry.pending.targetModel,
        targetEffort: entry.pending.targetEffort,
        baselineModel: entry.pending.baselineModel,
        baselineSwitchAt: entry.pending.baselineSwitchAt,
        session
      })
      : didModelSwitchConfirm({
        targetModel: entry.pending.targetModel,
        baselineModel: entry.pending.baselineModel,
        baselineSwitchAt: entry.pending.baselineSwitchAt,
        session
      });
    if (ok) {
      const label = entry.pending.isRestart ? '적용됨' : '✓ 적용 확인됨';
      clearTimers(entry);
      entry.pending = null;
      setStatus(paneId, { text: label, kind: 'ok' }, 3000);
    }
  }

  function paneRunGuardInfo(pane) {
    const run = pane?.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) : null;
    const item = typeof paneItem === 'function' ? paneItem(pane) : null;
    const runStatus = run?.status ?? (item?.state === 'working' ? 'working' : item?.state === 'waiting' ? 'waiting' : 'done');
    const waitKind = run?.status === 'waiting' ? (run.waitKind || 'approval') : (item?.state === 'waiting' ? 'approval' : null);
    return { runStatus, waitKind, inputDirty: isInputDirty(pane.id) };
  }

  async function restartResumeWithConfig(pane, patch, { provider, sessionId, queue, sync, saveNext } = {}) {
    if (!pane || !provider || !sessionId) return { ok: false, reason: 'missing-session' };
    const task = pane.tab?.task ?? null;
    const useTurns = queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns && task?.id;
    const pendingItems = useTurns
      ? window.hermitAgentTurns.getQueue(task.id)
      : (queue?.list?.(pane.id) ?? []);

    const model = patch.model !== undefined ? patch.model : (task?.model ?? pane.nextModel ?? null);
    const effort = patch.effort !== undefined ? patch.effort : (task?.effort ?? pane.nextEffort ?? null);
    const permission = patch.permission !== undefined ? patch.permission : (task?.permission ?? pane.nextPermission ?? pane.launchPermission ?? 'default');

    const runId = pane.runId;
    const expected = {launcher:pane.launcher,agent:pane.launcher===provider,runId};
    const currentSession = () => window.hermitSessions?.get?.(pane.id) ?? window.paneItem?.(pane)?.session;
    const unsafe = () => {
      const guard = paneRunGuardInfo(pane);
      const record = currentSession();
      return initialPromptBlock(pane,expected,{live:panes.get(pane.id)===pane,task}) ||
        pane.runId!==runId || !pane.running || pane.commandRunning || guard.inputDirty ||
        ['waiting','working'].includes(guard.runStatus) || ['waiting','working'].includes(pane.hookState) ||
        (pane.agentName && pane.agentName!==provider) || (record?.provider && record.provider!==provider) ||
        (record?.sessionId || pane.session?.id || task?.sessionId || task?.threadId)!==sessionId;
    };
    const blocked = () => {
      setStatus(pane.id,{text:'변경 중단 · 대상, 실행 상태 또는 입력 확인',kind:'warn'},5000);
      sync?.();
      return {ok:false,reason:'target-changed'};
    };
    if (unsafe()) return blocked();
    const preview = formatRestartConfirm({
      provider,
      providerName: window.hermitAgents?.name?.(provider) || provider,
      sessionId,
      model,
      effort,
      permission,
      queueCount: pendingItems.length
    });

    // T-D11: 확인 대화상자를 거친 뒤에만 재개 재시작한다.
    const confirmed = typeof window.confirmAction === 'function'
      ? await window.confirmAction({
        title: preview.title,
        target: (pane.tab?.name || provider)+' · '+preview.cmd,
        result: preview.message,
        note: [currentSession()?.model || '미확인',currentSession()?.effort || '미확인'].join(' · ')+
          ' → '+[model || '기본',effort || '기본'].join(' · '),
        confirmLabel: '지금 적용'
      })
      : false;
    if (!confirmed) {
      setStatus(pane.id, { text: '변경 취소', kind: 'info' }, 4000);
      sync?.();
      return { ok: false, cancelled: true };
    }

    if (unsafe() || typeof window.hermitRestartResumePane !== 'function') return blocked();
    const previous = task && {model:task.model,effort:task.effort,permission:task.permission,
      modelReservation:task.modelReservation,sessionId:task.sessionId,threadId:task.threadId};
    if (task) {
      delete task.modelReservation;
      saveNext?.();
    }

    // 비작업 터미널 대기열 백업(작업 세션 대기열은 task.id 기준이라 자동 유지)
    const migratedQueue = !useTurns && queue?.list ? queue.list(pane.id).map(item => ({ text: item.text, attachments: item.attachments ?? [], meta: item.meta })) : [];


    const newPane = await window.hermitRestartResumePane(pane, {provider,sessionId,patch:{model,effort,permission}}).catch(error=>{window.report?.(error);return null;});
    if (!newPane?.running || newPane.exited || newPane.agentState==='missing') {
      if (task) {Object.assign(task,previous);window.persist?.();}
      setStatus(pane.id, { text: '재시작 실패 · 세션 기록 열기', kind: 'warn', openSession: true }, 8000);
      sync?.();
      return { ok: false, reason: 'restart-failed' };
    }

    // 3) 대기열 이관(기존 migrateQueue 규칙)
    if (migratedQueue.length && queue?.enqueue) {
      for (const entry of migratedQueue) queue.enqueue(newPane.id, entry);
    }

    // 4) 10초 세션 기록 확인 감시 시작(자동 재시도 없음)
    startConfirmationWatch(newPane, model, { provider, targetEffort: effort, isRestart: true });
    sync?.();
    return { ok: true, pane: newPane };
  }

  async function applyTerminalConfig(pane, patch, { sendToPane, queue, sync } = {}) {
    if (!pane || !patch) return;
    const item = typeof window.paneItem === 'function' ? window.paneItem(pane) : null;
    const task = pane.tab?.task ?? null;
    const provider = (item?.agent && item.agent !== 'shell')
      ? item.agent
      : (pane.agentName || task?.provider || pane.launcher || '');

    // task 또는 일반 터미널의 다음 시작 설정 저장
    const owner = task ?? pane;
    if (patch.cancelReservation) {
      delete owner.modelReservation;
      if (task) window.persist?.();
      setStatus(pane.id,{text:'예약 해제',kind:'info'},2500);
      sync?.();
      return;
    }
    if (patch.nextOnly) {
      owner.modelReservation = {provider,...(task ? {} : {paneId:pane.id,runId:pane.runId}),model:patch.model === undefined ? (task?.model ?? pane.nextModel ?? null) : patch.model,
        effort:patch.effort === undefined ? (task?.effort ?? pane.nextEffort ?? null) : patch.effort};
      if (task) window.persist?.();
      setStatus(pane.id,{text:'예약됨',kind:'info'},4000);
      sync?.();
      return;
    }
    const saveNext = () => {
      if (task) {
        if (patch.model !== undefined) task.model = patch.model;
        if (patch.effort !== undefined) task.effort = patch.effort;
        if (patch.permission !== undefined) task.permission = patch.permission;
        if (typeof window.persist === 'function') window.persist();
      } else {
        if (patch.model !== undefined) pane.nextModel = patch.model;
        if (patch.effort !== undefined) pane.nextEffort = patch.effort;
        if (patch.permission !== undefined) pane.nextPermission = patch.permission;

      }
    };
    const actionId = patch.effort !== undefined ? 'effort' : patch.model !== undefined ? 'model' : 'permission';
    const actions = window.hermitAgents?.actions?.(provider) ?? null;
    const session = window.hermitSessions?.get?.(pane.id) ?? item?.session ?? null;
    const sessionId = session?.sessionId || pane.session?.id || task?.sessionId || task?.threadId || null;
    const hasTranscript = Boolean(session && session.modelSource !== 'screen' && (session.turns > 0 || session.model || session.sessionId));
    const st = item?.state ?? 'idle';
    const isIdle = st === 'idle' || st === 'done' || st === 'running';
    const hasRunningTool = Boolean(pane.commandRunning || st === 'working');

    const resolved = resolveAgentAction(provider, actionId, {
      actions, sessionId, hasTranscript, isIdle, hasRunningTool
    });

    // E3: restart-resume(Codex 모델·추론·권한, Claude 추론·권한) + 사전 조건 충족 시 확인 후 재개 재시작
    if (!patch.nextOnly && resolved.method === 'restart-resume' && pane.running && !pane.exited) {
      return restartResumeWithConfig(pane, patch, { provider, sessionId, queue, sync, saveNext });
    }

    if (patch.nextOnly === false && actionId!=='permission' &&
        (resolved.method!=='slash' || !pane.running || pane.exited || pane.commandRunning ||
         ['waiting','working'].includes(pane.hookState) || !canSendModelSwitch(paneRunGuardInfo(pane)))) {
      setStatus(pane.id,{text:resolved.reason || '적용 중단 · 실행 상태와 입력을 확인하세요.',kind:'warn'},5000);
      sync?.();
      return {ok:false,reason:'unavailable'};
    }
    saveNext();
    if (patch.nextOnly || resolved.method !== 'slash' || actionId !== 'model') {
      setStatus(pane.id, { text: '다음 시작 때 적용', kind: 'info' }, 4000);
      sync?.();
      return;
    }

    if (!patch.model || !VALID_MODEL_RE.test(patch.model)) {
      setStatus(pane.id, { text: '다음 시작 때 적용', kind: 'info' }, 4000);
      sync?.();
      return;
    }

    if (!pane.running || pane.exited) {
      setStatus(pane.id, { text: '다음 시작 때 적용', kind: 'info' }, 4000);
      sync?.();
      return;
    }

    const guard = paneRunGuardInfo(pane);
    const cmd = '/model ' + patch.model;
    if (canSendModelSwitch(guard)) {
      startConfirmationWatch(pane, patch.model, { provider });
      const ok = sendToPane ? await sendToPane(pane, cmd) : false;
      if (!ok) {
        const entry = stateByPane.get(pane.id);
        clearTimers(entry);
        if (entry) entry.pending = null;
        setStatus(pane.id, { text: '모델 변경 명령 전송 실패', kind: 'warn' }, 5000);
      }
    } else {
      // 가드 미통과: 대기열 맨 앞에 모델 바꾸기 항목을 넣는다.
      if (queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns?.enqueueFront && task?.id) {
        window.hermitAgentTurns.enqueueFront(task.id, cmd);
      } else if (queue?.enqueueFront) {
        queue.enqueueFront(pane.id, { text: cmd, attachments: [], meta: { kind: 'model-switch', model: patch.model } });
      }
      setStatus(pane.id, { text: '끝나면 적용', kind: 'info' });
    }
    sync?.();
  }

  function clearPane(paneId) {
    dirtyByPane.delete(paneId);
    const entry = stateByPane.get(paneId);
    clearTimers(entry);
    stateByPane.delete(paneId);
  }

  document.addEventListener('hermit-session-update', event => {
    const { key, session } = event.detail ?? {};
    if (key && session) checkConfirmation(key, session);
  });

  window.hermitModelSwitch = {
    recordUserInput,
    isInputDirty,
    async openReserved(pane,provider) {
      const reservation = pane.modelReservation;
      if (!reservation || reservation.paneId!==pane.id || reservation.runId!==pane.runId || reservation.provider!==provider || panes.get(pane.id)!==pane || pane.exited) return;
      const next = await openWorkspace(pane.promptDirectory || pane.cwd,provider,undefined,
        localStorage.getItem('agent-exe-'+provider)||undefined,pane.tab.workArea,true,tab=>{tab.resumeConfig={...reservation,permission:pane.nextPermission ?? pane.launchPermission};});
      if (next?.running && !next.exited && pane.modelReservation === reservation) delete pane.modelReservation;
    },
    applyTerminalConfig,
    restartResumeWithConfig,
    onModelSwitchDispatched: (pane, model) => pane && model && startConfirmationWatch(pane, model),
    statusOf: paneId => stateByPane.get(paneId)?.status ?? null,
    clearPane
  };
}
