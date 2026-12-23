// 스크래치 터미널, 새 탭 메뉴, 작업 메모, 앱 설정. (8/10)
// ── 스크래치(플로팅) 터미널 ─────────────────────────────────────────────
// Orca's chord: open the floating terminal, focus it if it is open elsewhere, close it if focused.
// 스크래치 열기·숨기기(Ctrl+`, 계획 03.2). 숨겨도 PTY와 출력은 그대로다.
//  - 스크래치에 포커스가 있으면 숨기고 작업 영역의 지금 탭으로 포커스를 돌려준다.
//  - 열려 있지만 포커스가 없으면 마지막 셸로 포커스를 옮긴다.
//  - 스크래치가 하나도 없으면 선택 화면 없이 기본 셸을 연다(지금 작업의 worktree → 작업 영역의 폴더 → 홈).
// Ctrl+`: 스크래치 셸 탭으로 가고, 이미 그 탭이면 직전 탭으로 돌아간다. 없으면 새로 연다.
// 예전 서랍이 열려 있으면(다른 경로로 서랍에 열린 셸) 먼저 닫는다.
let scratchReturnTab = null;
async function toggleTerminalPanel() {
  if (!byId('floating-terminal').hidden) { setDrawer(false); returnToWorkArea(); return; }
  const shells = scratchShellTabs();
  const here = shells.find(tab => tab === active);
  if (here) {
    const back = scratchReturnTab && scratchReturnTab !== here && (tabs.has(scratchReturnTab.id) || noteTabs.has(scratchReturnTab.id)) ? scratchReturnTab : null;
    if (back?.workArea) activateWorkAreaTab(back);
    return;
  }
  scratchReturnTab = workAreaFor()?.current ?? null;
  const tab = shells.at(-1);
  if (tab) { activateWorkAreaTab(tab); return; }
  await newDockTerminal(scratchFolder());
}
function scratchFolder() {
  return actionTask()?.cwd || areaFolder(workAreaFor()) || undefined;
}
function returnToWorkArea() {
  const area = workAreaFor();
  const tab = area?.current;
  if (tab && tabs.has(tab.id)) selectTab(tab, true);
  else if (area?.panel) focusWorkspacePanel(area.panel);
}
async function openWorkspaceShell(createNew = false) {
  try {
    const match = createNew ? null : scratchShellTabs().at(-1)?.activePane;
    if (match) {
      selectTab(match.tab, false);
      selectPane(match, true);
    } else {
      await newDockTerminal();
    }
  } catch (error) { report(error); }
}
byId('open-workspace-shell').onclick = () => openWorkspaceShell();
byId('window-project-toggle').onclick = () => toggleSidebar('workspaces-panel');
// 스크래치 터미널의 셸을 작업 영역의 탭으로 옮긴다.
byId('expand-terminal').onclick = () => {
  const note = window.scratchNotes?.current;
  if (note) {
    window.scratchNotes.remove(note);
    note.host.hidden = false;
    attachWorkAreaTab(note, workAreaFor());
    activateWorkAreaTab(note);
    return;
  }
  const tab = dockPane()?.tab ?? dockTabs().at(-1);
  setDrawer(false);
  if (!tab) { newShellTab().catch(report); return; }
  const area = workAreaFor();
  // 같은 PTY·스크롤백을 그대로 옮긴다. 셸의 지금 폴더가 작업 영역의 폴더와 다르면 알리기만 하고 cd를 대신 치지 않는다.
  const target = areaFolder(area);
  const shellFolder = tab.activePane?.promptDirectory || tab.activePane?.cwd;
  attachWorkAreaTab(tab, area);
  const same = (a, b) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
  if (target && shellFolder && !same(target, shellFolder)) {
    toast('옮긴 셸은 ' + shellFolder + '에 있습니다. 작업 영역 폴더(' + target + ')로 이동하지 않았습니다.', { kind: 'info' });
  }
  if (!tab.customName && !tab.task && tab.baseName && window.hermitTextUtils) {
    tab.name = window.hermitTextUtils.uniqueTabTitle(tab.baseName, siblingTabNames(tab));
    renderWorkArea(area);
  }
  activateWorkAreaTab(tab);
  byId('empty-terminal').hidden = dockTabs().length > 0;
  renderSidebar();
};
byId('minimize-terminal').onclick = () => setDrawer(false);

