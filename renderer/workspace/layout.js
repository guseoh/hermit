// 작업 영역 배치와 스크롤백의 저장·복원, 작업 닫기. (7/10)
// ── 작업 영역 배치 저장·복원 ──────────────────────────────────────────────
// 분할 트리와 잎마다의 탭(작업 세션·셸·노트·미리보기·소스·diff·현황판)을 저장한다. 작업 세션은 다시 열 때 실행한다.
const workspaceLayoutKey = 'agent-workspace-layout-v3';
let restoringLayout = false;

function describeWorkTab(tab) {
  if (tab.task) return { type: 'session', id: tab.task.id };
  if (tab.shellEntry) { const { customName: _old, ...entry } = tab.shellEntry; return { ...entry, ...(tab.customName ? { customName: tab.customName } : {}) }; }
  if (tab.historyPlaceholder) {
    return { type: 'shell', cwd: tab.cwd, launcher: tab.historyMeta.launcher, profileId: tab.profileId, historyId: tab.historyId, ...(tab.customName ? { customName: tab.customName } : {}) };
  }
  if (tab.panes) {
    const pane = tab.activePane;
    return pane && pane.launcher !== 'claude-login' ? { type: 'shell', cwd: pane.promptDirectory || pane.cwd, launcher: pane.launcher, profileId: tab.profileId, historyId: historyIdFor(tab), ...(tab.customName ? { customName: tab.customName } : {}) } : null;
  }
  if (tab.icon === 'note') return { type: 'note', id: tab.id, file: tab.file, ...(tab.file ? {} : { name: tab.name, text: tab.text }), view: tab.host.dataset.view };
  if (tab.icon === 'web') return { type: 'preview', cwd: tab.cwd, address: tab.previewAddress, previewWidth: tab.previewWidth };
  if (tab.control) return { type: 'control', view: tab.controlView };
  if (tab.orchestration) return { type: 'orchestration' };
  if (tab.fileView) return window.hermitMediaView.describe(tab);
  if (tab.sourceFile) return { type: 'source', root: tab.sourceFile.root, path: tab.sourceFile.path, line: tab.sourceLine, ...(tab.sourceMode ? { mode: tab.sourceMode } : {}) };
  if (tab.diffEntry) return { type: 'diff', ...tab.diffEntry };
  if (tab.isAgentChat) return { type: 'agent-chat', conversationId: tab.conversationId || tab.chatId, provider: tab.provider, cwd: tab.cwd, name: tab.name, ...(tab.hermitTui ? { tui: true } : {}) };
  return null;
}

function saveWorkbenchLayout() {
  if (restoringLayout || document.readyState === 'loading') return;
  function describe(node) {
    if (!node) return null;
    if (node.matches('.workspace-split')) {
      const first = describe(node.firstElementChild);
      const last = describe(node.lastElementChild);
      if (!first || !last) return first ?? last;
      return { first, last, axis: node.dataset.axis, ratio: Number.parseFloat(node.style.getPropertyValue('--panel-ratio')) || 50, resized: 'resized' in node.dataset };
    }
    const area = node.workArea;
    const entries = (area?.tabOrder ?? []).map(tab => ({ tab, saved: describeWorkTab(tab) })).filter(entry => entry.saved);
    return { focused: node === focusedPanel, tabs: entries.map(entry => entry.saved), active: entries.findIndex(entry => entry.tab === area.current) };
  }
  localStorage.setItem(workspaceLayoutKey, JSON.stringify(describe(panelTree.firstElementChild)));
}

// 예전(v2) 배치: chat 탭은 작업 세션으로, 셸의 분할 트리는 첫 셸 하나로 읽는다.
function upgradeLayoutEntry(entry) {
  if (entry?.type === 'chat') return { type: 'session', id: entry.id };
  if (entry?.type === 'shell' && entry.tree && !entry.cwd) {
    const first = node => node?.cwd ? node : node && first(node.first);
    const leaf = first(entry.tree);
    return leaf ? { type: 'shell', cwd: leaf.cwd, launcher: 'shell', name: entry.name } : null;
  }
  return entry;
}

