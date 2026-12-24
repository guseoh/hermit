// 오른쪽 검토 패널 맨 위 머리줄(설계 §3.6): 지금 포커스한 터미널 한 줄(상태 기호 · 에이전트 · 프로젝트 · 브랜치)과 ⋯ 메뉴.
// 메뉴에 노트·작업 메모·검증·채팅·PR·이어받기·경로 복사를 모은다. 검증 결과가 있을 때만 둘째 줄에 보인다.
// 전역 스크립트(renderer/workspace·workbench-tools.js)의 함수(actionTask, runtime, chooseTask, openReview, newNote 등)를 쓴다.
import { formatReasonText } from '../core/sidebar-model.mjs';
import { agoText, durationText, minutesText } from '../core/time-format.mjs';
import { CHECK_REASONS, checkState, countText, verificationRecord } from '../core/check-report.mjs';

// 검증 결과 한 줄. 기록이 없으면 '검증 기록 없음'.
// check: 검증한 뒤 작업 트리가 바뀌었으면 true(결과가 지금 코드의 근거가 아니다)이거나, checkState()가 돌려준 상태.
export function verificationLine(verification, now = Date.now(), check = false) {
  const stale = check === true;
  if (check && check !== true) {
    if (!verification) return '검증 · ' + check.label;
    const past = check.state === 'changed' ? '지난 결과 ' + verification.result : check.detail;
    return ['검증', verification.profile, check.label, Number.isFinite(verification.at) && check.state !== 'running' ? agoText(verification.at, now) : '', past, check.state === 'changed' ? '' : countText(verification.counts)].filter(Boolean).join(' · ');
  }
  if (!verification) return '검증 기록 없음';
  const parts = [verification.profile, verification.result].filter(Boolean);
  if (Number.isFinite(verification.at)) {
    parts.push(agoText(verification.at, now));
  }
  if (stale) parts.push('이전 코드 — 다시 실행 필요');
  return '검증 · ' + (parts.join(' · ') || '결과 없음');
}

// 검증 근거(Phase 3): 어느 worktree·HEAD·작업 트리에서 무엇을 돌렸고 언제 어떻게 끝났는지. 툴팁·보내기에 쓴다.
export function verificationEvidence(verification) {
  if (!verification) return '';
  const short = value => value ? String(value).slice(0, 8) : '없음';
  return [
    verification.runId && '실행 ' + verification.runId,
    verification.worktree && 'worktree ' + verification.worktree,
    verification.branch !== undefined && '브랜치 ' + (verification.branch || '분리된 HEAD'),
    verification.head !== undefined && 'HEAD ' + short(verification.head),
    verification.tree && '작업 트리 ' + short(verification.tree),
    verification.command && '명령 ' + verification.command,
    verification.result && '결과 ' + verification.result + (Number.isFinite(verification.duration) ? ' (' + durationText(verification.duration) + ')' : ''),
    CHECK_REASONS[verification.reason] && '까닭 ' + CHECK_REASONS[verification.reason],
    countText(verification.counts),
    Number.isFinite(verification.exitCode) && '종료 코드 ' + verification.exitCode,
    Number.isFinite(verification.at) && '시각 ' + new Date(verification.at).toLocaleString()
  ].filter(Boolean).join('\n');
}

// 실패한 검증을 에이전트에게 보낼 글: 근거와 출력 끝부분.
export function verificationFailureMessage(verification, maxOutput = 4000) {
  const output = String(verification?.output ?? '').trim();
  const tail = output.length > maxOutput ? '…\n' + output.slice(-maxOutput) : output;
  return '검증이 실패했습니다. 원인을 찾아 고쳐 주세요.\n\n' + verificationEvidence(verification) + '\n\n```\n' + (tail || '(출력 없음)') + '\n```\n';
}

export function formatRunning(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  return ms < 60000 ? '방금 시작' : minutesText(ms) + '째';
}

