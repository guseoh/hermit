// M2 + U4-A: 터미널 공용 스마트 컴포저 바(#composer-dock).
// 입력부와 선택 줄은 공용 부품(composer-bar.mjs)을 쓰고, 상태 바 '컴포저' 버튼과 U0 대기열 규칙을 그대로 유지한다.
import { composePayload, createPromptQueue, queueOwnerForPane, sendingState } from '../core/composer-queue.mjs';
import { createComposerBar } from './composer-bar.mjs';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const mainEl = document.querySelector('main');
  const sysGroup = document.querySelector('#agent-usage .system-segments');
  if (mainEl) {
    const openKey = 'hermit-composer-open-v1';
    const queue = createPromptQueue();

    // 하단 상태바 토글 칩: 닫혀 있고 대기열도 비어 있으면 숨겨 바닥을 비워 두고, 열려 있거나 대기열이 있을 때만 표시한다.
    let toggleBtn = null;
    if (sysGroup) {
      toggleBtn = document.createElement('button');
      toggleBtn.id = 'composer-toggle-button';
      toggleBtn.type = 'button';
      toggleBtn.className = 'zoom-control-chip composer-toggle-chip';
      toggleBtn.textContent = '컴포저';
      toggleBtn.title = '스마트 컴포저 열기·닫기 (Ctrl+Shift+Space)';
      toggleBtn.setAttribute('aria-pressed', 'false');
      toggleBtn.hidden = true;
      toggleBtn.onclick = () => toggle();
      sysGroup.prepend(toggleBtn);
    }

    const dock = document.createElement('section');
    dock.id = 'composer-dock';
    dock.className = 'composer-dock';
    dock.setAttribute('aria-label', '에이전트 스마트 컴포저');
    dock.hidden = true;

    const activePane = () => (typeof currentPane === 'function' ? currentPane() : null);

    function resolveTerminalProvider(pane, item = null) {
      if (!pane) return '';
      const running = window.hermitTerminalConfig?.runningAgent?.(pane);
      if (running) return running;
      if (pane.agentState === 'returned' || pane.agentState === 'missing') return '';
      if (item?.agent && item.agent !== 'shell' && window.hermitAgents?.isAgent?.(item.agent)) return item.agent;
      if (pane.tab?.task?.provider && window.hermitAgents?.isAgent?.(pane.tab.task.provider)) return pane.tab.task.provider;
      if (window.hermitAgents?.isAgent?.(pane.launcher)) return pane.launcher;
      return '';
    }

    function paneStateOf(pane) {
      if (!pane) return 'idle';
      const item = typeof paneItem === 'function' ? paneItem(pane) : null;
      return item?.state ?? 'idle';
    }

    async function sendToPane(pane, payload) {
      if (!pane?.running || pane.exited || !payload) return false;
      const multi = payload.includes('\n');
      const wrapped = multi ? ('\x1b[200~' + payload + '\x1b[201~') : payload;
      try {
        await api.input(pane.id, wrapped);
        await new Promise(resolve => setTimeout(resolve, multi ? 70 : 25));
        if (!pane.running || pane.exited) return false;
        await api.input(pane.id, '\r');
        return true;
      } catch (error) {
        report(error);
        return false;
      }
    }

    function submitFromBar({ text, attachments, forceQueue = false }) {
      const pane = activePane();
      if (!pane?.running) {
        toast('전송할 실행 중인 터미널이 없습니다.', { kind: 'warn', timeout: 2000 });
        return false;
      }
      const st = paneStateOf(pane);
      const useTurns = queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns;
      const pendingCount = useTurns ? window.hermitAgentTurns.getQueue(pane.tab.task.id).length : queue.list(pane.id).length;
      const shouldQueue = forceQueue || st === 'working' || st === 'running' || pendingCount > 0;
      if (shouldQueue) {
        if (useTurns) {
          const payload = composePayload(text, attachments);
          if (!window.hermitAgentTurns.enqueuePrompt(pane.tab.task.id, payload)) return false;
        } else {
          queue.enqueue(pane.id, { text, attachments: [...attachments] });
        }
        renderQueueBar();
        toast('프롬프트를 대기열에 추가했습니다.', { kind: 'info', timeout: 1800 });
        return true;
      }
      const payload = composePayload(text, attachments);
      sendToPane(pane, payload);
      pane.terminal?.focus?.();
      return true;
    }

    const bar = createComposerBar({
      mode: 'terminal',
      inputId: 'composer-input',
      placeholder: '메시지 보내기 · / 프리셋 · @ 첨부',
      getContext: () => {
        const pane = activePane();
        const item = pane && typeof paneItem === 'function' ? paneItem(pane) : null;
        const task = pane?.tab?.task ?? null;
        const provider = resolveTerminalProvider(pane, item);
        const st = item?.state ?? 'idle';
        const busy = st === 'working' || st === 'running';
        const session = pane ? (window.hermitSessions?.get?.(pane.id) ?? item?.session ?? null) : null;
        const model = task?.model ?? pane?.nextModel ?? null;
        const effort = task?.effort ?? pane?.nextEffort ?? null;
        const permission = task?.permission ?? pane?.nextPermission ?? pane?.launchPermission ?? 'default';
        const switchStatus = pane ? window.hermitModelSwitch?.statusOf?.(pane.id) ?? null : null;
        return {
          provider,
          cwd: pane?.promptDirectory || pane?.cwd || '',
          branch: item?.branch || '',
          worktree: Boolean(task?.worktree),
          model,
          effort,
          permission,
          session,
          streaming: false,
          busy,
          disabled: !pane?.running,
          pane,
          switchStatus
        };
      },
      onSubmit: payload => submitFromBar({ ...payload, forceQueue: false }),
      onQueue: payload => submitFromBar({ ...payload, forceQueue: true }),
      onConfigChange: patch => {
        const pane = activePane();
        if (!pane) return;
        if (window.hermitModelSwitch?.applyTerminalConfig) {
          window.hermitModelSwitch.applyTerminalConfig(pane, patch, { sendToPane, queue, sync: syncTarget });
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
        bar.setSwitchStatus({ text: '다음 시작 때 적용', kind: 'info' });
        syncTarget();
      },
      onOpenSession: anchor => {
        const pane = activePane();
        if (!pane) return;
        const item = typeof paneItem === 'function' ? paneItem(pane) : null;
        const session = window.hermitSessions?.get?.(pane.id) ?? item?.session ?? null;
        window.hermitSessionPopover?.open?.({
          anchor,
          mode: 'terminal',
          provider: resolveTerminalProvider(pane, item) || 'claude',
          session,
          sessionId: session?.sessionId || pane.session?.id || pane.tab?.task?.sessionId || null
        });
      },
      onEscape: () => {
        setOpen(false);
        activePane()?.terminal?.focus?.();
      },
      onClose: () => setOpen(false)
    });

    const queueBar = bar.queueBar;
    dock.append(bar.el);
    mainEl.append(dock);

    function renderQueueBar() {
      const pane = activePane();
      const useTurns = pane && queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns;
      const taskId = useTurns ? pane.tab.task.id : null;
      const items = !pane ? [] : useTurns
        ? window.hermitAgentTurns.getQueue(taskId).map((text, index) => ({ id: String(index), index, text, attachments: [] }))
        : queue.list(pane.id);
      if (!items.length) {
        queueBar.hidden = true;
        queueBar.replaceChildren();
        queueBar.title = '';
        if (toggleBtn) {
          toggleBtn.textContent = '컴포저';
          toggleBtn.hidden = dock.hidden;
        }
        return;
      }
      if (toggleBtn) {
        toggleBtn.textContent = `컴포저 (${items.length})`;
        toggleBtn.hidden = false;
      }
      queueBar.hidden = false;
      queueBar.title = useTurns ? '작업 세션 대기열(자동 저장)' : '앱을 다시 켜면 사라집니다';
      const paused = useTurns ? window.hermitAgentTurns.isPaused(taskId) : queue.isPaused(pane.id);
      const head = document.createElement('span');
      head.className = 'composer-queue-head';
      head.textContent = paused ? `대기열 ${items.length} (일시정지)` : `대기열 ${items.length}`;

      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = 'composer-mini-btn';
      pauseBtn.textContent = paused ? '재개' : '일시정지';
      pauseBtn.onclick = () => {
        if (useTurns) {
          window.hermitAgentTurns.setPaused(taskId, !paused);
          renderQueueBar();
          if (paused) {
            const st = paneStateOf(pane);
            if (st === 'done' || st === 'idle') window.hermitAgentTurns.dispatchNext(pane.tab.task, pane, 50);
          }
        } else {
          queue.setPaused(pane.id, !paused);
          renderQueueBar();
          if (paused) onStateChange(pane);
        }
      };

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'composer-mini-btn';
      clearBtn.textContent = '비우기';
      clearBtn.onclick = () => {
        if (useTurns) window.hermitAgentTurns.clearQueue(taskId);
        else queue.clear(pane.id);
        renderQueueBar();
      };

      const chips = document.createElement('div');
      chips.className = 'composer-queue-chips';
      for (const item of items) {
        const chip = document.createElement('span');
        chip.className = 'composer-chip queue';
        const firstLine = String(item.text ?? '').split(/\r?\n/, 1)[0];
        chip.textContent = firstLine.slice(0, 34) + (item.attachments?.length ? ` (+${item.attachments.length})` : '');
        chip.title = item.text;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'composer-chip-rm';
        rm.textContent = '×';
        rm.onclick = () => {
          if (useTurns) window.hermitAgentTurns.removeAt(taskId, item.index);
          else queue.remove(pane.id, item.id);
          renderQueueBar();
        };
        chip.append(rm);
        chips.append(chip);
      }
      queueBar.replaceChildren(head, chips, pauseBtn, clearBtn);
    }

    function syncTarget() {
      bar.sync();
      renderQueueBar();
    }

    // 패인 상태 전이 시 대기열 자동 전송 / 안전 일시정지(작업 세션 패인은 turns-queue가 전담한다)
    async function onStateChange(specificPane) {
      const list = specificPane ? [specificPane] : (typeof panes !== 'undefined' ? [...panes.values()] : []);
      for (const pane of list) {
        if (!pane?.running) continue;
        if (queueOwnerForPane(pane) === 'turns-queue') continue;
        if (!queue.list(pane.id).length) continue;
        const run = pane.runId && typeof liveRuns !== 'undefined' ? liveRuns.get(pane.runId) : null;
        const st = sendingState(paneStateOf(pane), run, pane.detectedState ?? null);
        const decision = queue.nextReady(pane.id, st);
        if (decision.action === 'paused') {
          toast(`에이전트가 ${decision.reason === 'waiting' ? '입력 대기' : '실패'} 상태라 대기열을 일시정지했습니다.`, { kind: 'warn', timeout: 2600 });
          renderQueueBar();
        } else if (decision.action === 'dispatch' && decision.item) {
          const payload = composePayload(decision.item.text, decision.item.attachments);
          const sent = await sendToPane(pane, payload);
          if (sent) {
            queue.ack(pane.id, decision.item.id);
            if (decision.item.meta?.kind === 'model-switch') {
              window.hermitModelSwitch?.onModelSwitchDispatched?.(pane, decision.item.meta.model);
            } else {
              toast('대기열의 다음 프롬프트를 자동 전송했습니다.', { kind: 'info', timeout: 2000 });
            }
          } else {
            queue.fail(pane.id, decision.item.id, { pause: true });
            toast('대기열 전송에 실패해 항목을 남기고 일시정지했습니다.', { kind: 'warn', timeout: 3000 });
          }
          renderQueueBar();
        }
      }
      syncTarget();
    }

    function setOpen(open) {
      dock.hidden = !open;
      if (toggleBtn) {
        toggleBtn.setAttribute('aria-pressed', String(open));
        const pane = activePane();
        const useTurns = pane && queueOwnerForPane(pane) === 'turns-queue' && window.hermitAgentTurns;
        const count = !pane ? 0 : (useTurns ? window.hermitAgentTurns.getQueue(pane.tab.task.id).length : queue.list(pane.id).length);
        toggleBtn.hidden = !open && count === 0;
      }
      try { localStorage.setItem(openKey, open ? '1' : '0'); } catch {}
      if (open) {
        syncTarget();
        requestAnimationFrame(() => bar.focus());
      } else {
        bar.hideSuggest();
        bar.closeModelPopover();
      }
      document.dispatchEvent(new CustomEvent('hermit-composer-open-change', { detail: { open } }));
      if (typeof scheduleFit === 'function') scheduleFit();
    }

    function toggle() {
      setOpen(dock.hidden);
    }

    document.addEventListener('focusin', () => requestAnimationFrame(syncTarget));
    document.addEventListener('hermit-selection', () => { if (!dock.hidden) syncTarget(); });
    document.addEventListener('hermit-agent-hook', event => onStateChange(event.detail?.pane));
    document.addEventListener('hermit-turns-queue-changed', () => renderQueueBar());
    document.addEventListener('hermit-session-update', () => { if (!dock.hidden) bar.sync(); });
    document.addEventListener('hermit-model-switch-change', () => { if (!dock.hidden) bar.sync(); });

    window.hermitComposerDock = {
      toggle,
      setOpen,
      isOpen: () => !dock.hidden,
      onStateChange,
      sync: syncTarget,
      sendToPane,
      queue,
      bar
    };

    if (localStorage.getItem(openKey) === '1') setOpen(true);
    else syncTarget();
  }
}