async function restoreWorkbenchLayout() {
  let layout;
  try { layout = JSON.parse(localStorage.getItem(workspaceLayoutKey) ?? localStorage.getItem('agent-workspace-layout-v2') ?? 'null'); } catch { layout = null; }
  const available = new Map(tasks.filter(task => openTasks.has(task.id) && !closedTasks.has(task.id)).map(task => [task.id, task]));
  savedHistoryIds = new Set((await api.scrollbackList().catch(() => [])).map(item => item.id));
  // T22: 실행 서비스에 살아 있는 터미널(서비스 모드가 꺼져 있으면 빈 목록).
  await window.hermitServiceLive?.load();
  restoringLayout = true;
  let focused;
  let restoredTabs = 0;
  try {
    async function build(node, depth = 0) {
      if (!node || typeof node !== 'object' || depth > 32) return null;
      if (node.first || node.last) {
        const first = await build(node.first, depth + 1);
        const last = await build(node.last, depth + 1);
        if (!first || !last) return first ?? last;
        const { split, divider } = createWorkspaceSplit(node.axis === 'horizontal');
        split.append(first, divider, last);
        if (node.resized !== false) split.dataset.resized = 'true';
        setWorkspaceRatio(split, Math.max(15, Math.min(85, Number(node.ratio) || 50)));
        return split;
      }
      const entries = (Array.isArray(node.tabs) ? node.tabs : (node.order ?? node.docked ?? []).map(id => ({ type: 'chat', id }))).map(upgradeLayoutEntry);
      if (!entries.length) return null;
      const panel = document.createElement('section');
      panelParking.append(panel);
      const area = workArea(panel);
      const restored = [];
      for (const [index, entry] of entries.entries()) {
        if (++restoredTabs > 120) break;
        let tab = null;
        try {
          if (entry?.type === 'session') {
            const task = available.get(entry.id);
            if (task && !sessionTabs.has(task.id)) tab = createSessionPlaceholder(task, area);
          } else if (entry?.type === 'agent-chat' && typeof window.openAgentChatTab === 'function') {
            tab = window.openAgentChatTab({
              conversationId: entry.conversationId,
              provider: entry.provider || 'claude',
              tui: entry.tui === true,
              cwd: entry.cwd,
              name: entry.name,
              area
            })?.tab ?? null;
          } else if (entry) tab = await restoreContentTab(entry, area, { hidden: index !== node.active });
        } catch (error) { report(error); }
        restored.push(tab);
      }
      if (!area.tabs.size) { panel.remove(); return null; }
      const current = restored[node.active] ?? restored.find(Boolean);
      if (current?.workArea === area) showWorkAreaTab(current, area);
      if (node.focused) focused = panel;
      return panel;
    }
    const tree = await build(layout);
    if (tree) panelTree.replaceChildren(tree);
    // 배치에 없던 열린 작업도 탭으로 둔다.
    for (const [id, task] of available) if (!sessionTabs.has(id)) createSessionPlaceholder(task, workAreaFor());
    const target = focused && panelTree.contains(focused) ? focused : panelTree.querySelector('.workspace-panel');
    focusWorkspacePanel(target);
    for (const leaf of panelTree.querySelectorAll('.workspace-panel')) renderWorkArea(leaf.workArea);
  } finally { restoringLayout = false; }
  // 잎마다 앞에 둘 탭을 정하고, 보이는 작업 탭만 실행한다(가려진 탭은 볼 때 실행).
  for (const leaf of panelTree.querySelectorAll('.workspace-panel')) {
    const area = leaf.workArea;
    if (!area.current && area.tabs.size) {
      const last = tasks.find(task => task.id === localStorage.getItem('agent-last-task'));
      showWorkAreaTab(sessionTabs.get(last?.id)?.workArea === area ? sessionTabs.get(last.id) : area.tabOrder.at(-1), area);
    } else if (area.current?.placeholder) area.current.onShow();
  }
  // 배치에 빠진 직접 실행도 서비스의 실행기로 붙어야 같은 실행 ID로 시작을 알린다.
  // 가려진 작업 세션 탭은 볼 때 붙으므로 그 작업 ID의 터미널은 남겨 둔다.
  for (const live of window.hermitServiceLive?.remaining(new Set(sessionTabs.keys())) ?? []) {
    try {
      const launcher = live.meta?.launcher;
      const direct = live.meta?.direct && isAgentLauncher(launcher);
      await openWorkspace(live.cwd, direct || launcher === 'pwsh' ? launcher : 'shell', undefined, undefined, workAreaFor(), false, next => {
        next.attachLive = live;
        if (uuidPattern.test(live.meta?.historyId ?? '')) next.historyId = live.meta.historyId;
      });
    } catch (error) { report(error); }
  }
  scrollbackReady = true;
  saveWorkbenchLayout();
}

