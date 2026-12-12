// 에이전트 2차 기능: 턴 체크포인트·되돌리기(A3), 후속 요청 대기열 "끝나면 보내기"(A4), 다른 에이전트 검토 맡기기(A6).
export const queueStorageKey = 'hermit-agent-queue-v1';

export function loadQueueStore(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(queueStorageKey) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw)
        .filter(([, list]) => Array.isArray(list))
        .map(([id, list]) => [id, list.filter(x => typeof x === 'string' && x.trim()).slice(0, 20)])
        .filter(([, list]) => list.length > 0)
    );
  } catch { return {}; }
}

// 보낸 요청만 대기열에서 뺀다. 보내는 사이 사용자가 목록을 고쳤으면(맨 앞이 다르면) 아무것도 빼지 않는다.
export function removeHead(list, expected) {
  const items = Array.isArray(list) ? list : [];
  return items.length && items[0] === expected ? items.slice(1) : items;
}

export function transferQueue(queues, from, to, held) {
  const source = queues[from] ?? [], target = queues[to] ?? [];
  if (!held.length || from === to || held.length + target.length > 20 ||
      held.some((item, i) => item !== source[i])) return null;
  const result = { ...queues, [to]: [...target, ...held] };
  if (source.length > held.length) result[from] = source.slice(held.length);
  else delete result[from];
  return result;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  let queues = loadQueueStore(localStorage);
  const turnsByTask = new Map(); // taskId -> [{ ref, at, label, summary }]
  const sending = new Set();     // 대기열 요청을 보내는 중인 작업(같은 완료 신호가 겹쳐 두 번 보내지 않게)
  const paused = new Set();      // 작업별 메모리 일시정지 상태(waiting·failed에서 걸리고, 사용자가 풀 때까지 보내지 않음)

  // A restart breaks the run/pane binding. Leave the original queue paused for review.
  const holdKey = id => queueStorageKey + ':hold:' + id;
  for (const id of Object.keys(queues)) {
    if (localStorage.getItem(holdKey(id))) paused.add(id);
  }
  const holds = new Map();
  const busy = id => [...holds.values()].some(h => h.from === id);
  function reserveTransfer(from, to) {
    const held = getQueue(from).slice();
    if (!held.length) return true;
    if (sending.has(from) || busy(from) || held.some(s => /^\/model\s/.test(s))) return false;
    try { localStorage.setItem(holdKey(from), to); }
    catch { return false; }
    holds.set(to, {from, held});
    emitQueueChanged(from);
    return true;
  }
  function finishTransfer(to, accepted) {
    const h = holds.get(to);
    if (!h) return;
    const next = accepted && transferQueue(queues, h.from, to, h.held);
    if (next) {
      localStorage.setItem(queueStorageKey, JSON.stringify(next));
      queues = next;
      if (paused.has(h.from)) paused.add(to);
    } else if (accepted) {
      paused.add(h.from);
      window.toast?.('대기열이 변경되어 원본에서 일시 정지했습니다.', {kind:'warn'});
    }
    holds.delete(to);
    if (!paused.has(h.from)) localStorage.removeItem(holdKey(h.from));
    emitQueueChanged(h.from);
    emitQueueChanged(to);
  }

  function emitQueueChanged(taskId) {
    document.dispatchEvent(new CustomEvent('hermit-turns-queue-changed', { detail: { taskId } }));
  }

  function saveQueues(taskId) {
    localStorage.setItem(queueStorageKey, JSON.stringify(queues));
    emitQueueChanged(taskId);
  }

  function getQueue(taskId) {
    return queues[taskId] ?? [];
  }

  function isPaused(taskId) {
    return !!taskId && (paused.has(taskId) || busy(taskId));
  }

  function setPaused(taskId, value) {
    if (!taskId) return;
    if (busy(taskId)) return;
    if (!value) localStorage.removeItem(holdKey(taskId));
    if (value) paused.add(taskId);
    else paused.delete(taskId);
    emitQueueChanged(taskId);
  }

  function enqueuePrompt(taskId, prompt) {
    const text = String(prompt ?? '').trim();
    if (!taskId || !text) return;
    queues[taskId] = [...getQueue(taskId), text].slice(0, 20);
    saveQueues(taskId);
  }

  function enqueueFront(taskId, prompt) {
    if (busy(taskId)) return;
    const text = String(prompt ?? '').trim();
    if (!taskId || !text) return;
    queues[taskId] = [text, ...getQueue(taskId)].slice(0, 20);
    saveQueues(taskId);
  }

  function removeAt(taskId, index) {
    if (busy(taskId) || !taskId || !Number.isInteger(index)) return false;
    const list = getQueue(taskId);
    if (index < 0 || index >= list.length) return false;
    const next = list.filter((_, i) => i !== index);
    if (next.length) queues[taskId] = next;
    else { delete queues[taskId]; paused.delete(taskId); }
    saveQueues(taskId);
    return true;
  }

  function clearQueue(taskId) {
    if (busy(taskId)) return;
    if (!taskId) return;
    delete queues[taskId];
    paused.delete(taskId);
    saveQueues(taskId);
  }

  function dispatchNext(task, pane, delayMs = 400) {
    if (!task?.id || !getQueue(task.id).length || sending.has(task.id) || isPaused(task.id)) return false;
    const usable = () => !!(pane?.running && !pane.exited);
    const keep = () => {
      window.toast?.(`${task.name} · 터미널이 닫혀 대기열(${getQueue(task.id).length}개)을 보내지 않고 남겨 두었습니다.`, { kind: 'warn', timeout: 6000 });
    };
    if (!usable()) { keep(); return false; }
    sending.add(task.id);
    setTimeout(async () => {
      try {
        if (isPaused(task.id) || ['missing','returned'].includes(pane.agentState)) return;
        if (!usable()) { keep(); return; }
        const nextPrompt = getQueue(task.id)[0];
        if (!nextPrompt) return;
        const sent = await window.ptyBridge?.pasteToActiveTerminal(nextPrompt, { pane, label: '대기열 후속 요청', submit: true, focus: false });
        if (!sent) { keep(); return; }
        const rest = removeHead(getQueue(task.id), nextPrompt);
        if (rest.length) queues[task.id] = rest;
        else { delete queues[task.id]; paused.delete(task.id); }
        saveQueues(task.id);
        const modelCmd = /^\/model\s+([A-Za-z0-9._:-]{1,64})$/.exec(nextPrompt.trim());
        if (modelCmd) window.hermitModelSwitch?.onModelSwitchDispatched?.(pane, modelCmd[1]);
      } catch (error) {
        paused.add(task.id);
        emitQueueChanged(task.id);
        window.report?.(error);
      } finally {
        sending.delete(task.id);
      }
    }, delayMs);
    return true;
  }

  // A3: 작업 시작(working) 훅 시 자동으로 작업 폴더 스냅숏 생성(최근 20턴 보관).
  async function recordTurnCheckpoint(task) {
    if (!task?.id || !task?.cwd) return;
    try {
      const snap = await api.checkpointCreate(task.cwd, task.id, '턴 시작');
      if (!snap?.ref) return;
      const list = turnsByTask.get(task.id) ?? [];
      list.push({ ref: snap.ref, commit: snap.commit ?? '', at: Date.now(), label: `턴 ${list.length + 1}` });
      if (list.length > 20) list.shift();
      turnsByTask.set(task.id, list);
    } catch {}
  }

  document.addEventListener('hermit-agent-hook', event => {
    const { pane, state, task } = event.detail ?? {};
    if (!task) return;
    if (state === 'working') {
      recordTurnCheckpoint(task);
      return;
    }
    if (state === 'done') {
      // A4: 대기열에 후속 요청이 있으면 1개씩 붙여넣고 Enter 전송(원칙 4의 유일한 명시적 예외).
      // 일시정지 상태면 사용자가 풀 때까지 보내지 않는다.
      dispatchNext(task, pane, 400);
      return;
    }
    if ((state === 'waiting' || state === 'failed') && getQueue(task.id).length) {
      const newlyPaused = !paused.has(task.id);
      paused.add(task.id);
      emitQueueChanged(task.id);
      if (newlyPaused) {
        window.toast?.(`${task.name} · 에이전트가 ${state === 'waiting' ? '입력 대기' : '실패'} 상태라 대기열(${getQueue(task.id).length}개)을 일시 정지했습니다.`, { kind: 'warn', timeout: 6000 });
      }
    }
  });

  // 이 폴더(또는 그 아래)에서 아직 도는 터미널: 되돌리는 동안 파일을 쓰고 있을 수 있다.
  function livePanesIn(cwd) {
    if (typeof panes === 'undefined' || typeof terminalFolderKey !== 'function') return [];
    const key = terminalFolderKey(cwd);
    return [...panes.values()].filter(pane => {
      const paneKey = terminalFolderKey(pane.cwd);
      return !pane.exited && (paneKey === key || !!paneKey?.startsWith(key + '\\'));
    });
  }

  // 턴 체크포인트로 되돌리기(체크포인트 복원 P0): 바뀔 파일과 이 폴더에서 도는 터미널을 먼저 보여 주고,
  // 미리 본 뒤 파일이 바뀌었으면 되돌리지 않는다. 되돌린 뒤에는 직전 백업으로 돌아갈 수 있다.
  async function revertTurn(task, entry) {
    const plan = await api.checkpointPreview(task.cwd, task.id, entry.ref);
    if (!plan.restoreCount && !plan.removeCount) {
      window.toast?.('작업 폴더가 이미 그 턴 전 상태와 같습니다.', { kind: 'info', timeout: 4000 });
      return false;
    }
    const sample = (list, count) => list.slice(0, 6).join(', ') + (count > 6 ? ` 외 ${count - 6}개` : '');
    const live = livePanesIn(task.cwd);
    const busy = live.filter(pane => pane.hookState === 'working' || globalThis.hermitAgents?.isAgent?.(pane.launcher));
    const details = [
      ['다시 쓸 파일', plan.restoreCount ? `${plan.restoreCount}개 · ${sample(plan.restore, plan.restoreCount)}` : '없음'],
      ['지울 파일(그 뒤 새로 생김)', plan.removeCount ? `${plan.removeCount}개 · ${sample(plan.remove, plan.removeCount)}` : '없음'],
      ...(live.length ? [['이 폴더의 터미널', `${live.length}개` + (busy.length ? ` (에이전트 ${busy.length}개 포함)` : '')]] : [])
    ];
    const ok = await window.confirmAction?.({
      title: `${entry.label} 이전 상태로 되돌릴까요?`,
      target: task.cwd,
      details,
      note: (busy.length ? '이 폴더에서 에이전트가 실행 중입니다. 작업이 끝났는지 확인하세요. ' : '') +
        '되돌리기 전 상태를 백업하므로 바로 다시 되돌릴 수 있습니다. 미리 본 뒤 파일이 바뀌면 되돌리지 않습니다.',
      confirmLabel: '되돌리기',
      danger: true
    });
    if (ok !== true) return false;
    let result;
    try { result = await api.checkpointRestore(task.cwd, task.id, entry.ref, plan.tree); }
    catch (error) {
      const message = window.ipcMessage?.(error) ?? String(error?.message ?? error);
      if (/미리 본 뒤/.test(message)) { window.toast?.(message, { kind: 'warn', timeout: 8000 }); return false; }
      throw error;
    }
    window.toolsDialog?.close();
    window.refreshGit?.(true);
    window.toast?.(`${entry.label} 이전 상태로 복원했습니다(다시 쓴 파일 ${result.restored}개, 지운 파일 ${result.deleted}개).`, {
      kind: 'info', timeout: 10000,
      action: result.backup ? { label: '직전 상태로', run: () => api.checkpointRestore(task.cwd, task.id, result.backup)
        .then(() => { window.refreshGit?.(true); window.toast?.('되돌리기 전 상태로 돌아갔습니다.', { kind: 'info', timeout: 4000 }); }, window.report) } : undefined
    });
    return true;
  }

  function showTurnHistory(task = window.actionTask?.()) {
    if (!task) { window.status?.('작업 세션을 먼저 선택하세요.'); return; }
    const content = window.toolDialog?.('턴 기록 · ' + task.name);
    if (!content) return;
    const list = [...(turnsByTask.get(task.id) ?? [])].reverse();
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'tool-muted';
      p.textContent = '기록된 턴 체크포인트가 아직 없습니다. 에이전트가 턴을 시작할 때 자동으로 스냅숏을 남깁니다.';
      content.append(p);
      return;
    }
    for (const entry of list) {
      const row = document.createElement('div');
      row.className = 'tool-row tool-list-row';
      const info = document.createElement('span');
      info.textContent = `${entry.label} · ${new Date(entry.at).toLocaleTimeString('ko-KR')}`;
      const revert = document.createElement('button');
      revert.type = 'button';
      revert.textContent = '이 턴 전으로';
      revert.onclick = () => revertTurn(task, entry).catch(error => window.report?.(error));
      row.append(info, revert);
      content.append(row);
    }
  }

  function showQueueDialog(task = window.actionTask?.()) {
    if (!task) { window.status?.('작업 세션을 먼저 선택하세요.'); return; }
    const content = window.toolDialog?.('끝나면 보내기 (대기열) · ' + task.name);
    if (!content) return;
    const note = document.createElement('p');
    note.className = 'tool-muted';
    note.textContent = '에이전트가 현재 턴을 완료하면 아래 요청을 순서대로 하나씩 자동 전송합니다. 입력 대기·실패 시 멈춥니다.';
    const form = document.createElement('form');
    form.className = 'tool-form';
    const textarea = document.createElement('textarea');
    textarea.rows = 3;
    textarea.placeholder = '다음에 보낼 요청을 입력하세요…';
    const addBtn = document.createElement('button');
    addBtn.type = 'submit';
    addBtn.className = 'primary';
    addBtn.textContent = '대기열에 추가';
    form.append(textarea, addBtn);
    form.onsubmit = event => {
      event.preventDefault();
      if (!textarea.value.trim()) return;
      enqueuePrompt(task.id, textarea.value.trim());
      showQueueDialog(task);
    };
    content.append(note, form);
    const list = getQueue(task.id);
    list.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'tool-row tool-list-row';
      const span = document.createElement('span');
      span.textContent = `${index + 1}. ${item.slice(0, 120)}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ghost';
      del.textContent = '취소';
      del.onclick = () => {
        if (busy(task.id)) return;
        queues[task.id] = getQueue(task.id).filter((_, i) => i !== index);
        if (!queues[task.id].length) delete queues[task.id];
        saveQueues();
        showQueueDialog(task);
      };
      row.append(span, del);
      content.append(row);
    });
    textarea.focus();
  }

  // A6: 다른 에이전트에게 검토 맡기기 — 같은 worktree에서 새 에이전트 탭을 열고 리뷰 프롬프트를 붙여 둔다(Enter 금지).
  function showCrossReviewDialog(task = window.actionTask?.()) {
    if (!task) { window.status?.('검토할 작업 세션을 먼저 선택하세요.'); return; }
    const content = window.toolDialog?.('다른 에이전트에게 검토 맡기기 · ' + task.name);
    if (!content) return;
    const base = task.worktree?.base || 'main';
    const prompt = `이 브랜치의 변경(git diff origin/${base}...HEAD)을 리뷰해 주세요. 코드는 고치지 말고 정확성 문제·누락된 경계 조건·테스트 공백을 심각한 순서로 파일:줄과 함께 정리해 주세요.`;
    const info = document.createElement('p');
    info.className = 'tool-muted';
    info.textContent = `같은 폴더(${task.cwd})에서 선택한 에이전트를 열고 리뷰 요청을 붙여 넣습니다(Enter는 직접 누릅니다).`;
    const actions = document.createElement('div');
    actions.className = 'tool-actions';
    for (const [provider, label] of [['claude', 'Claude'], ['codex', 'Codex'], ['agy', 'Antigravity']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label + '로 검토';
      btn.onclick = async () => {
        window.toolsDialog?.close();
        try {
          const pane = await window.openWorkspace?.(task.cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, window.workAreaFor?.());
          if (pane) setTimeout(() => window.ptyBridge?.pasteToActiveTerminal(prompt, { pane, label: '리뷰 요청', submit: false }), 1500);
        } catch (error) { window.report?.(error); }
      };
      actions.append(btn);
    }
    content.append(info, actions);
  }

  function takeQueue(taskId) {
    if (busy(taskId)) return;
    const list = getQueue(taskId);
    if (!list.length) return [];
    delete queues[taskId];
    paused.delete(taskId);
    saveQueues(taskId);
    return [...list];
  }

  function setQueue(taskId, items) {
    const clean = (Array.isArray(items) ? items : []).map(x => String(x ?? '').trim()).filter(Boolean).slice(0, 20);
    if (!taskId || !clean.length) return;
    queues[taskId] = [...getQueue(taskId), ...clean].slice(0, 20);
    saveQueues(taskId);
  }

  window.hermitAgentTurns = {
    reserveTransfer, finishTransfer,
    showTurnHistory,
    revertTurn,
    showQueueDialog,
    showCrossReviewDialog,
    getQueue,
    takeQueue,
    setQueue,
    enqueuePrompt,
    enqueueFront,
    removeAt,
    clearQueue,
    isPaused,
    setPaused,
    dispatchNext,
    recordTurnCheckpoint,
    getTurnCheckpoints: taskId => [...(turnsByTask.get(taskId) ?? [])]
  };
}