// ── 새 탭 메뉴(탭바의 ▾) ─────────────────────────────────────────────────
const tabMenu = byId('new-tab-menu');
const tabSearch = byId('new-tab-search');

function filterTabMenu() {
  const query = tabSearch.value.trim().toLowerCase();
  let matches = 0;
  for (const group of tabMenu.querySelectorAll('.tab-menu-group')) {
    const entries = [...group.querySelectorAll('button')];
    for (const entry of entries) {
      entry.hidden = !(entry.textContent + ' ' + (entry.dataset.search ?? '')).toLowerCase().includes(query);
      if (!entry.hidden) matches++;
    }
    // 하위 메뉴(WSL 배포판): 검색 중에는 맞는 항목이 있으면 펼치고, 검색을 지우면 접은 상태로 돌린다.
    for (const sub of group.querySelectorAll('.tab-menu-sub')) {
      const toggle = sub.previousElementSibling;
      sub.hidden = query ? !sub.querySelector('button:not([hidden])') : toggle?.getAttribute('aria-expanded') !== 'true';
      if (query && toggle && !sub.hidden) toggle.hidden = false;
    }
    group.hidden = entries.every(entry => entry.hidden);
  }
  byId('new-tab-no-results').hidden = matches > 0;
}
// 메뉴에서 실제로 보이는 항목(접힌 하위 메뉴 안은 뺀다): 화살표 이동과 Enter가 쓴다.
const visibleTabMenuItems = () => [...tabMenu.querySelectorAll('.tab-menu-group:not([hidden]) button:not([hidden])')].filter(item => !item.closest('.tab-menu-sub[hidden]'));
tabSearch.oninput = filterTabMenu;
tabSearch.onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  const first = visibleTabMenuItems()[0];
  if (event.key === 'Enter') first?.click();
  else first?.focus();
};
tabMenu.addEventListener('keydown', event => {
  if (event.target === tabSearch) return;
  const items = visibleTabMenuItems();
  const index = items.indexOf(document.activeElement);
  if (event.key === 'ArrowUp' && index === 0) { event.preventDefault(); tabSearch.focus(); return; }
  const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined || !items.length) return;
  event.preventDefault();
  items[Math.max(0, Math.min(items.length - 1, next))].focus();
});
let tabMenuArea;
let tabMenuTrigger;
// 에이전트 줄 오른쪽에 남은 한도(가장 빠듯한 창 기준)를 보이고, 눈에 띄게 여유로운 에이전트를 추천한다.
function syncTabMenuQuota() {
  const usage = window.hermitAgentUsage?.state ?? {};
  const { rows = [], recommended = null } = window.hermitQuotaWatch?.quotaAdvice?.(usage.data, usage.agyExhausted) ?? {};
  for (const id of ['codex', 'claude', 'agy']) {
    const entry = byId('menu-' + id), row = rows.find(item => item.id === id);
    entry.querySelector('.tab-menu-quota')?.remove();
    if (!row) continue;
    const quota = document.createElement('small');
    quota.className = 'tab-menu-quota';
    if (recommended === id) quota.dataset.recommended = 'true';
    quota.textContent = (recommended === id ? '추천 · ' : '') + '남음 ' + row.remaining + '%' + (row.fresh ? '' : ' (오래된 값)');
    quota.title = '5시간·주간 한도 가운데 적게 남은 쪽입니다.' + (recommended === id ? ' 지금 가장 여유로운 에이전트입니다.' : '');
    entry.append(quota);
  }
}
// 작업 템플릿과 할 일 적기(N-2·N-7): 여는 때마다 다시 만든다. 이전 화면에서는 없다.
function syncTemplateMenu() {
  byId('todo-menu')?.remove();
  const entries = (window.hermitTodos?.newEntries(areaFolder(tabMenuArea) ?? null) ?? []).filter(Boolean);
  if (!entries.length) return;
  const group = document.createElement('div');
  group.id = 'todo-menu';
  group.className = 'tab-menu-group';
  group.setAttribute('aria-label', '템플릿과 할 일');
  for (const [text, run] of entries) {
    const node = button('', () => { tabMenu.hidePopover(); run(); });
    const mark = document.createElement('span'), label = document.createElement('span');
    setPanelIcon(mark, text.startsWith('할 일') ? 'list' : 'layers');
    mark.setAttribute('aria-hidden', 'true');
    label.textContent = text;
    node.append(mark, label);
    group.append(node);
  }
  byId('goal-preset-menu').after(group);
}
// 새 화면의 새 작업 메뉴(설계 H-6): 에이전트마다 한 줄에 [터미널]과 채팅, 그 아래 셸·작업·열기.
// 단추는 그대로 쓰고 자리와 글자만 바꾼다(이전 화면으로 돌아가면 되돌린다).
const tabMenuText = new Map([['menu-codex', 'Codex'], ['menu-codex-chat', '채팅'], ['menu-claude', 'Claude Code'], ['menu-claude-chat', '채팅'],
  ['menu-launch-dialog', '새 worktree에서 시작…'], ['menu-note', '노트'], ['menu-scratch-note', '스크래치 노트'], ['menu-scratch-open', '노트 파일 열기…'], ['menu-scratch-shell', '스크래치 셸'], ['menu-planner', '이 작업의 노트']]);