// ── C1: 다시 열기 계약과 스크롤백 보존 ─────────────────────────────────────
// 앱을 닫을 때(그리고 2분마다 바뀐 것이 있으면) 작업 영역 탭마다 마지막 1,000줄을 텍스트로 저장한다(main/scrollback-store.cjs).
// 셸은 다시 열 때 흐린 기록과 구분선 아래에 새 셸을 연다. 에이전트는 자리 표시([대화 재개]·[새로 시작]·[기록만 보기])로 둔다.
// 자리 표시는 패인이 아니라 활성 수(터미널 목록)에 들어가지 않고, '복원됨' 배지도 쓰지 않는다.
let savedHistoryIds = new Set();
let scrollbackReady = false;

function historyIdFor(tab) {
  if (tab.task) return tab.task.id;
  if (!uuidPattern.test(tab.historyId ?? '')) tab.historyId = crypto.randomUUID();
  return tab.historyId;
}

function paneAgentProvider(pane) {
  if (hermitAgents.isAgent(pane.launcher)) return pane.launcher;
  const running = window.hermitTerminalConfig?.runningAgent?.(pane);
  return hermitAgents.isAgent(running) ? running : '';
}

// 대화 기록(transcript)에서 확인한 세션 ID만 쓴다. 화면에서 읽은 값은 검증되지 않았으므로 버린다.
function verifiedSessionId(pane) {
  const session = window.hermitSessions?.get?.(pane.id);
  if (session?.sessionId && session.modelSource !== 'screen' && uuidPattern.test(session.sessionId)) return session.sessionId;
  // agy는 대화 기록 파일을 읽지 못한다. 훅이 이 실행에 알려 준 대화 ID만 쓴다(최근 대화를 짐작하지 않는다).
  const run = pane.runId ? liveRuns.get(pane.runId) : null;
  return run?.agent === 'agy' && uuidPattern.test(run.session ?? '') ? run.session : '';
}

function workAreaTabList() {
  return [...panelTree.querySelectorAll('.workspace-panel')].flatMap(leaf => leaf.workArea?.tabOrder ?? []);
}

// dirtyOnly: 지난 저장 뒤 새로 그린 터미널만 글자로 바꾼다. 나머지는 저장된 기록을 그대로 두라고 알린다(keep).
function collectScrollback({ dirtyOnly = false } = {}) {
  const entries = [];
  const keep = [];
  const saving = [];
  for (const tab of workAreaTabList()) {
    const pane = tab.panes ? tab.activePane : null;
    if (pane && pane.launcher !== 'claude-login' && typeof window.paneHistoryText === 'function') {
      const provider = paneAgentProvider(pane);
      const meta = { cwd: pane.promptDirectory || pane.cwd, name: tab.customName || tab.task?.name || tab.name, launcher: pane.launcher,
        provider, sessionId: verifiedSessionId(pane) };
      const metaKey = JSON.stringify(meta);
      if (dirtyOnly && !pane.historyDirty && pane.historySavedMeta === metaKey) { keep.push(historyIdFor(tab)); continue; }
      saving.push([pane, metaKey]);
      entries.push({ id: historyIdFor(tab), text: window.paneHistoryText(pane), meta });
    } else if (tab.historyPlaceholder) keep.push(tab.historyId);
    else if (tab.shellEntry) { if (tab.shellEntry.historyId) keep.push(tab.shellEntry.historyId); }
    else if (tab.placeholder && tab.task) keep.push(tab.task.id);
  }
  return { entries, keep, saving };
}