// 작업에 연결한 노트 목록에 더한다(같은 파일은 한 번, 최근 것이 앞, 최대 20개).
export function addNoteRef(refs, file, name, at = Date.now()) {
  const key = String(file).toLowerCase();
  const list = Array.isArray(refs) ? refs.filter(ref => ref && typeof ref.file === 'string' && ref.file.toLowerCase() !== key) : [];
  return [{ file, name: name || String(file).split(/[\\/]/).at(-1), at }, ...list].slice(0, 20);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const header = document.createElement('section');
  header.id = 'review-task-header';
  header.className = 'review-task-header';
  header.dataset.sidebarContent = '';
  header.setAttribute('aria-label', '고른 작업');
  header.hidden = true;
  // U4-D: 패널 머리줄(40px)이 5칸 통합 탭 줄 위에 온다.
  document.querySelector('#results-panel > .review-tabs')?.before(header);

  // U4-D·6D·멀티 에이전트 스코프: 전체 플릿 모드(fleetMode) ↔ 개별 패인 고정/추적 모드 전환.
  let pinnedPaneId = null;
  let closedPinnedSnapshot = null;
  let lastPinned;
  let fleetMode = false;

  function getPinnedPane() {
    if (!pinnedPaneId) return null;
    const p = typeof panes !== 'undefined' ? panes.get(pinnedPaneId) : null;
    if (!p) {
      if (!closedPinnedSnapshot) {
        closedPinnedSnapshot = { id: pinnedPaneId, closedAt: Date.now(), ...lastPinned };
      }
      return null;
    }
    closedPinnedSnapshot = null;
    lastPinned = { name: p.tab?.name || p.launcher, cwd: p.cwd };
    return p;
  }

  function paneIndexOf(pane) {
    const panel = pane?.tab?.workArea?.panel;
    return panel ? leaves().indexOf(panel) + 1 : 0;
  }

  function syncPinnedConsumers() {
    render();
    document.dispatchEvent(new CustomEvent('hermit-review-scope-change', { detail: { fleetMode, pinnedPaneId } }));
    if (typeof syncSelectedTerminal === 'function') syncSelectedTerminal();
    if (typeof renderResults === 'function') renderResults();
    if (typeof resetGit === 'function') resetGit();
    if (typeof window.refreshFilesView === 'function') window.refreshFilesView(false);
    if (typeof window.refreshGitHub === 'function') window.refreshGitHub();
  }

  function setFleetMode(on) {
    const next = Boolean(on);
    const hadPin = Boolean(pinnedPaneId || closedPinnedSnapshot);
    if (next) {
      pinnedPaneId = null;
      closedPinnedSnapshot = null;
    }
    if (fleetMode === next && !hadPin) return;
    fleetMode = next;
    syncPinnedConsumers();
  }

  function selectPaneScope(pane) {
    if (!pane?.id) return;
    fleetMode = false;
    closedPinnedSnapshot = null;
    const activePane = typeof currentPane === 'function' ? currentPane() : null;
    // 이미 포커스된 패인을 눌렀을 때는 추적 모드로, 다른 패인을 눌렀을 때는 자동 고정한다.
    if (activePane && activePane.id === pane.id && pinnedPaneId === pane.id) {
      pinnedPaneId = null;
    } else if (activePane && activePane.id !== pane.id) {
      pinnedPaneId = pane.id;
    } else {
      pinnedPaneId = null;
    }
    syncPinnedConsumers();
  }

  function unpin() {
    if (!pinnedPaneId && !closedPinnedSnapshot) return;
    pinnedPaneId = null;
    closedPinnedSnapshot = null;
    syncPinnedConsumers();
  }

  function togglePin(pane) {
    fleetMode = false;
    if (pinnedPaneId && (!pane || pinnedPaneId === pane.id)) {
      unpin();
      return;
    }
    if (!pane?.id) return;
    pinnedPaneId = pane.id;
    closedPinnedSnapshot = null;
    syncPinnedConsumers();
  }

  window.hermitReviewPin = {
    getPane: getPinnedPane,
    isPinned: () => Boolean(getPinnedPane()),
    isFleetMode: () => Boolean(fleetMode),
    setFleetMode,
    selectPaneScope,
    hasClosedPin: () => Boolean(closedPinnedSnapshot),
    closedSnapshot: () => closedPinnedSnapshot,
    onClose: syncPinnedConsumers,
    pinnedId: () => pinnedPaneId,
    toggle: togglePin,
    unpin,
    paneIndexOf
  };

  const sameFolder = (a, b) => String(a ?? '').replace(/[\\/]+$/, '').toLowerCase() === String(b ?? '').replace(/[\\/]+$/, '').toLowerCase();
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const middle = (text, max) => text.length <= max ? text : text.slice(0, Math.ceil((max - 1) / 2)) + '…' + text.slice(text.length - Math.floor((max - 1) / 2));

  // 노트: 작업에 연결한 노트를 열거나, 이 작업에 연결되는 새 노트를 만든다.
  function noteEntries(task) { return (task.noteRefs ?? []).filter(ref => ref?.file); }
  function openNoteRef(ref) {
    showNote({ id: crypto.randomUUID(), file: ref.file, name: ref.name, text: '' }, workAreaFor());
  }
  function newTaskNote(task) {
    const tab = newNote(workAreaFor());
    tab.taskId = task.id;
    return tab;
  }

  // 검증: 이 폴더의 실행 프로필로 돌리고 결과를 작업에 남긴다(프로필이 여럿이면 고른다).
  let verifying = null;
  async function runVerification(task, profile) {
    verifying = task.id;
    render();
    try {
      const evidence = await api.workEvidence(task.cwd).catch(() => null);
      let result;
      try { result = await api.verifyProfile(task.cwd, profile.command, undefined, { needs: profile.needs }); }
      catch (error) { result = { result: '판정 불가', output: ipcMessage(error) }; }
      task.verification = verificationRecord(result, { profile, cwd: task.cwd, evidence, id: crypto.randomUUID() });
      freshness.set(task.id, { tree: task.verification.treeAfter ?? task.verification.tree, at: Date.now() });
      persist();
      // 리뷰 산출물(Phase 5): 검증 로그를 그때의 코드 상태와 함께 남긴다.
      window.hermitArtifacts?.saveVerification(task, task.verification);
      const failed = result.result === '실패';
      toast([profile.name, result.result, CHECK_REASONS[result.reason], countText(result.counts)].filter(Boolean).join(' · '), { kind: result.result === '통과' ? 'info' : 'warn', timeout: failed ? 8000 : 4000,
        ...(failed ? { action: { label: '에이전트에 보내기', run: () => sendVerificationFailure(task) } } : {}) });
    } finally {
      verifying = null;
      render();
    }
  }
  // 검증 유효성: 기록한 작업 트리 지문과 지금 지문을 비교한다(10초마다 한 번만 묻는다).
  const freshness = new Map(); // task.id → { tree, at, req }
  let asyncReqSeq = 0;
  // 지금 트리의 지문. 아직 대조하지 않았으면 undefined이고, 화면은 그동안 통과라고 하지 않는다.
  function currentTree(task, ask = true) {
    if (!task.verification?.tree) return undefined;
    const known = freshness.get(task.id);
    if (ask && (!known || Date.now() - known.at > 10000)) {
      const req = ++asyncReqSeq;
      freshness.set(task.id, { tree: known?.tree, at: Date.now(), req });
      const targetId = task.id;
      const targetCwd = task.cwd;
      api.workEvidence(targetCwd).then(evidence => {
        if (freshness.get(targetId)?.req !== req || !evidence?.tree) return;
        const changed = evidence.tree !== freshness.get(targetId)?.tree;
        freshness.set(targetId, { tree: evidence.tree, at: Date.now(), req });
        if (changed) schedule();
      }, () => {});
    }
    return freshness.get(task.id)?.tree;
  }
  // 검사 상태는 이 함수 하나에서 정한다. ask: false면 새로 묻지 않는다(목록의 모든 줄이 git을 부르지 않게).
  function checkOf(task, { ask = true } = {}) {
    const profiles = loadToolSettings(runProfilesKey)[terminalFolderKey(task.worktree?.root ?? task.cwd)] ?? [];
    return checkState(task.verification, { running: verifying === task.id, registered: profiles.length > 0, current: currentTree(task, ask),
      profile: profiles.find(profile => profile.name === task.verification?.profile) });
  }
  const verificationStale = task => checkOf(task).state === 'changed';
  // 변경 수를 새로 읽었는데 그 폴더의 변경이 달라졌으면, 다시 대조할 때까지 지난 통과를 미뤄 둔다.
  const folderMarks = new Map();
  document.addEventListener('hermit-git-status', event => {
    const { cwd, snapshot } = event.detail ?? {};
    if (!cwd || !snapshot) return;
    const mark = JSON.stringify([snapshot.head, snapshot.totals, snapshot.files?.length]), was = folderMarks.get(cwd);
    folderMarks.set(cwd, mark);
    if (was === undefined || was === mark) return;
    for (const task of tasks) if (task.verification && task.id !== verifying && sameFolder(task.cwd, cwd)) freshness.delete(task.id);
    schedule();
  });

  async function sendVerificationFailure(task) {
    if (!task.verification) return;
    const tab = await openTaskSession(task);
    const pane = tab?.activePane;
    if (!pane) { toast('작업 에이전트 터미널을 열지 못했습니다.', { kind: 'warn' }); return; }
    const delivered = await window.ptyBridge.pasteToActiveTerminal(verificationFailureMessage(task.verification), { pane, label: '검증 실패 · ' + (task.verification.profile ?? '') });
    if (delivered) window.hermitDeliveries?.record({ kind: 'verify', label: task.verification.profile ?? '', pane, task });
  }

  // worktree 준비 상태(Phase 3): 브랜치·Worktree·정션·환경 단계. 작업마다 30초 동안 기억한다.
  const readiness = new Map(); // task.id → { at, value, pending, req }
  function worktreeStages(task, force = false) {
    if (!task?.worktree) return null;
    const known = readiness.get(task.id);
    if (force || !known || (!known.pending && Date.now() - known.at > 30000)) {
      const req = ++asyncReqSeq;
      const targetId = task.id;
      readiness.set(targetId, { ...known, pending: true, at: Date.now(), req });
      api.worktreeReadiness(task.cwd).then(value => {
        if (readiness.get(targetId)?.req !== req) return;
        readiness.set(targetId, { value, at: Date.now(), pending: false, req });
        schedule();
      }, () => {
        if (readiness.get(targetId)?.req !== req) return;
        readiness.set(targetId, { ...readiness.get(targetId), pending: false });
      });
    }
    return readiness.get(task.id)?.value ?? null;
  }

  // 같은 worktree 검증 셀:에이전트와 같은 폴더에서 PowerShell을 연다(작업에 붙은 탭이 아닌 별도 터미널).
  function openVerifyShell(task) {
    openWorkspace(task.cwd, 'shell', undefined, undefined, workAreaFor());
  }

  function verifyMenu(task, anchor) {
    const profiles = loadToolSettings(runProfilesKey)[terminalFolderKey(task.worktree?.root ?? task.cwd)] ?? [];
    if (!profiles.length) { toast('이 폴더의 실행 프로필이 없습니다. 실행 프로필에 테스트 명령을 추가하세요.', { kind: 'warn' }); return; }
    if (profiles.length === 1) { runVerification(task, profiles[0]); return; }
    const rect = anchor.getBoundingClientRect();
    showContextMenu(profiles.map(profile => [profile.name, () => runVerification(task, profile)]), rect.left, rect.bottom + 2, '검증 프로필');
  }

  // 전달 기록: 이 작업이 받거나 보낸 전달과 단계(전달됨·확인됨·실행됨) 시각.
  function showDeliveries(task) {
    const content = toolDialog('전달 기록 · ' + task.name);
    const list = el('ol', 'delivery-list');
    const time = at => at ? new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
    for (const item of window.hermitDeliveries.forTask(task.id)) {
      const other = window.findTaskById(item.fromTaskId === task.id ? item.toTaskId : item.fromTaskId);
      const row = el('li', 'delivery-row');
      row.dataset.state = item.state;
      row.append(el('strong', '', (item.fromTaskId === task.id ? '보냄 → ' : '받음 ← ') + (other?.name ?? '이 작업') + ' · ' + window.hermitDeliveries.describe(item)),
        el('small', '', '전달됨 ' + time(item.at) + ' · 확인됨 ' + time(item.acceptedAt) + ' · 실행됨 ' + time(item.doneAt)));
      if (item.kind === 'handoff' && ['pasted','uncertain','sent'].includes(item.state)) {
        const source = window.findTaskById(item.fromTaskId);
        if (source) {
          const review = el('button', 'ghost', '원본 대기열 확인');
          review.onclick = () => {
            if (!window.hermitDeliveries.release(item.id)) {
              toast('대기열을 저장하지 못했습니다. 기록을 확인하세요.', {kind:'warn'});
              return;
            }
            window.hermitAgentTurns.showQueueDialog(source);
          };
          row.append(review);
        }
      }
      list.append(row);
    }
    content.append(el('p', 'tool-muted', '확인됨 = 받은 에이전트가 전달 뒤 턴을 시작함, 실행됨 = 그 턴이 끝남. Enter로 제출하기 전에는 대기열을 넘기지 않습니다. 원본 대기열을 확인하면 미확인 인계를 중단합니다.'), list);
  }

  function goPullRequest(task) {
    const pr = runtime(task).pullRequest;
    if (pr) window.refreshPullRequest?.(task).catch(() => {}); // 지난 상태로 병합을 권하지 않게 새로 읽는다
    if (pr && window.openPullRequestTab && task.cwd) window.openPullRequestTab({ cwd: task.cwd, repository: pr.repository, number: pr.number, title: pr.title ?? '' });
    else if (pr) api.githubOpen(pr.repository, pr.number).catch(report);
    else openReview('github');
  }

  // 머리줄이 보여 주는 터미널: 고정된 패인이 있으면 그 패인, 없으면 지금 포커스한 터미널.
  function shownItem() {
    const items = typeof terminalItems === 'function' ? terminalItems() : [];
    const pinned = getPinnedPane();
    if (pinned) {
      const found = items.find(item => item.pane === pinned);
      if (found) return found;
    }
    if (closedPinnedSnapshot || ['document','chat'].includes(window.hermitSelection?.get()?.view?.kind)) return null;
    // 포커스한 패널의 터미널이 먼저다(전역 active는 스크래치·다른 패널을 가리킬 수 있다).
    const inScratch = document.getElementById('floating-terminal')?.contains(document.activeElement);
    const pane = inScratch ? currentPane() : focusedPanel?.terminalTab?.activePane ?? currentPane();
    const task = actionTask();
    return items.find(item => item.pane && item.pane === pane) ??
      (task ? items.find(item => item.task === task) : null) ?? null;
  }

  function menuEntries(item) {
    const task = item.task;
    const entries = [['이 터미널로 이동', () => goToTerminal(item)], ['자동 전환 복원', () => window.hermitDock.follow()]];
    if (task) {
      const notes = noteEntries(task);
      entries.push(null,
        ...notes.slice(0, 6).map(ref => ['노트 · ' + ref.name, () => openNoteRef(ref)]),
        ['새 노트', () => newTaskNote(task)],
        ['작업 메모', () => openTaskMemo(task).catch(report)],
        null,
        [verifying === task.id ? '검증 중…' : '검증 실행', () => verifyMenu(task, header.querySelector('.review-header-more')), verifying === task.id],
        ['같은 worktree에서 PowerShell 열기', () => openVerifyShell(task)],
        ...(task.worktree ? [['worktree 준비 상태 다시 확인', () => worktreeStages(task, true)]] : []),
        ...(task.verification?.result === '실패' ? [['검증 실패를 에이전트에 보내기', () => sendVerificationFailure(task).catch(report)]] : []),
        ...(task.verification ? [['검증 근거 복사', async () => { await api.copy(verificationEvidence(task.verification)); toast('검증 근거를 복사했습니다.', { kind: 'info', timeout: 2000 }); }]] : []),
        [task.chatLinks?.length ? '채팅 열기' : '채팅 열기·보내기', () => window.hermitChat?.openTaskChat(task)]);
      const pr = runtime(task).pullRequest;
      if (pr) entries.push(['PR #' + pr.number + ' 열기', () => goPullRequest(task)]);
      // 동적 위임(delegate.mjs): 맡기기, 위임받은 작업이면 결과 돌려주기. 전달 기록(deliveries.mjs).
      entries.push(null, ['다른 에이전트에 위임…', () => window.hermitDelegate?.open(task)]);
      if (task.delegateOf) entries.push([task.delegateReturnedAt ? '결과를 원래 작업에 다시 전달' : '결과를 원래 작업에 전달', () => window.hermitDelegate?.returnResult(task).catch(report)]);
      if (window.hermitDeliveries?.forTask(task.id).length) entries.push(['전달 기록', () => showDeliveries(task)]);
      const recover = window.hermitHandoff?.actions(task) ?? [];
      if (recover.length) entries.push(null, ...recover);
      // 에이전트 간 메시지(messages.mjs)와 리뷰 산출물(artifacts.mjs), Phase 5.
      entries.push(['다른 작업에 메시지…', () => window.hermitMessages?.open(task)]);
      const waiting = window.hermitMessages?.replyable(task.id) ?? [];
      if (waiting.length) entries.push(['받은 메시지에 답장 (' + waiting.length + ')', () => window.hermitMessages?.reply(task).catch(report)]);
      if (window.hermitMessages?.forTask(task.id).length) entries.push(['메시지 기록', () => window.hermitMessages?.show(task)]);
      entries.push(['리뷰 산출물', () => window.hermitArtifacts?.open(task).catch(report)]);
    } else {
      entries.push(null, ['새 노트', () => newNote(workAreaFor())]);
    }
    if (item.pane) entries.push(null, ['다른 에이전트로 이어받기…', () => openHandoff(task ?? item.pane)]);
    if (item.cwd) entries.push(['폴더 경로 복사', async () => { await api.copy(item.cwd); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }]);
    return entries;
  }

  // 둘째 줄: 상태(또는 이유) · 실행 시간. 예전에는 아래에 '지금 터미널' 카드가 따로 있어 이름·폴더를 두 번 보였다.
  function statusText(item, displayState) {
    const label = window.hermitGlyphs?.stateDisplayLabel?.(displayState) ?? item.state ?? '';
    return [formatReasonText(item, { displayState, now: Date.now() }) || label, item.pane && formatRunning(Date.now() - (item.pane.openedAt ?? Date.now()))].filter(Boolean).join(' · ');
  }
  function statusLine(item, displayState) {
    const line = el('span', 'review-task-status', statusText(item, displayState));
    line.dataset.state = item.state ?? 'idle';
    return line;
  }
  // 5초마다 글자만 바꾼다(메뉴·고정 단추의 포커스를 건드리지 않는다). 상태가 바뀌었으면 머리줄을 다시 그린다.
  setInterval(() => {
    if (document.hidden || header.hidden || document.getElementById('results-panel')?.dataset.collapsed === 'true') return;
    const line = header.querySelector('.review-task-status'), item = line && shownItem();
    if (!item) return;
    if (line.dataset.state !== (item.state ?? 'idle')) { schedule(); return; }
    const text = statusText(item, window.hermitGlyphs?.glyphState ? window.hermitGlyphs.glyphState(item) : item.state);
    if (line.textContent !== text) line.textContent = text;
  }, 5000);

  // 상단 멀티 에이전트 스코프 필 스위처: [전체 (N)] [#1 ✦ ...] [#2 ✳ ...]
  function buildFleetSwitcher(currentItem) {
    const items = typeof terminalItems === 'function' ? terminalItems().filter(it => it.pane && !it.pane.exited) : [];
    const bar = el('div', 'review-fleet-bar');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '검토 대상 에이전트 전환');

    const pills = el('div', 'review-fleet-pills');
    const allBtn = el('button', 'review-fleet-pill review-fleet-all');
    allBtn.type = 'button';
    allBtn.setAttribute('role', 'tab');
    allBtn.setAttribute('aria-selected', String(fleetMode));
    allBtn.setAttribute('aria-pressed', String(fleetMode));
    allBtn.title = '모든 활성 에이전트의 관제·변경·결과를 통합 보기';
    const allIco = el('span', 'review-fleet-ico');
    window.setPanelIconSvg?.(allIco, 'layers');
    const allLabel = el('span', 'review-fleet-label', '전체');
    const allCount = el('span', 'review-fleet-count', String(items.length));
    allBtn.append(allIco, allLabel, allCount);
    const hasWaiting = items.some(it => it.state === 'waiting');
    const hasFailed = items.some(it => it.state === 'failed');
    if (hasWaiting || hasFailed) {
      const alertDot = el('span', 'review-fleet-dot');
      alertDot.dataset.state = hasWaiting ? 'waiting' : 'failed';
      allBtn.append(alertDot);
    }
    allBtn.onclick = () => setFleetMode(true);
    pills.append(allBtn);

    const activePane = typeof currentPane === 'function' ? currentPane() : null;
    const pinnedPane = getPinnedPane();
    for (const it of items.slice(0, 8)) {
      const num = paneIndexOf(it.pane);
      const selected = !fleetMode && currentItem && currentItem.pane === it.pane;
      const isPinnedThis = Boolean(pinnedPane && pinnedPane === it.pane);
      const pill = el('button', 'review-fleet-pill');
      pill.type = 'button';
      pill.setAttribute('role', 'tab');
      pill.setAttribute('aria-selected', String(selected));
      pill.setAttribute('aria-pressed', String(selected));
      pill.dataset.state = it.state || 'idle';
      if (isPinnedThis) pill.dataset.pinned = 'true';
      const labelName = it.customName || it.task?.name || it.project || window.hermitTerminalModel?.agentLabel(it.agent) || it.name;
      pill.title = `${num ? '#' + num + ' ' : ''}${labelName}${it.branch ? ' · ' + it.branch : ''}\n클릭: 이 세션 검토 · 더블클릭: 터미널로 이동`;
      const mark = window.hermitGlyphs?.agentTile?.(it.agent, { size: 13, tile: false });
      if (mark) pill.append(mark);
      if (num > 0) pill.append(el('span', 'review-fleet-num', '#' + num));
      pill.append(el('span', 'review-fleet-label', middle(labelName, 16)));
      if (it.state && it.state !== 'idle') {
        const dot = el('span', 'review-fleet-dot');
        dot.dataset.state = it.state;
        pill.append(dot);
      }
      pill.onclick = () => {
        if (it.pane === activePane && !fleetMode && !pinnedPane) {
          // 이미 추적 중인 활성 패인을 다시 누르면 고정 토글
          togglePin(it.pane);
        } else {
          selectPaneScope(it.pane);
        }
      };
      pill.ondblclick = () => { if (typeof goToTerminal === 'function') goToTerminal(it); };
      pills.append(pill);
    }
    bar.append(pills);
    return bar;
  }

  // 새 화면은 대상 줄을 비우지 않는다: 채팅이면 그 채팅, 문서면 마지막으로 보던 터미널.
  function nextItem() {
    const tab = workAreaFor()?.current;
    if (tab?.isAgentChat) return chatItemFor(tab);
    const pane = panes.get(window.hermitReviewExecution?.lastPaneId?.());
    return pane && !pane.exited ? paneItem(pane) : null;
  }

  function render() {
    const next = window.hermitUi?.isNext();
    const item = shownItem() ?? (next && !closedPinnedSnapshot ? nextItem() : null);
    if (closedPinnedSnapshot) {
      header.hidden = false;
      header.dataset.closedPin = 'true';
      delete header.dataset.fleetMode;
      const top = el('div', 'review-task-top');
      const label = el('span', 'review-task-name', '닫힘 · ' + (lastPinned?.name || '고정 대상'));
      label.title = [lastPinned?.name, lastPinned?.cwd, '고정한 대상이 종료되어 자동 대체하지 않습니다.'].filter(Boolean).join('\n');
      const release = el('button', 'review-pin-btn', '고정 해제');
      release.type = 'button';
      release.onclick = unpin;
      top.append(label, release);
      header.replaceChildren(top, buildFleetSwitcher(null));
      return;
    }
    delete header.dataset.closedPin;
    const model = window.hermitTerminalModel;
    const liveCount = typeof terminalItems === 'function' ? terminalItems().filter(it => it.pane && !it.pane.exited).length : 0;
    header.hidden = (!item && !fleetMode && liveCount === 0) || !model;
    if (header.hidden) { header.replaceChildren(); return; }

    header.dataset.fleetMode = String(Boolean(fleetMode));
    const switcher = buildFleetSwitcher(item);
    if (next && (fleetMode || !item)) { renderFleetLine(liveCount); return; }
    if (fleetMode || !item) {
      header.replaceChildren(switcher);
      return;
    }
    const task = item.task;
    const pinnedPane = getPinnedPane();
    const isPinned = Boolean(pinnedPane && item.pane === pinnedPane);
    const num = paneIndexOf(item.pane);

    const top = el('div', 'review-task-top');
    const glyphs = window.hermitGlyphs;
    const displayState = glyphs?.glyphState ? glyphs.glyphState(item) : item.state;
    const stateEl = displayState !== 'idle' && glyphs?.stateIconSvg ? el('span', 'review-task-state') : null;
    if (stateEl) {
      stateEl.dataset.state = displayState;
      stateEl.title = glyphs.stateDisplayLabel ? glyphs.stateDisplayLabel(displayState) : '';
      stateEl.append(glyphs.stateIconSvg(displayState, { size: 14 }));
    }
    const tile = glyphs?.agentTile
      ? glyphs.agentTile(item.agent, { size: 18, tile: true })
      : el('span', 'terminal-glyph', '·');

    const activePane = typeof currentPane === 'function' ? currentPane() : null;
    const activeNum = activePane ? paneIndexOf(activePane) : 0;
    const splitTarget = isPinned && activePane && item.pane && activePane.id !== item.pane.id;

    const titleBlock = el('div', 'review-task-title-block');
    const line1 = el('div', 'review-task-line1');
    if (splitTarget && activeNum > 0 && num > 0) {
      const splitBadge = el('span', 'review-pane-num review-target-split', `입력 #${activeNum} · 검토 #${num}`);
      splitBadge.title = `현재 입력은 #${activeNum}, 오른쪽 검토는 #${num}에 고정되어 있습니다.`;
      line1.append(splitBadge);
    } else if (num > 0) {
      line1.append(el('span', 'review-pane-num', '#' + num));
    }
    const provider = model.agentLabel(item.agent);
    const sessionName = task?.name || item.resolvedName || item.name;
    const name = el('strong', 'review-task-name', [provider, sessionName !== provider && sessionName].filter(Boolean).join(' · '));
    name.title = [task?.name ?? item.name, item.cwd].filter(Boolean).join('\n');
    const where = el('span', 'review-task-branch', middle([item.project !== sessionName && item.project, item.branch].filter(Boolean).join(' · '), 40));
    where.title = [item.project, item.branch, item.cwd].filter(Boolean).join('\n');
    line1.append(name, where);

    const follow = el('span', 'review-follow-state', isPinned ? (num ? `고정됨: #${num}` : '고정됨') : '활성 패인을 따라감');
    if (isPinned) follow.dataset.pinned = 'true';
    titleBlock.append(line1, follow, statusLine(item, displayState));

    const pinBtn = el('button', 'review-pin-btn');
    pinBtn.type = 'button';
    pinBtn.setAttribute('aria-pressed', String(isPinned));
    pinBtn.title = isPinned ? '패인 고정 풀기' : '이 패인의 결과·변경으로 오른쪽 패널 고정';
    if (window.hermitGlyphs?.toolIcon) pinBtn.append(window.hermitGlyphs.toolIcon('pin', { size: 13 }));
    pinBtn.append(el('span', '', isPinned ? '고정됨' : '고정'));
    pinBtn.disabled = !item.pane;
    pinBtn.onclick = () => togglePin(item.pane);

    const more = el('button', 'icon-button review-header-more');
    more.type = 'button';
    more.title = more.ariaLabel = '노트·검증·채팅·이어받기';
    more.setAttribute('aria-haspopup', 'menu');
    setPanelIcon(more, 'more');
    more.onclick = () => {
      const rect = more.getBoundingClientRect();
      showContextMenu(menuEntries(item), rect.right - 200, rect.bottom + 2, model.agentLabel(item.agent) + ' 메뉴');
    };
    if (next) { renderTargetLine(item, { isPinned, splitTarget, activeNum, num, stateEl, more }); return; }
    if (stateEl) top.append(stateEl, tile, titleBlock, pinBtn, more);
    else top.append(tile, titleBlock, pinBtn, more);
    const parts = [switcher, top];
    const facts = taskFacts(item);
    if (facts.childElementCount && !parts.includes(facts)) parts.push(facts);
    const stages = stageRow(task);
    if (stages) parts.push(stages);
    header.replaceChildren(...parts);
  }

  // 새 화면의 대상 줄(28px): 누구의 실행인지 한 줄. 누르면 다른 터미널이나 전체를 고른다.
  function renderTargetLine(item, { isPinned, splitTarget, activeNum, num, stateEl, more }) {
    const line = el('div', 'review-target-line');
    const pick = el('button', 'review-target-pick');
    pick.type = 'button';
    pick.setAttribute('aria-haspopup', 'menu');
    const name = window.hermitSidePanel?.title(item) ?? item.name;
    pick.title = [name, item.cwd, '누르면 다른 터미널을 고릅니다'].filter(Boolean).join('\n');
    const chevron = el('span', 'review-target-chevron');
    setPanelIcon(chevron, 'chevron-down');
    const document = item.pane && !isPinned && !workAreaFor()?.current?.panes;
    // 검토를 고정해 두고 다른 칸에 입력하면 두 대상을 함께 적는다(U13).
    const note = splitTarget && activeNum > 0 && num > 0 ? `입력 #${activeNum} · 검토 #${num}` : isPinned ? (num ? `고정 · #${num}` : '고정') : document ? '마지막 터미널' : item.branch;
    pick.append(window.hermitGlyphs?.agentTile?.(item.agent, { size: 14, tile: false }) ?? '', el('strong', '', name), ...(note ? [el('small', '', note)] : []), ...(stateEl ? [stateEl] : []), chevron);
    pick.onclick = () => showTargetMenu(pick);
    if (splitTarget) pick.dataset.split = 'true';
    const pin = el('button', isPinned ? 'nx-btn review-target-pin' : 'icon-button review-target-pin', isPinned ? '고정 해제' : '');
    pin.type = 'button';
    pin.setAttribute('aria-pressed', String(isPinned));
    pin.title = pin.ariaLabel = isPinned ? '고정 해제(현재 칸을 다시 따라갑니다)' : '검토 대상을 이 터미널에 고정';
    if (!isPinned) setPanelIcon(pin, 'pin');
    pin.disabled = !item.pane;
    pin.onclick = () => togglePin(item.pane);
    line.append(pick, pin, more);
    header.replaceChildren(line);
  }
  function renderFleetLine(count) {
    const line = el('div', 'review-target-line');
    const pick = el('button', 'review-target-pick');
    pick.type = 'button';
    pick.setAttribute('aria-haspopup', 'menu');
    const chevron = el('span', 'review-target-chevron');
    setPanelIcon(chevron, 'chevron-down');
    pick.append(el('strong', '', fleetMode ? '모든 에이전트' : '터미널 고르기'), el('small', '', count + '개'), chevron);
    pick.onclick = () => showTargetMenu(pick);
    line.append(pick);
    header.replaceChildren(line);
  }
  function showTargetMenu(anchor) {
    const rect = anchor.getBoundingClientRect();
    const items = terminalItems().filter(entry => entry.pane && !entry.pane.exited);
    showContextMenu([['모든 에이전트 보기', () => setFleetMode(true)], ['고른 터미널 따라가기', () => { if (fleetMode) setFleetMode(false); unpin(); window.hermitDock?.follow(); }], null,
      ...items.map(entry => [(window.hermitSidePanel?.title(entry) ?? entry.name) + ' · ' + window.hermitWorkState.workStateName(entry), () => selectPaneScope(entry.pane)])], rect.left, rect.bottom + 2, '볼 터미널');
  }

  // 검증·같은 worktree·전달 확인: 이전 화면은 머리줄에, 새 화면은 실행 탭의 "병합까지"에 둔다.
  function taskFacts(item, { verification = true } = {}) {
    const task = item.task;
    const facts = el('p', 'review-task-facts');
    if (verification && task?.verification) {
      const check = checkOf(task);
      const line = el('span', 'review-task-verification', verificationLine(task.verification, Date.now(), check));
      line.title = verificationEvidence(task.verification);
      line.dataset.result = check.state === 'passed' || check.state === 'failed' ? task.verification.result : '';
      if (check.state === 'changed') line.dataset.stale = 'true';
      facts.append(line);
    }
    // 같은 worktree에서 여러 작업이 돌면 변경을 특정 에이전트 것으로 돌리지 않는다.
    const sharing = task ? tasks.filter(other => other !== task && !closedTasks.has(other.id) && sameFolder(other.cwd, task.cwd)).length : 0;
    if (sharing) facts.append(el('span', 'review-task-shared', '이 worktree의 변경 · 작업 ' + (sharing + 1) + '개'));
    // 전달 확인(deliveries.mjs): 이 작업이 받거나 보낸 가장 최근 전달.
    const latest = task ? window.hermitDeliveries?.forTask(task.id)[0] : null;
    if (latest) {
      // T06: 받은 인계는 좌측·현황판과 같은 표시 규칙(item.handoff, handoff-status.mjs)을 쓴다.
      const received = latest.kind === 'handoff' && latest.toTaskId === task.id && item.handoff;
      const line = el('span', 'review-task-delivery', received ? '받음 · ' + item.handoff.label : (latest.fromTaskId === task.id ? '보냄 · ' : '받음 · ') + window.hermitDeliveries.describe(latest));
      line.dataset.state = received ? item.handoff.state : latest.state;
      line.title = '준비 → 붙여넣음 → 제출 → 확인됨(그 뒤 턴 시작) → 실행됨(턴 끝)';
      facts.append(line);
    }
    return facts;
  }
  function stageRow(task) {
    const ready = worktreeStages(task);
    if (ready?.isWorktree) {
      const row = el('p', 'review-task-stages');
      row.setAttribute('aria-label', 'worktree 준비 상태');
      for (const stage of ready.stages) {
        const chip = el('span', 'review-stage', ({ ok: '✓ ', warn: '! ', none: '· ' }[stage.state] ?? '') + stage.label);
        chip.dataset.state = stage.state;
        chip.dataset.stage = stage.id;
        chip.title = stage.label + ': ' + stage.detail;
        row.append(chip);
      }
      return row;
    }
    return null;
  }

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (!header.contains(document.activeElement)) render(); }); };
  document.addEventListener('focusin', schedule);
  api.onRunUpdate?.(schedule);
  setInterval(() => { if (!document.hidden && document.getElementById('results-panel')?.dataset.collapsed !== 'true' && !header.contains(document.activeElement)) render(); }, 60 * 1000);

  window.hermitReviewHeader = {
    render,
    schedule,
    sendVerificationFailure,
    facts: item => { const stages = stageRow(item.task); return [...taskFacts(item, { verification: false }).children, ...(stages ? [stages] : [])]; },
    verify: verifyMenu,
    goPullRequest,
    verificationStale,
    checkOf,
    isChecking: taskId => verifying === taskId,
    worktreeStages,
    // 노트를 처음 저장하면 만든 작업에 연결한다.
    linkNote(taskId, file, name) {
      const task = tasks.find(item => item.id === taskId);
      if (!task || !file) return;
      task.noteRefs = addNoteRef(task.noteRefs, file, name);
      persist();
      render();
    }
  };
  render();
}
