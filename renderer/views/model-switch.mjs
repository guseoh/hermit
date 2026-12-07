// U4-B: 터미널 모델·추론 전환 컨트롤러(window.hermitModelSwitch).
// workspace.js의 단일 workbench-terminal-input 핸들러에서 inputDirty를 갱신하고,
// Claude 실행 중 세션은 가드 통과 시 /model 전송 + U3 세션 리더 10초 확인, 미통과 시 대기열 맨 앞에 적재한다.
import { canSendModelSwitch, nextInputDirty, didModelSwitchConfirm, VALID_MODEL_RE } from '../core/model-switch.mjs';
import { queueOwnerForPane } from '../core/composer-queue.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const dirtyByPane = new Map(); // paneId -> boolean
  const stateByPane = new Map(); // paneId -> { status, pending, timer, clearTimer }
  const nextMenuLaunch = new Map(); // provider -> { model, effort, permission }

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

  function startConfirmationWatch(pane, targetModel) {
    const paneId = pane.id;
    let entry = stateByPane.get(paneId);
    if (!entry) {
      entry = { status: null, pending: null, timer: null, clearTimer: null };
      stateByPane.set(paneId, entry);
    }
    clearTimers(entry);
    const curSession = window.hermitSessions?.get?.(paneId) ?? null;
    entry.pending = {
      targetModel,
      baselineModel: curSession?.model ?? null,
      baselineSwitchAt: curSession?.lastModelSwitch?.at ?? 0,
      sentAt: Date.now()
    };
    setStatus(paneId, { text: '적용 중…', kind: 'pending' });
    // 세션 감시가 켜져 있지 않으면 즉시 한 번 갱신을 요청한다.
    if (pane.session?.id || pane.cwd) {
      window.hermitSessions?.watch?.({
        paneId,
        provider: 'claude',
        sessionId: pane.session?.id ?? pane.tab?.task?.sessionId ?? null,
        cwd: pane.promptDirectory || pane.cwd || '',
        startedAt: pane.createdAt ?? Date.now(),
        active: true
      });
    }
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (entry.pending) {
        entry.pending = null;
        setStatus(paneId, { text: '확인 안 됨', kind: 'warn' }, 6000);
      }
    }, 10000);
  }

  function checkConfirmation(paneId, session) {
    const entry = stateByPane.get(paneId);
    if (!entry?.pending) return;
    if (didModelSwitchConfirm({
      targetModel: entry.pending.targetModel,
      baselineModel: entry.pending.baselineModel,
      baselineSwitchAt: entry.pending.baselineSwitchAt,
      session
    })) {
      clearTimers(entry);
      entry.pending = null;
      setStatus(paneId, { text: '✓ 적용 확인됨', kind: 'ok' }, 3000);
    }
  }

  function paneRunGuardInfo(pane) {
    const run = pane?.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) : null;
    const item = typeof paneItem === 'function' ? paneItem(pane) : null;
    const runStatus = run?.status ?? (item?.state === 'working' ? 'working' : item?.state === 'waiting' ? 'waiting' : 'done');
    const waitKind = run?.status === 'waiting' ? (run.waitKind || 'approval') : (item?.state === 'waiting' ? 'approval' : null);
    return { runStatus, waitKind, inputDirty: isInputDirty(pane.id) };
  }

  async function applyTerminalConfig(pane, patch, { sendToPane, queue, sync } = {}) {
    if (!pane || !patch) return;
    const item = typeof window.paneItem === 'function' ? window.paneItem(pane) : null;
    const task = pane.tab?.task ?? null;
    const provider = (item?.agent && item.agent !== 'shell')
      ? item.agent
      : (pane.agentName || task?.provider || pane.launcher || '');

    // task 또는 일반 터미널의 다음 시작 설정 저장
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
        if (provider === 'claude' || provider === 'codex') {
          const prev = nextMenuLaunch.get(provider) ?? {};
          nextMenuLaunch.set(provider, {
            model: patch.model !== undefined ? patch.model : prev.model,
            effort: patch.effort !== undefined ? patch.effort : prev.effort,
            permission: patch.permission !== undefined ? patch.permission : prev.permission
          });
        }
      }
    };
    saveNext();

    // 추론 수준(effort)과 권한(permission)은 실행 중 바꾸지 않고 다음 시작 때 적용한다.
    if (patch.model === undefined) {
      setStatus(pane.id, { text: '다음 시작 때 적용', kind: 'info' }, 4000);
      sync?.();
      return;
    }

    if (provider === 'codex') {
      // Codex /model은 대화형 선택이므로 키를 흉내 내지 않는다.
      setStatus(pane.id, { text: '다음 시작 때 적용', kind: 'info' }, 4000);
      sync?.();
      return;
    }

    if (provider !== 'claude') {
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
      startConfirmationWatch(pane, patch.model);
      const ok = sendToPane ? await sendToPane(pane, cmd) : false;
      if (!ok) {
        const entry = stateByPane.get(pane.id);
        clearTimers(entry);
        if (entry) entry.pending = null;
        setStatus(pane.id, { text: '확인 안 됨', kind: 'warn' }, 5000);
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

  function consumeNextMenuLaunch(provider) {
    const val = nextMenuLaunch.get(provider) ?? null;
    if (val) nextMenuLaunch.delete(provider);
    return val;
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
    applyTerminalConfig,
    onModelSwitchDispatched: (pane, model) => pane && model && startConfirmationWatch(pane, model),
    statusOf: paneId => stateByPane.get(paneId)?.status ?? null,
    consumeNextMenuLaunch,
    clearPane
  };
}