function flushScrollback() {
  if (!scrollbackReady || restoringLayout) return 0;
  const { entries, keep } = collectScrollback();
  return api.scrollbackSave(entries, keep);
}

// 평소 저장은 화면을 멈추지 않는다. 저장이 끝난 것만 '저장함'으로 치고, 실패하면 다음 차례에 다시 쓴다.
// 쓰는 동안 새로 그린 터미널은 historyDirty가 다시 켜지므로 놓치지 않는다. 앱을 닫을 때만 끝까지 기다린다(flushScrollback).
let scrollbackSaving = null;
function saveScrollback() {
  if (!scrollbackReady || restoringLayout || scrollbackSaving) return scrollbackSaving;
  const { entries, keep, saving } = collectScrollback({ dirtyOnly: true });
  for (const [pane] of saving) pane.historyDirty = false;
  scrollbackSaving = api.scrollbackSaveLater(entries, keep).then(count => {
    for (const [pane, metaKey] of saving) pane.historySavedMeta = metaKey;
    return count;
  }, error => {
    for (const [pane] of saving) pane.historyDirty = true;
    scrollbackShape = '';
    report(error);
  }).finally(() => { scrollbackSaving = null; });
  return scrollbackSaving;
}

let scrollbackShape = '';
function saveChangedScrollback() {
  if (!scrollbackReady || restoringLayout || scrollbackSaving) return;
  const tabsNow = workAreaTabList();
  const shape = tabsNow.map(tab => tab.task?.id ?? tab.historyId ?? '').join();
  if (shape === scrollbackShape && !tabsNow.some(tab => tab.panes?.some(pane => pane.historyDirty))) return;
  scrollbackShape = shape;
  saveScrollback();
}
setInterval(saveChangedScrollback, 120000);
// 창을 가릴 때도 한 번 남긴다. 가려진 뒤 강제로 끝나도 마지막 화면을 잃지 않는다.
document.addEventListener('visibilitychange', () => { if (document.hidden) saveChangedScrollback(); });
addEventListener('beforeunload', () => { try { flushScrollback(); } catch {} });

async function viewSavedHistory(id, name, area) {
  const saved = await api.scrollbackLoad(id);
  if (!saved?.text) { toast('저장된 기록이 없습니다.', { kind: 'info', timeout: 2200 }); return; }
  const restore = window.hermitRestoreHistory;
  window.hermitTextViewer.open({ title: name, source: '이전 세션 기록 · ' + restore.historyStamp(saved.savedAt), text: saved.text, area: area ?? workAreaFor() });
}

function createHistoryPlaceholder(entry, saved, area, { wake = false } = {}) {
  const restore = window.hermitRestoreHistory;
  const provider = saved.provider;
  const cwd = saved.cwd || entry.cwd;
  const name = entry.customName || saved.name || launcherName(provider);
  const host = document.createElement('section');
  host.className = 'work-document session-placeholder history-placeholder';
  const tile = window.hermitGlyphs ? window.hermitGlyphs.agentTile(provider, { size: 28 }) : agentMark(provider);
  const title = document.createElement('strong');
  title.textContent = name;
  const detail = document.createElement('p');
  detail.textContent = launcherName(provider) + ' · ' + cwd;
  const divider = document.createElement('p');
  divider.className = 'history-placeholder-divider';
  divider.textContent = restore.dividerLine(restore.historyStamp(saved.savedAt));
  const actions = document.createElement('div');
  actions.className = 'history-placeholder-actions';
  const tab = { name, host, icon: 'terminal', cwd, historyPlaceholder: true, historyId: entry.historyId, profileId: entry.profileId,
    historyMeta: { launcher: entry.launcher || provider, provider, sessionId: saved.sessionId }, ...(entry.customName ? { customName: entry.customName } : {}) };
  const replace = async session => {
    const target = tab.workArea && panelTree.contains(tab.workArea.panel) ? tab.workArea : workAreaFor();
    const order = target.tabOrder.indexOf(tab);
    const executable = localStorage.getItem('agent-exe-' + provider) || undefined;
    const pane = await openWorkspace(cwd, provider, session, executable, target, true, next => {
      next.historyId = tab.historyId;
      next.pendingHistory = saved;
    });
    if (!pane) return;
    if (tab.customName) renameTab(pane.tab, tab.customName);
    if (order >= 0) {
      const others = target.tabOrder.filter(item => item !== pane.tab && item !== tab);
      target.tabOrder = [...others.slice(0, order), pane.tab, ...others.slice(order)];
    }
    removeWorkAreaTab(tab);
    renderWorkArea(target);
  };
  if (wake) tab.onShow = () => {
    if (!tab.workArea || tab.opening) return;
    tab.opening = true;
    replace({ id: saved.sessionId }).catch(report).finally(() => { tab.opening = false; });
  };
  for (const action of restore.restoreActions(saved)) {
    if (action === 'resume') {
      const resume = button('대화 재개', () => replace({ id: saved.sessionId }).catch(report));
      resume.className = 'primary';
      actions.append(resume);
    } else if (action === 'new') actions.append(button('새로 시작', () => replace(undefined).catch(report)));
    else actions.append(button('기록만 보기', () => viewSavedHistory(tab.historyId, name, tab.workArea).catch(report)));
  }
  host.append(tile, title, detail, divider, actions);
  attachWorkAreaTab(tab, area, false);
  return tab;
}