function arrangeTabMenu() {
  const next = Boolean(window.hermitUi?.isNext());
  if (tabMenu.dataset.arranged === String(next)) return;
  tabMenu.dataset.arranged = String(next);
  for (const [id, text] of tabMenuText) {
    const label = byId(id).querySelector('span:last-of-type');
    label.dataset.plain ??= label.textContent;
    label.textContent = next ? text : label.dataset.plain;
  }
  const work = byId('goal-preset-menu');
  const open = byId('menu-note').closest('.tab-menu-group');
  work.setAttribute('aria-label', next ? '작업' : '목적별 작업');
  open.setAttribute('aria-label', next ? '열기' : '도구');
  if (next) work.append(byId('menu-launch-dialog'));
  else byId('menu-note').before(byId('menu-launch-dialog'));
}

function openNewTabMenu(trigger, panel = focusedPanel) {
  if (window.hermitUi?.isNext() && window.hermitStart) { window.hermitStart.open({ surface: 'tab', area: workAreaFor(panel) }); return; }
  arrangeTabMenu();
  if (tabMenu.matches(':popover-open')) { tabMenu.hidePopover(); return; }
  tabMenuArea = workAreaFor(panel);
  tabMenuTrigger = trigger;
  tabSearch.value = '';
  // 메뉴 첫 줄: 이 메뉴에서 Ctrl+T(기본 셸)를 누르면 열릴 프로필과 폴더.
  const hint = newTerminalHint(tabMenuArea);
  const target = byId('new-tab-target');
  if (target) { target.textContent = hint.text; target.title = hint.folder || ''; }
  syncTabMenuQuota();
  syncTemplateMenu();
  filterTabMenu();
  tabMenu.style.removeProperty('left');
  tabMenu.style.removeProperty('top');
  tabMenu.showPopover();
  tabSearch.focus();
}
const tabMenuClose = byId('new-tab-close');
if (tabMenuClose) tabMenuClose.onclick = () => tabMenu.hidePopover();
tabMenu.addEventListener('toggle', () => {
  const open = tabMenu.matches(':popover-open');
  tabMenuTrigger?.setAttribute('aria-expanded', String(open));
  if (!open && document.activeElement === document.body) tabMenuTrigger?.focus();
});
// 스크래치 셸: 작업과 무관한 셸을 지금 작업 영역의 일반 탭으로 연다(2026-12-20, 예전에는 아래 서랍).
// 폴더를 주지 않으면 홈 폴더에서 시작한다(Orca 기본값). tab.scratch로 Ctrl+`가 다시 찾는다.
async function newDockTerminal(folder) {
  scratchChoosing = false;
  const cwd = folder ?? await api.home();
  return openProfileTerminal(cwd, undefined, workAreaFor(), true, tab => { tab.scratch = true; });
}
function scratchShellTabs() {
  return [...tabs.values()].filter(tab => tab.scratch && tab.workArea && tabs.has(tab.id));
}

