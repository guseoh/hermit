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

export const queueV2Key = 'hermit-agent-queue-v2';
function parseQueueState(state) {
  if (state?.version !== 2 || !state.queues || !Array.isArray(state.holds) || !Array.isArray(state.paused)) throw Error('대기열 형식 오류');
  const ids = new Set();
  for (const rows of Object.values(state.queues)) {
    if (!Array.isArray(rows)) throw Error('대기열 형식 오류');
    for (const item of rows) {
      if (!item?.queueItemId || ids.has(item.queueItemId) || typeof item.text !== 'string') throw Error('대기열 항목 오류');
      ids.add(item.queueItemId);
    }
  }
  return state;
}
// T03 복원: 메인의 권위 기록(durable = api.queueLoad() 결과)과 localStorage 사본 중 버전이 높은 쪽을 쓴다.
// 강제 종료 직전 localStorage가 디스크에 닿지 못했어도 메인 기록이 남는다. 권위 기록이 손상됐으면 사본을 쓰되 모두 멈춘다.
export const maxQueueText = 64 * 1024; // main/queue-store.cjs의 maxText와 같다
export function restoreQueue(storage, durable = null) {
  const raw = storage.getItem(queueV2Key);
  let local = null, localError = null;
  if (raw) { try { local = parseQueueState(JSON.parse(raw)); } catch (error) { localError = error; } }
  const stored = durable?.ok && durable.state ? parseQueueState(durable.state) : null;
  let state;
  if (stored && (!local || (Number(stored.revision) || 0) >= (Number(local.revision) || 0))) state = { ...stored, source: 'durable' };
  else if (local) state = { ...local, source: 'local' };
  else if (localError) throw localError;
  else {
    // v1에는 길이 제한이 없었다 → 64K자 넘는 항목은 앞부분만 남긴다(통째로 두면 이후 모든 저장이 거절됨).
    const queues = Object.fromEntries(Object.entries(loadQueueStore(storage)).map(([id,rows]) =>
      [id,rows.map(text=>({queueItemId:crypto.randomUUID(),text:String(text).slice(0,maxQueueText)}))]));
    state = {version:2, queues, paused:Object.keys(queues).filter(id=>storage.getItem(queueStorageKey+':hold:'+id)), holds:[], source:'v1'};
  }
  // 예전 사본(v1·길이 검사 전 v2)에 64K자 넘는 항목이 있으면 잘라 둔다(통째로 두면 이후 모든 저장이 거절됨).
  state.queues = Object.fromEntries(Object.entries(state.queues).map(([id,rows]) =>
    [id,rows.map(row => row.text.length > maxQueueText ? {...row,text:row.text.slice(0,maxQueueText)} : row)]));
  // A process restart invalidates both PTY identities. Never replay an uncertain write.
  state.paused = [...new Set([...state.paused,...state.holds.map(([,hold])=>hold.from),...(state.pending || [])])];
  state.holds = [];
  if (durable && durable.ok === false && durable.error === 'corrupt') {
    state.paused = [...new Set([...state.paused, ...Object.keys(state.queues)])];
    state.recovered = 'corrupt';
  }
  return state;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  const api = window.workbench;
  let blocked = false;
  let state;
  let durable = null;
  try { durable = api?.queueLoad?.() ?? null; } catch { durable = { ok: false, error: 'read-failed' }; }
  try { state = restoreQueue(localStorage, durable); }
  catch {
    blocked = true;
    state = {queues:{},paused:[],holds:[]};
    window.toast?.('저장된 대기열을 읽을 수 없어 전송을 중단했습니다. 원본 기록은 유지됩니다.',{kind:'error'});
  }
  let revision = Number(state.revision) || 0;
  // 메인 권위 기록의 마지막 성공 버전(expectedRevision). 읽지 못했으면 메인 쪽 값을 모른다(null).
  let durableRevision = durable?.ok ? (durable.state ? Number(durable.state.revision) || 0 : null) : null;
  if (state.recovered === 'corrupt') window.toast?.('대기열 기록이 손상되어 보존한 뒤 마지막 사본을 읽었습니다. 모든 대기열을 멈췄습니다.', { kind: 'error', timeout: 10000 });
  let queues = state.queues, paused = new Set(state.paused), holds = new Map(state.holds);
  const turnsByTask = new Map(), sending = new Set(), pending = new Set();
  // 완료 뒤 예약했지만 아직 붙여 넣지 않은 자동 전송(작업 ID → 타이머). 인계·삭제가 오면 취소한다.
  const scheduled = new Map();
  function cancelScheduled(id) {
    if (!scheduled.has(id)) return false;
    clearTimeout(scheduled.get(id));
    scheduled.delete(id);
    sending.delete(id);
    return true;
  }
  const busy = id => blocked || holds.has(id) || [...holds.values()].some(h => h.from === id);
  const items = id => queues[id] ?? [];
  const getQueue = id => items(id).map(item=>item.text);
  const isPaused = id => !!id && (paused.has(id) || busy(id));

  function emitQueueChanged(taskId) {
    document.dispatchEvent(new CustomEvent('hermit-turns-queue-changed', { detail: { taskId } }));
  }

  // One synchronous replacement commits ownership, holds and pause flags together.
  function commit(change,...affected) {
    if (blocked) return false;
    const before = [queues,paused,holds];
    queues = {...queues}; paused = new Set(paused); holds = new Map(holds);
    try {
      change();
      const snapshot = {version:2,revision:revision + 1,queues,paused:[...paused],holds:[...holds],pending:[...pending]};
      // 권위 기록 먼저: 메인이 디스크 교체까지 끝냈다고 답해야 커밋이 성립한다.
      if (api?.queueSave) {
        const saved = api.queueSave(snapshot, durableRevision);
        if (!saved?.ok) throw Error(saved?.error ?? 'write-failed');
        durableRevision = saved.revision;
      }
      // localStorage는 이전 버전 복귀용 사본이다. 메인 기록이 있으면 여기서 실패해도 커밋은 성립한다.
      // 메인 기록이 없는 환경(단위 시험·구버전 preload)에서는 localStorage가 권위 기록이다.
      if (api?.queueSave) { try { localStorage.setItem(queueV2Key,JSON.stringify(snapshot)); } catch {} }
      else localStorage.setItem(queueV2Key,JSON.stringify(snapshot));
      revision = snapshot.revision;
    } catch {
      [queues,paused,holds] = before;
      window.toast?.('대기열 저장 실패 · 이전 목록을 유지합니다.',{kind:'error'});
      return false;
    }
    affected.forEach(emitQueueChanged);
    return true;
  }
  if (!blocked && commit(()=>{})) {
    try { localStorage.removeItem(queueStorageKey); } catch {}
  }
  function reserveTransfer(from,to) {
    // 예약만 된 자동 전송은 인계가 이긴다(아직 붙여 넣지 않았다). 붙여 넣는 중이면 그 결과를 기다린다.
    if (!pending.has(from)) cancelScheduled(from);
    if (!pending.has(to)) cancelScheduled(to);
    const held = items(from);
    if (busy(from) || busy(to) || from === to || sending.has(from) || sending.has(to)) return false;
    if (!held.length) return true;
    if (held.length + items(to).length > 20 || held.some(i=>/^\/model\s/.test(i.text))) return false;
    return commit(()=>holds.set(to,{from,held}),from,to);
  }
  function finishTransfer(to,accepted) {
    const h = holds.get(to);
    if (!h) return;
    const next = accepted === true && transferQueue(queues,h.from,to,h.held);
    return commit(()=>{
      if (next) {
        queues = next;
        if (paused.has(h.from)) paused.add(to);
        if (!queues[h.from]) paused.delete(h.from);
      } else if (accepted !== false) paused.add(h.from);
      holds.delete(to);
    },h.from,to);
  }
  function setPaused(id,value) {
    if (!id || busy(id)) return false;
    return commit(()=>value ? paused.add(id) : paused.delete(id),id);
  }
  function append(id,texts,front=false) {
    if (!id || !texts.length || blocked) return false;
    // 메인 저장소가 64K자 넘는 항목을 거절하므로(그러면 이후 모든 저장이 실패) 여기서 막는다.
    if (texts.some(text => text.length > maxQueueText)) {
      window.toast?.('대기열 요청이 너무 깁니다(64K자 넘음). 파일로 저장해 경로를 보내세요.',{kind:'warn'});
      return false;
    }
    if (items(id).length+texts.length > 20 || holds.has(id) || (front && (busy(id)||sending.has(id)))) {
      window.toast?.('대기열이 가득 찼거나 이동 중입니다. 요청을 추가하지 않았습니다.',{kind:'warn'});
      return false;
    }
    const added = texts.map(text=>({queueItemId:crypto.randomUUID(),text}));
    return commit(()=>{queues[id] = front ? [...added,...items(id)] : [...items(id),...added];},id);
  }
  function enqueuePrompt(id,prompt) { return append(id,[String(prompt ?? '').trim()].filter(Boolean)); }
  function enqueueFront(id,prompt) { return append(id,[String(prompt ?? '').trim()].filter(Boolean),true); }
  function removeAt(id,index) {
    if (!pending.has(id)) cancelScheduled(id);
    if (busy(id) || sending.has(id) || !Number.isInteger(index) || !items(id)[index]) return false;
    return commit(()=>{
      queues[id] = items(id).filter((_,i)=>i!==index);
      if (!queues[id].length) {delete queues[id];paused.delete(id);}
    },id);
  }
  function clearQueue(id) {
    if (id && !pending.has(id)) cancelScheduled(id);
    if (!id || busy(id) || sending.has(id)) return false;
    return commit(()=>{delete queues[id];paused.delete(id);},id);
  }

  function dispatchNext(task, pane, delayMs = 400) {
    if (!task?.id || !getQueue(task.id).length || sending.has(task.id) || isPaused(task.id)) return false;
    const execution = pane?.runId;
    const head = items(task.id)[0];
    const usable = () => !!(pane?.running && !pane.exited && pane.runId === execution &&
      !['missing','returned'].includes(pane.agentState) && !isPaused(task.id) &&
      items(task.id)[0] === head && (!pane.tab?.task || pane.tab.task.id === task.id));
    const keep = () => {
      window.toast?.(`${task.name} · 터미널이 닫혀 대기열(${getQueue(task.id).length}개)을 보내지 않고 남겨 두었습니다.`, { kind: 'warn', timeout: 6000 });
    };
    if (!usable()) { keep(); return false; }
    sending.add(task.id);
    scheduled.set(task.id, setTimeout(async () => {
      scheduled.delete(task.id);
      try {
        if (isPaused(task.id) || ['missing','returned'].includes(pane.agentState)) return;
        if (!usable()) { keep(); return; }
        const nextPrompt = head.text;
        pending.add(task.id);
        if (!commit(()=>{})) {pending.delete(task.id); return;}
        let pasted = false;
        const sent = await window.ptyBridge?.pasteToActiveTerminal(nextPrompt, {pane, guard:usable, label:'대기열 후속 요청',submit:true,waitForSubmit:true,focus:false,onPasted:()=>{pasted = true;}});
        pending.delete(task.id);
        if (!sent && pasted) {
          // 붙여 넣었지만 Enter를 확인하지 못함(사용자가 직접 Enter): 이 요청은 이미 터미널에 있으므로 대기열에서 빼고 멈춘다.
          // 남겨 두면 다시 시작할 때 같은 요청을 한 번 더 보낸다.
          if (!commit(()=>{
            queues[task.id] = items(task.id).filter(row=>row.queueItemId !== head.queueItemId);
            if (queues[task.id].length) paused.add(task.id); else {delete queues[task.id];paused.delete(task.id);}
          },task.id)) {paused.add(task.id);emitQueueChanged(task.id);}
          return;
        }
        if (!sent) {
          // A failed disk write must not re-enable automatic dispatch in memory.
          // The last durable snapshot still has the pending marker for restart.
          if (!setPaused(task.id,true)) {
            paused.add(task.id);
            emitQueueChanged(task.id);
          }
          keep();
          return;
        }
        if (!commit(()=>{
          queues[task.id] = items(task.id).filter(row=>row.queueItemId !== head.queueItemId);
          if (!queues[task.id].length) {delete queues[task.id];paused.delete(task.id);}
        },task.id)) {paused.add(task.id);emitQueueChanged(task.id);}
        const modelCmd = /^\/model\s+([A-Za-z0-9._:-]{1,64})$/.exec(nextPrompt.trim());
        if (modelCmd) window.hermitModelSwitch?.onModelSwitchDispatched?.(pane, modelCmd[1]);
      } catch (error) {
        pending.delete(task.id);
        paused.add(task.id);
        commit(()=>{},task.id);
        window.report?.(error);
      } finally {
        sending.delete(task.id);
      }
    }, delayMs));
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
    if (event.detail?.evidence === 'osc') return; // 상태 신호만으로는 다음으로 넘기지 않는다. 훅이 확인하면 다시 온다.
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
      commit(()=>{},task.id);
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
      if (!enqueuePrompt(task.id, textarea.value.trim())) return;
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
        if (!removeAt(task.id,index)) return;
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
    if (busy(taskId)) return [];
    const list = getQueue(taskId);
    if (!list.length) return [];
    if (!clearQueue(taskId)) return [];
    return [...list];
  }

  function setQueue(taskId, items) {
    return append(taskId,(Array.isArray(items) ? items : []).map(x=>String(x ?? '').trim()).filter(Boolean));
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
    isScheduled: id => scheduled.has(id),
    snapshotForTest: () => ({ revision, durableRevision, queues: structuredClone(queues), paused: [...paused], holds: [...holds.keys()], pending: [...pending], scheduled: [...scheduled.keys()] }),
    recordTurnCheckpoint,
    getTurnCheckpoints: taskId => [...(turnsByTask.get(taskId) ?? [])]
  };
}