// 재우기(renderer/agents/session-sleep.mjs): 에이전트를 끝내고 같은 자리에 자리 표시를 둔다. 볼 때 같은 대화로 이어 연다.
// 기록 저장과 재워도 되는지는 부르는 쪽이 먼저 확인한다. 초점과 앞에 둔 탭은 바꾸지 않는다.
async function putToSleep(pane, conversationId) {
  const { tab } = pane, area = tab.workArea, task = tab.task ?? null;
  if (!area || area.current === tab) return false;
  const order = area.tabOrder.indexOf(tab), historyId = historyIdFor(tab), cwd = pane.promptDirectory || pane.cwd;
  const saved = { provider: pane.launcher, sessionId: conversationId, cwd, name: tab.customName || tab.name, savedAt: Date.now(), text: window.paneHistoryText(pane) };
  const entry = { type: 'shell', cwd, launcher: pane.launcher, profileId: tab.profileId, historyId, ...(tab.customName ? { customName: tab.customName } : {}) };
  if (task) { if (task.provider === 'claude') task.sessionId = conversationId; else task.threadId = conversationId; persist(); }
  if (!await closeTab(tab, { confirm: false })) return false;
  savedHistoryIds.add(historyId);
  if (task) Object.assign(runtime(task), { pane: null, tuiState: undefined });
  const next = task ? createSessionPlaceholder(task, area) : createHistoryPlaceholder(entry, saved, area, { wake: true });
  next.slept = Date.now();
  const others = area.tabOrder.filter(item => item !== next);
  area.tabOrder = [...others.slice(0, order), next, ...others.slice(order)];
  renderWorkArea(area);
  onWorkspaceLayoutChanged?.();
  window.scheduleTerminalList?.();
  return true;
}