function menuArea() {
  return tabMenuArea && panelTree.contains(tabMenuArea.panel) ? tabMenuArea : workAreaFor();
}
function areaFolder(area) {
  return area.current?.activePane?.promptDirectory || area.current?.activePane?.cwd || area.current?.cwd || area.current?.task?.cwd;
}
// C7: 다음 +·Ctrl+T가 실제로 쓸 프로필과 폴더. newShellTab·openProfileTerminal과 같은 순서로 고른다
// (프로필의 시작 폴더 → 이 탭 영역의 폴더 → 지금 일하는 폴더(workFolder) → 홈).
function newTerminalHint(area = workAreaFor()) {
  if (!panelTree.contains(area?.panel)) area = workAreaFor();
  const profile = window.hermitProfiles?.resolve?.(undefined) ?? null;
  const folder = profile?.cwd || (areaFolder(area) ?? workFolder() ?? '');
  const name = folder ? String(folder).replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || folder : '홈 폴더';
  return { text: `새 터미널: ${profile?.name ?? 'Windows PowerShell 5.1'} · ${name}`, folder, profile: profile?.id ?? 'powershell' };
}
window.newTerminalHint = newTerminalHint;

// 기본 셸 프로필로 새 터미널 탭(Ctrl+T, 탭바의 +).
async function newShellTab(folder, area = workAreaFor()) {
  if (!panelTree.contains(area?.panel)) area = workAreaFor();
  const cwd = folder ?? areaFolder(area) ?? workFolder() ?? await api.home();
  return openProfileTerminal(cwd, undefined, area);
}

// 프로필(셸·에이전트 CLI)로 터미널을 연다. 프로필 매니저가 없으면 Windows PowerShell 5.1.
// 프로필에 시작 폴더가 있으면 그 폴더에서 연다. 탭에는 프로필 id(탭 색·컬러 스킴·배치 저장에 쓴다)와 이름을 붙인다.
async function openProfileTerminal(cwd, profileId, area, activate = true, setup) {
  const profile = window.hermitProfiles?.resolve(profileId);
  const launcher = profile?.launcher ?? 'shell';
  const executable = profile ? window.hermitProfiles.launchExecutable(profile)
    : hermitAgents.isAgent(launcher) ? localStorage.getItem('agent-exe-' + launcher) || undefined : undefined;
  return openWorkspace(profile?.cwd || cwd, launcher, undefined, executable, area ?? null, activate, tab => {
    setup?.(tab);
    if (!profile) return;
    tab.profileId = profile.id;
  });
}

// 새 탭 메뉴의 에이전트: 이 폴더에서 에이전트 CLI를 바로 연다.
async function launchAgentFromMenu(provider) {
  const area = menuArea();
  const cwd = areaFolder(area) ?? workFolder() ?? await api.home();
  return openWorkspace(cwd, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, area);
}

// 작업 메모는 노트다(설계 §3.6). 작업마다 메모 노트 하나(task.memoNote)를 두고 연결한 노트(noteRefs)에도 넣는다.
// 옛 플래너 값(task.planner)은 노트 폴더가 정해져 있을 때 처음 한 번 '<작업 이름> 메모.md'로 내보낸다.
// 폴더가 없으면 값을 그대로 두고(옛 화면에서 계속 고친다) 폴더를 고르면 내보낸다. 옛 값은 지우지 않는다(되돌릴 길).
const memoTitle = task => (task.name || '작업') + ' 메모';
async function linkMemo(task, text) {
  const saved = await api.noteWrite({ suggestedTitle: memoTitle(task), text });
  task.memoNote = saved.file;
  if (window.hermitReviewHeader) window.hermitReviewHeader.linkNote(task.id, saved.file, saved.name);
  else persist();
  return saved;
}
async function exportPlanner(task) {
  if (!task?.planner?.trim() || task.memoNote || !window.hermitNotes?.getFolder()) return false;
  await linkMemo(task, task.planner);
  return true;
}
async function exportPlanners() {
  let moved = 0;
  for (const task of tasks) if (await exportPlanner(task).catch(() => false)) moved++;
  if (moved) toast(`작업 메모 ${moved}개를 노트 폴더로 옮겼습니다.`, { kind: 'info', timeout: 4000 });
  return moved;
}
// 이어받기에 넣을 옛 플래너 값: 메모 노트로 옮겼으면 연결한 노트로 들어가므로 비운다.
function legacyPlanner(task) { return task?.memoNote ? '' : task?.planner ?? ''; }