// F10: 가려진 일반 셸은 자리만 잡아 두고(프로세스 0개), 처음 볼 때 한 번만 띄운다. 탭 순서·이름·기록 ID는 그대로 잇는다.
function createShellPlaceholder(entry, area) {
  const host = document.createElement('section');
  host.className = 'work-document session-placeholder shell-placeholder';
  const title = document.createElement('strong');
  const detail = document.createElement('p');
  detail.textContent = entry.cwd;
  const tab = { name: '', host, icon: 'terminal', cwd: entry.cwd, profileId: entry.profileId, placeholder: true, shellEntry: entry, ...(entry.customName ? { customName: entry.customName } : {}), onShow: () => open() };
  tab.baseName = computeTabBaseName(tab, entry.cwd, entry.launcher || 'shell');
  tab.name = window.hermitTextUtils.uniqueTabTitle(tab.baseName, [...area.tabs].map(other => other.task?.name ?? other.name));
  title.textContent = tab.name;
  // 새 탭이 붙은 뒤에 자리 표시를 지운다(먼저 지우면 그 패널이 사라질 수 있다).
  const swap = next => {
    const target = next.workArea;
    if (!target || tab.workArea !== target) return;
    const order = target.tabOrder.indexOf(tab);
    const others = target.tabOrder.filter(item => item !== next && item !== tab);
    if (order >= 0) target.tabOrder = [...others.slice(0, order), next, ...others.slice(order)];
    if (target.current === tab) showWorkAreaTab(next, target);
    removeWorkAreaTab(tab);
    if (next.workArea) renderWorkArea(next.workArea);
  };
  function open() {
    if (!tab.workArea || tab.opening || restoringLayout) return;
    tab.opening = true;
    scheduleRestore(async () => {
      try {
        const target = tab.workArea;
        if (target?.current !== tab) return; // 기다리는 사이 다른 탭으로 갔으면 다음에 볼 때 연다
        const saved = window.hermitHistory.validId(entry.historyId) ? await api.scrollbackLoad(entry.historyId).catch(() => null) : null;
        if (tab.workArea?.current !== tab) return;
        await openShellEntry({ ...entry, customName: tab.customName }, tab.workArea, { saved, activate: focusedPanel === tab.workArea.panel, onTab: next => queueMicrotask(() => swap(next)) });
      } finally { tab.opening = false; }
    });
  }
  const start = button('셸 열기', open);
  start.className = 'primary';
  host.append(title, detail, start);
  attachWorkAreaTab(tab, area, false);
  return tab;
}

window.hermitHistory = { placeholder: createHistoryPlaceholder, shellPlaceholder: createShellPlaceholder, flush: flushScrollback, view: viewSavedHistory, validId: id => uuidPattern.test(id ?? '') };

onWorkspaceLayoutChanged = saveWorkbenchLayout;

function ipcMessage(error) {
  return String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function worktreePanes(task) {
  const key = terminalFolderKey(task.worktree.path);
  return [...panes.values()].filter(pane => {
    const paneKey = terminalFolderKey(pane.cwd);
    return !pane.exited && (paneKey === key || !!paneKey?.startsWith(key + '\\'));
  });
}

function askWorktreeClose(task, note, warning, removeLabel) {
  const dialog = byId('worktree-close-dialog');
  byId('worktree-close-branch').textContent = task.worktree.branch + (task.worktree.base ? '  (기준: ' + task.worktree.base + ')' : '');
  byId('worktree-close-path').textContent = task.worktree.path;
  byId('worktree-close-note').textContent = note;
  byId('worktree-close-warning').textContent = warning ?? '';
  byId('worktree-close-warning').hidden = !warning;
  byId('worktree-close-remove').textContent = removeLabel;
  byId('worktree-close-keep').hidden = !!warning;
  dialog.returnValue = 'cancel';
  // close 이벤트는 창이 가려져 있으면 늦게 올 수 있어, 버튼 submit과 Esc(cancel)로 바로 결정한다.
  return new Promise(resolve => {
    const form = dialog.querySelector('form');
    const finish = value => {
      form.removeEventListener('submit', onSubmit);
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClose);
      resolve(value);
    };
    const onSubmit = event => finish(event.submitter?.value || 'cancel');
    const onCancel = () => finish('cancel');
    const onClose = () => finish(dialog.returnValue || 'cancel');
    form.addEventListener('submit', onSubmit);
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
  });
}