async function openTaskMemo(task = actionTask()) {
  if (!task) { toast('작업 세션을 열면 그 작업의 메모를 적을 수 있습니다.', { kind: 'info', timeout: 3000 }); return; }
  await exportPlanner(task).catch(report);
  // 노트 폴더가 없고 옛 값이 있으면 옛 화면에서 이어 쓴다(폴더를 고르면 옮긴다).
  if (!task.memoNote && task.planner?.trim()) { openReview('planner'); byId('planner-input').focus(); return; }
  if (task.memoNote && !(await api.noteRead(task.memoNote).then(() => true, () => false))) task.memoNote = '';
  if (!task.memoNote) await linkMemo(task, '# ' + memoTitle(task) + '\n\n');
  const name = task.memoNote.split(/[\\/]/).at(-1).replace(/\.md$/i, '');
  showNote({ id: crypto.randomUUID(), file: task.memoNote, name, text: '' }, workAreaFor());
}
function showPlanner() { return openTaskMemo(); }
document.addEventListener('hermit-notes-folder-change', () => { exportPlanners().catch(report); });
setTimeout(() => { exportPlanners().catch(report); }, 3000);
// Orca's floating-terminal empty state: the quick actions that used to live in the corner popover.
byId('quick-scratch-note').onclick = () => newNote('scratch');
byId('floating-new-note').onclick = () => { Promise.resolve().then(() => newNote('scratch')).catch(report); };
byId('floating-open-note').onclick = () => { Promise.resolve().then(() => showMarkdownNotes('scratch')).catch(report); };
byId('floating-preview').onclick = () => { closeScratchChooser(false); Promise.resolve().then(() => openPreviewPanel()).catch(report); };
renderScratchChooser();
for (const [id, action, keywords] of [
  ['menu-shell', () => newShellTab(undefined, menuArea()), 'powershell terminal shell 셸 터미널'],
  ['menu-planner', showPlanner, 'markdown note planner 플래너'],
  ['menu-codex', () => launchAgentFromMenu('codex'), 'codex agent cli terminal 에이전트 터미널'],
  ['menu-codex-chat', () => window.openAgentChatTab?.({ provider: 'codex', cwd: currentPane()?.promptDirectory || currentPane()?.cwd, area: workAreaFor() }), 'codex chat ui 채팅 에이전트'],
  ['menu-claude', () => launchAgentFromMenu('claude'), 'claude agent cli terminal 에이전트 터미널'],
  ['menu-claude-chat', () => window.openAgentChatTab?.({ provider: 'claude', cwd: currentPane()?.promptDirectory || currentPane()?.cwd, area: workAreaFor() }), 'claude chat ui 채팅 에이전트'],
  ['menu-agy', () => launchAgentFromMenu('agy'), 'antigravity agy gemini google agent cli terminal 에이전트 터미널'],
  ['menu-hermit-tui', () => {
    const area = workAreaFor();
    const cwd = currentPane()?.promptDirectory || currentPane()?.cwd;
    const entries = [['claude', 'Claude Code'], ['codex', 'Codex'], ['agy', 'Antigravity']];
    showContextMenu(entries.map(([provider, label]) => [label, () =>
      window.openAgentChatTab({ provider, cwd, area, tui: true })]), 180, 64, 'Hermit TUI');
  }, 'hermit tui claude codex antigravity agy 자체 채팅'],
  ['menu-goal-review', () => openGoalPresetPreview('review'), '구현 후 다른 에이전트 검토 review preset 목적별'],
  ['menu-goal-plan', () => openGoalPresetPreview('plan'), '리드와 계획 세우기 lead plan preset 목적별'],
  ['menu-goal-test', () => openGoalPresetPreview('test'), '실패한 테스트 분석 failed test preset 목적별']
]) {
  const entry = byId(id);
  entry.dataset.search = keywords;
  entry.onclick = () => { tabMenu.hidePopover(); Promise.resolve().then(action).catch(report); };
}
// New-tab request for the keybinding registry: from the "+" menu it lands in that menu's area.
function newTabFromShortcut() {
  const fromMenu = tabMenu.matches(':popover-open');
  if (fromMenu) tabMenu.hidePopover();
  return newShellTab(undefined, fromMenu ? menuArea() : undefined);
}

// ── 앱 설정(#app-settings) ───────────────────────────────────────────────
const appSettings = byId('app-settings');
const appSettingsForm = appSettings.querySelector('form');
const appSettingsKey = 'workbench-chat-settings-v1';
let storedSettings;
try { storedSettings = JSON.parse(localStorage.getItem(appSettingsKey)); }
catch { storedSettings = null; }
const appPreferences = {
  notifications: storedSettings?.notifications !== false,
  watchPullRequests: storedSettings?.watchPullRequests !== false,
  closeToTray: storedSettings?.closeToTray !== false,
  autoUpdate: storedSettings?.autoUpdate !== false,
  keepRequests: storedSettings?.keepRequests !== false
};

function applyAppPreferences() {
  const fields = appSettingsForm.elements;
  fields['notifications'].checked = appPreferences.notifications;
  fields['watch-pull-requests'].checked = appPreferences.watchPullRequests;
  fields['close-to-tray'].checked = appPreferences.closeToTray;
  api.setCloseToTray(appPreferences.closeToTray).catch(() => {});
  fields['auto-update'].checked = appPreferences.autoUpdate;
  fields['keep-requests'].checked = appPreferences.keepRequests;
  api.setAutoUpdate(appPreferences.autoUpdate).catch(() => {});
}

function openAppSettings() { if (!appSettings.open) appSettings.showModal(); refreshServiceSettings(); window.hermitSettingsControlRefresh?.(); }
byId('open-app-settings').onclick = openAppSettings;
// T22 실행 서비스(실험): 켜고 끄기(다음 시작부터), 지금 상태, 모든 실행 끝내기. 이전 버전 서비스·저장 실패는 알림으로.
const serviceStateLabel = state => !state.enabled ? (state.running ? '꺼짐 · 다음 시작부터 (지금은 켜져 있음)' : '꺼짐')
  : !state.running ? '켜짐 · 다음 시작부터'
  : state.state === 'incompatible' ? '버전이 맞지 않아 쓰지 않음 · 새 터미널은 앱이 직접 띄움'
  : state.state === 'connected' ? '켜짐 · 연결됨' + (state.live ? ' · 붙은 실행 ' + state.live + '개' : '') + (state.mismatch ? ' · 서비스 v' + state.mismatch : '')
  : '켜짐 · 연결 중';