const finishingTasks = new Set();
// worktree 작업: 탭만 닫거나(나중에 다시 열 수 있음), worktree와 병합된 브랜치를 지우고 작업을 끝낸다.
async function requestCloseTask(task) {
  if (!task.worktree) return closeWorkTab(task);
  if (task.handoffGroup && tasks.some(other => other !== task && other.handoffGroup === task.handoffGroup && openTasks.has(other.id))) {
    await closeWorkTab(task);
    status('같은 worktree를 쓰는 이어받기 작업이 있어 이 탭만 닫았습니다.');
    return;
  }
  if (finishingTasks.has(task.id) || byId('worktree-close-dialog').open) return;
  finishingTasks.add(task.id);
  try {
    const count = worktreePanes(task).length;
    const gitState = await api.gitStatus(task.worktree.path).catch(() => null);
    const dirtyCount = gitState?.totals?.files ?? 0;
    const note = 'worktree 폴더를 지우고, 브랜치는 ' + (task.worktree.base || '기준 브랜치') + '에 병합된 경우에만 지웁니다. 푸시만 했거나 병합되지 않은 브랜치는 남겨 둡니다.' +
      (count ? '\n이 폴더에서 열린 터미널 ' + count + '개(작업 세션 포함)도 닫습니다.' : '');
    const dirtyWarning = dirtyCount > 0
      ? '커밋하지 않은 변경 ' + dirtyCount + '개가 있습니다. 계속하면 이 변경은 사라집니다.'
      : null;
    const choice = await askWorktreeClose(task, note, dirtyWarning, dirtyCount > 0 ? '변경을 버리고 정리' : 'worktree 정리 후 종료');
    if (choice === 'keep') return closeWorkTab(task);
    if (choice !== 'remove') return;
    const session = sessionTabs.get(task.id);
    if (session?.panes && !await closeTab(session)) return;
    for (const pane of worktreePanes(task)) await closePane(pane, { confirm: false });
    await new Promise(resolve => setTimeout(resolve, 600));
    let result = await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, dirtyCount > 0, task.worktree.base);
    if (result.dirty) {
      const again = await askWorktreeClose(task, '변경을 커밋하거나 다른 곳에 옮긴 뒤 정리하는 것이 안전합니다.',
        '커밋하지 않은 변경 ' + result.dirty + '개가 있습니다. 계속하면 이 변경은 사라집니다.', '변경을 버리고 정리');
      if (again !== 'remove') { await closeWorkTab(task, { confirm: false }); status('worktree를 남겨 두었습니다. 사이드바에서 다시 열 수 있습니다.'); return; }
      result = await api.taskWorktreeRemove(task.id, task.worktree.path, task.worktree.branch, true, task.worktree.base);
    }
    await closeWorkTab(task, { confirm: false });
    tasks = tasks.filter(entry => entry !== task);
    closedTasks.delete(task.id);
    saveOpenTasks();
    runtimes.delete(task.id);
    persist();
    tasksSidebar();
    api.checkpointClear(task.worktree.root, task.id).catch(() => {});
    status(result.branchKept
      ? 'worktree를 정리했습니다. ' + task.worktree.branch + ' 브랜치는 ' + (task.worktree.base || '기준 브랜치') + '에 병합되지 않아 남겨 두었습니다.'
      : 'worktree와 ' + task.worktree.branch + ' 브랜치를 정리했습니다.'
        + (result.mergedPullRequest ? ' (PR #' + result.mergedPullRequest.number + '로 병합됨)' : ''), 'success');
    // 버린 변경은 원래 저장소의 백업 ref에 남는다(git checkout <ref> -- . 등으로 되살릴 수 있다).
    if (result.backup) toast('버린 변경을 백업해 두었습니다: ' + result.backup, { kind: 'info', timeout: 12000, action: { label: 'ref 복사', run: () => api.copy(result.backup) } });
  } catch (error) {
    status(ipcMessage(error), 'error');
  } finally { finishingTasks.delete(task.id); }
}

// 작업 탭을 닫는다(작업은 "닫은 작업"으로 남아 다시 열 수 있다). 에이전트가 작업 중이면 확인한다.
async function closeWorkTab(task, { confirm = true } = {}) {
  const tab = sessionTabs.get(task.id);
  if (tab?.panes && !await closeTab(tab, { confirm })) return false;
  if (tab && !tab.panes) removeWorkAreaTab(tab);
  sessionTabs.delete(task.id);
  const state = runtime(task);
  state.pane = null;
  state.tuiState = undefined;
  openTasks.delete(task.id);
  closedTasks.add(task.id);
  task.closedAt = Date.now();
  persist();
  saveOpenTasks();
  if (localStorage.getItem('agent-last-task') === task.id) localStorage.removeItem('agent-last-task');
  if (selectedTask === task) selectedTask = actionTask();
  tasksSidebar();
  renderPlanner();
  resetGit();
  saveWorkbenchLayout();
  return true;
}