async function refreshServiceSettings() {
  const state = await api.serviceState?.().catch(() => null);
  if (!state) return;
  appSettingsForm.elements['execution-service'].checked = state.enabled;
  byId('execution-service-state').textContent = serviceStateLabel(state);
  byId('execution-service-stop').disabled = !(state.running && state.state === 'connected');
}
byId('execution-service-stop').onclick = () => api.serviceStopAll?.().then(result => {
  if (result?.stopped) toast('실행 서비스의 실행을 끝냈습니다.', { kind: 'info', timeout: 2600 });
  refreshServiceSettings();
}).catch(report);
appSettings.addEventListener('toggle', () => { if (appSettings.open) refreshServiceSettings(); });
{
  let mismatchShown = false, warningShown = false, lostTimer = null, lostShown = false;
  api.onServiceState?.(state => {
    // 연결이 끊겨 다시 붙는 중이 3초를 넘기면 알리고, 다시 붙으면 한 번 더 알린다(설계 §5.2).
    if (state?.state === 'reconnecting' && !lostTimer && !lostShown) {
      lostTimer = setTimeout(() => { lostTimer = null; lostShown = true; toast('실행 서비스 연결이 끊겼습니다. 다시 연결하는 중입니다.', { kind: 'error', timeout: 8000 }); }, 3000);
    } else if (state?.state === 'connected') {
      clearTimeout(lostTimer); lostTimer = null;
      if (lostShown) { lostShown = false; toast('실행 서비스에 다시 연결했습니다.', { kind: 'info', timeout: 3000 }); }
    }
    if (state?.mismatch && !mismatchShown) {
      mismatchShown = true;
      toast('실행 서비스가 이전 버전(v' + state.mismatch + ')으로 돌고 있습니다. 실행이 모두 끝나면 새 버전으로 바뀝니다.', { kind: 'info', timeout: 8000 });
    }
    if (appSettings.open) refreshServiceSettings();
  });
  // 화면 프로세스가 죽어 다시 떴을 때(main.cjs watchRenderer). 터미널은 restoreWorkbenchLayout이 다시 붙인다.
  api.onRendererRecovered?.(info => toast('화면이 멈춰 다시 열었습니다.' + (info?.terminals ? ' 실행 중이던 터미널 ' + info.terminals + '개는 이어집니다.' : ''),
    { kind: 'info', timeout: 10000, action: { label: '진단 보기', run: () => window.hermitDiagnostics?.() } }));
  // T24: CLI·MCP가 연 터미널을 탭으로 받는다(시작 때 살아 있던 것은 restoreWorkbenchLayout이 받는다).
  api.onServiceAdopt?.(live => {
    if (!live?.id || panes.has(live.id)) return;
    openWorkspace(live.cwd, 'shell', undefined, undefined, workAreaFor(), false, next => { next.attachLive = live; })
      .then(() => toast((live.meta?.initiator === 'mcp' ? 'MCP' : 'CLI') + '가 터미널을 열었습니다: ' + (String(live.cwd).split(/[\\/]/).filter(Boolean).at(-1) || live.cwd), { kind: 'info', timeout: 4000 }))
      .catch(report);
  });
  // T23: 이전 서비스가 정리하지 못하고 끝난 실행(장애·재부팅). 자동 재실행은 없고, 탭은 저장된 기록으로 다시 연다.
  api.onServiceRecovered?.(list => {
    const ptys = list.filter(item => item.kind === 'pty');
    const corrupt = list.some(item => item.kind === 'checkpoint' && item.reason === 'corrupt');
    if (ptys.length) {
      const reboot = ptys.every(item => item.reason === 'reboot');
      toast((reboot ? '컴퓨터를 다시 시작해' : '실행 서비스가 비정상 종료되어') + ' 터미널 ' + ptys.length + '개가 끝났습니다. 자동으로 다시 실행하지 않습니다.', { kind: reboot ? 'info' : 'error', timeout: 10000 });
    }
    if (corrupt) toast('실행 서비스 상태 파일이 손상되어 따로 보관했습니다(state.json.corrupt-*).', { kind: 'error', timeout: 10000 });
    // §5.6: 끝난 실행의 폴더에 시작 뒤 Git 변경이 있으면 결과를 확인하라고 알린다(그 탭으로 가서 변경 패널을 연다).
    for (const item of ptys.filter(entry => entry.changed === true).slice(0, 5)) {
      const folder = String(item.cwd || '').split(/[\\/]/).filter(Boolean).at(-1) || item.cwd;
      toast('결과 미확인 · 변경 대조 필요: ' + folder + ' (서비스가 끝나기 전 이 폴더에 Git 변경이 있었습니다)', { kind: 'error', eventKey: 'service-changed:' + item.id, action: { label: '변경 보기', run: () => {
        const tab = workAreaTabList().find(candidate => candidate.panes && historyIdFor(candidate) === item.meta?.historyId);
        if (tab?.workArea) showWorkAreaTab(tab, tab.workArea);
        openReview('changes');
      } } });
    }
  });
  api.onServiceWarning?.(warning => {
    if (warningShown) return;
    warningShown = true;
    toast(warning?.code === 'disk-full' ? '실행 서비스가 기록을 저장하지 못했습니다(저장 공간 부족). 실행은 계속됩니다.' : '실행 서비스가 기록을 저장하지 못했습니다. 실행은 계속됩니다.', { kind: 'error', timeout: 8000 });
  });
}
appSettingsForm.oninput = event => {
  if (event?.target?.name === 'execution-service') {
    api.serviceConfig?.({ enabled: event.target.checked }).then(refreshServiceSettings).catch(report);
    return;
  }
  const fields = appSettingsForm.elements;
  appPreferences.notifications = fields['notifications'].checked;
  appPreferences.watchPullRequests = fields['watch-pull-requests'].checked;
  appPreferences.closeToTray = fields['close-to-tray'].checked;
  appPreferences.autoUpdate = fields['auto-update'].checked;
  const keptRequests = appPreferences.keepRequests;
  appPreferences.keepRequests = fields['keep-requests'].checked;
  // 끄면 이미 저장한 요청과 답의 글도 지운다.
  if (keptRequests && !appPreferences.keepRequests) api.sessionForgetRequests().catch(report);
  localStorage.setItem(appSettingsKey, JSON.stringify({ ...storedSettings, ...appPreferences }));
  applyAppPreferences();
};
applyAppPreferences();

