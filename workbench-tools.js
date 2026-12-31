const toolsDialog = byId('workbench-tools-dialog');
const toolsBody = byId('workbench-tools-body');

function toolElement(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function toolDialog(title) {
  byId('workbench-tools-title').textContent = title;
  const content = toolElement('div', '', 'tool-content');
  toolsBody.replaceChildren(content);
  if (!toolsDialog.open) toolsDialog.showModal();
  return content;
}

function toolError(target, error) {
  target.textContent = error.message || String(error);
  target.className = 'tool-error';
}

function toolSection(content, title, items, render) {
  const details = toolElement('details');
  details.append(toolElement('summary', `${title} (${items.length})`));
  if (items.length) items.forEach(item => details.append(render(item)));
  else details.append(toolElement('p', '항목 없음', 'tool-muted'));
  content.append(details);
  return details;
}

async function showPullDetails(cwd, repository, pull) {
  // 가운데 작업 탭으로 연다(pr-tab.mjs). 모듈을 못 읽었을 때만 아래 대화상자로 보여 준다.
  if (window.hermitPrTab) return window.openPullRequestTab({ cwd, repository, number: pull.number, title: pull.title });
  const content = toolDialog(`#${pull.number} ${pull.title}`);
  const state = toolElement('p', 'PR 상세 정보를 불러오는 중…');
  content.append(state);
  try {
    const detail = await api.githubDetails(cwd, pull.number);
    state.textContent = [detail.state, detail.author?.login, `${detail.headRefName} → ${detail.baseRefName}`, detail.reviewDecision].filter(Boolean).join(' · ');
    if (detail.body) content.append(toolElement('p', detail.body, 'tool-text'));
    toolSection(content, '변경 파일', detail.files ?? [], file => toolElement('div', `${file.path}  +${file.additions} −${file.deletions}`, 'tool-row')).open = true;
    toolSection(content, '리뷰', detail.reviews ?? [], review => {
      const row = toolElement('div', '', 'tool-row');
      row.append(toolElement('strong', `${review.author?.login ?? '알 수 없음'} · ${review.state}`));
      if (review.body) row.append(toolElement('div', review.body, 'tool-text'));
      return row;
    });
    toolSection(content, '체크', detail.statusCheckRollup ?? [], check => toolElement('div', `${check.name ?? check.context} · ${check.conclusion || check.state || check.status}`, 'tool-row'));
    const actions = toolElement('div', '', 'tool-actions');
    const patch = toolElement('pre', '', 'tool-patch');
    patch.hidden = true;
    const view = button('전체 diff', async () => {
      view.disabled = true;
      patch.hidden = false;
      patch.textContent = 'diff를 불러오는 중…';
      try { patch.textContent = await api.githubDetails(cwd, pull.number, true) || '변경 내용 없음'; }
      catch (error) { patch.textContent = error.message; view.disabled = false; }
    });
    actions.append(view, button('GitHub에서 열기', () => api.githubOpen(repository, pull.number)));
    content.append(actions, patch);
  } catch (error) { toolError(state, error); }
}

async function showCommitDetails(cwd, hash) {
  const content = toolDialog(`커밋 ${hash.slice(0, 12)}`);
  const summary = toolElement('pre', '커밋 정보를 불러오는 중…');
  content.append(summary);
  try { summary.textContent = await api.gitCommitDetails(cwd, hash); }
  catch (error) { toolError(summary, error); }
}

function toolInput(label, placeholder, maxLength) {
  const field = toolElement('label', label);
  const input = toolElement('input');
  input.required = true;
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  field.append(input);
  return { field, input };
}

async function showWorktrees(cwd) {
  const content = toolDialog('Git worktree');
  const list = toolElement('div', 'worktree를 불러오는 중…', 'tool-list');
  content.append(toolElement('p', cwd, 'tool-muted'), list);
  try {
    const entries = await api.gitWorktrees(cwd);
    list.replaceChildren();
    entries.forEach(entry => {
      const row = toolElement('div', '', 'tool-row tool-list-row');
      const name = toolElement('div');
      name.append(toolElement('strong', entry.branch ?? entry.head?.slice(0, 8) ?? 'bare'));
      name.append(toolElement('div', entry.path, 'tool-muted'));
      row.append(name);
      if (!entry.bare && !entry.prunable) row.append(button('터미널 열기', () => {
        toolsDialog.close();
        return newShellTab(entry.path);
      }));
      if (entry.prunable) row.append(toolElement('span', '폴더 없음', 'tool-muted'));
      list.append(row);
    });
    const form = toolElement('form', '', 'tool-form');
    const branch = toolInput('새 브랜치', 'feature/task', 200);
    const directory = toolInput('새 worktree 폴더의 절대 경로', 'C:\\Projects\\my-task', 1024);
    const create = toolElement('button', '현재 HEAD에서 생성');
    const feedback = toolElement('p');
    feedback.setAttribute('role', 'status');
    form.append(branch.field, directory.field, create, feedback);
    form.onsubmit = async event => {
      event.preventDefault();
      create.disabled = true;
      try {
        await api.gitCreateWorktree(cwd, directory.input.value.trim(), branch.input.value.trim());
        if (content.isConnected && toolsDialog.open) await showWorktrees(cwd);
      } catch (error) { toolError(feedback, error); }
      finally { create.disabled = false; }
    };
    const createPanel = toolElement('details', '', 'worktree-create');
    createPanel.append(toolElement('summary', '새 worktree 만들기…'),
      toolElement('p', '기준 폴더 · ' + cwd + ' · 현재 HEAD에서 새 브랜치와 폴더를 만듭니다.', 'tool-muted'), form);
    content.append(createPanel);
  } catch (error) { toolError(list, error); }
}

function loadToolSettings(key) {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; }
  catch { return {}; }
}

function projectDirectory(cwd) {
  const key = terminalFolderKey(cwd);
  return [...projectFolders].filter(folder => {
    const project = terminalFolderKey(folder);
    return key === project || key.startsWith(project + '\\');
  }).sort((a, b) => b.length - a.length)[0] ?? cwd;
}

const layoutKey = 'workbench-terminal-layouts-v1';
const lastLayoutKey = 'workbench-last-terminal-layout-v1';
const maxLayoutPanes = 16;
let restoringLayoutPreset = false;

// 저장하는 배치: 분할 트리와 잎마다 그 잎에 보이는 터미널(셸·에이전트 CLI 프로필, 폴더, 이름). 비율도 함께 저장한다.
function terminalLeaf(tab, selectedPane) {
  const pane = tab?.activePane;
  if (!pane?.running || pane.launcher === 'claude-login') return null;
  return { cwd: pane.promptDirectory || pane.cwd, launcher: pane.launcher, profileId: tab.profileId, name: tab.name, focused: pane === selectedPane };
}

function layoutBranch(first, last, axis, ratio, resized = true) {
  if (!first || !last) return first ?? last;
  return { first, last, axis, ratio, resized };
}

function workspaceLayout(node, selectedPane) {
  if (!node) return null;
  if (node.matches('.workspace-split')) {
    return layoutBranch(workspaceLayout(node.firstElementChild, selectedPane),
      workspaceLayout(node.lastElementChild, selectedPane), node.dataset.axis,
      parseFloat(node.style.getPropertyValue('--panel-ratio')) || 50, 'resized' in node.dataset);
  }
  const tab = node.terminalTab ?? (node === terminalDock ? active : null);
  return tab && !tab.task ? terminalLeaf(tab, selectedPane) : null;
}

function layoutSize(node) {
  return !node ? 0 : node.cwd ? 1 : layoutSize(node.first) + layoutSize(node.last);
}

// 작업 영역 배치(renderer/workspace)를 복원할 때 쓰는 탭 하나 되살리기.
// 저장해 둔 셸 탭 하나를 띄운다: 옛 기록 아래에 새 셸을 연다. 숨은 탭의 자리 표시(layout.js)도 처음 볼 때 이 길로 연다.
async function openShellEntry(entry, area, { saved = null, activate = false, onTab } = {}) {
  const setup = next => {
    if (window.hermitHistory?.validId(entry.historyId)) {
      next.historyId = entry.historyId;
      if (saved) next.pendingHistory = saved;
    }
    onTab?.(next);
  };
  const profile = entry.profileId && window.hermitProfiles?.list().find(item => item.id === entry.profileId);
  const pane = profile && !profile.agent
    ? await openProfileTerminal(entry.cwd, profile.id, area, activate, setup)
    : await openWorkspace(entry.cwd, ['shell', 'pwsh'].includes(entry.launcher) ? entry.launcher : 'shell', undefined, undefined, area, activate, setup);
  if (pane?.tab && entry.customName) renameTab(pane.tab, entry.customName);
  return pane;
}

// hidden: 가려진 탭으로 되살린다. 일반 셸은 프로세스를 띄우지 않고 자리만 잡는다(F10).
async function restoreContentTab(entry, area, { hidden = false } = {}) {
  let tab;
  if (entry.type === 'note' && entry.file && !noteTabs.has(entry.id)) {
    try {
      const loaded = await api.noteRead(entry.file);
      tab = buildNoteTab({ id: entry.id, ...loaded, view: entry.view });
    } catch {}
  } else if (entry.type === 'note' && typeof entry.text === 'string' && !noteTabs.has(entry.id)) {
    tab = buildNoteTab({ id: entry.id, name: entry.name || '제목 없는 노트', text: entry.text, view: entry.view });
  } else if (entry.type === 'note' && Object.hasOwn(notes, entry.id) && !noteTabs.has(entry.id)) {
    tab = buildNoteTab({ ...notes[entry.id], view: entry.view });
  } else if (entry.type === 'preview') {
    tab = openPreviewPanel(area, entry);
  } else if (entry.type === 'orchestration') {
    tab = window.openOrchestration?.({ area, saved: entry });
  } else if (entry.type === 'control' || entry.type === 'agents') {
    // 관제(예전의 세션 현황 포함)는 겹쳐 여는 화면이라 탭으로 되살리지 않는다.
    tab = window.hermitControl.open({ saved: entry });
  } else if (entry.type === 'source' && typeof entry.root === 'string' && typeof entry.path === 'string') {
    tab = await openSourceTab(entry.root, entry.path, entry.line, area, entry);
  } else if (entry.type === 'file' && typeof entry.root === 'string' && typeof entry.path === 'string') {
    // F1 파일 보기(이미지·PDF·미디어·표·바이너리): 경로·종류·보던 위치를 되살린다.
    tab = await openFileTab(entry.root, entry.path, { area, saved: entry, ref: typeof entry.ref === 'string' ? entry.ref : undefined });
  } else if (entry.type === 'diff' && typeof entry.cwd === 'string' && typeof entry.name === 'string') {
    tab = await openDiffTab(entry.cwd, { name: entry.name, kind: entry.kind, base: entry.base, target: entry.target, scopeLabel: entry.scopeLabel }, area, entry);
  } else if (entry.type === 'shell' && typeof entry.cwd === 'string') {
    // 셸 프로필은 그 프로필로 다시 띄우고, 에이전트 CLI 탭은 같은 폴더의 기본 셸로 되살린다(대화는 작업 세션으로 이어 간다).
    // C1: 저장해 둔 기록이 있으면 셸은 그 기록 아래에 새로 열고, 에이전트였던 탭은 자리 표시로 둔다.
    const history = window.hermitHistory;
    const saved = history?.validId(entry.historyId) ? await api.scrollbackLoad(entry.historyId).catch(() => null) : null;
    // T22: 실행 서비스에 아직 살아 있는 터미널이면 자리 표시 없이 그 터미널에 다시 붙는다(openPane이 기록 ID로 가져간다).
    const live = history?.validId(entry.historyId) ? window.hermitServiceLive?.peek(entry.historyId) : null;
    if (saved?.provider && !live) tab = history.placeholder(entry, saved, area);
    else if (!live && hidden && history?.shellPlaceholder) tab = history.shellPlaceholder(entry, area);
    else if (live && live.meta?.launcher && !['shell', 'pwsh'].includes(live.meta.launcher) && !entry.profileId) {
      const pane = await openWorkspace(entry.cwd, live.meta.launcher, undefined, undefined, area, false, next => { next.historyId = entry.historyId; });
      if (pane?.tab && entry.customName) renameTab(pane.tab, entry.customName);
      tab = pane?.tab;
    } else {
      tab = (await openShellEntry(entry, area, { saved }))?.tab;
    }
  }
  if (tab && !tab.workArea) attachWorkAreaTab(tab, area, false);
  return tab;
}

// 고정은 실행 중인 이 창의 터미널에만 속한다. 배치 저장 형식에는 넣지 않는다.
const layoutPins = new Map();
async function saveWorkspaceLayout() {
  const pane = focusedPanel.terminalTab?.activePane ?? currentPane();
  const tree = workspaceLayout(panelTree.firstElementChild, pane);
  const count = layoutSize(tree);
  if (!count || count > maxLayoutPanes) throw new Error(`터미널 패널 1~${maxLayoutPanes}개를 배치한 뒤 저장하세요.`);
  const folder = reviewCwd() ?? pane?.cwd;
  if (!folder) throw new Error('배치를 저장할 폴더가 없습니다. 먼저 그 폴더의 터미널을 여세요.');
  const cwd = projectDirectory(folder);
  const key = terminalFolderKey(cwd);
  const layouts = loadToolSettings(layoutKey);
  layouts[key] = { cwd, tree, savedAt: Date.now() };
  localStorage.setItem(layoutKey, JSON.stringify(layouts));
  localStorage.setItem(lastLayoutKey, key);
  const pinned = window.hermitReviewPin?.getPane();
  const slot = pinned ? matchOpenLayout(tree).matched.findIndex(tab => tab?.activePane === pinned) : -1;
  if (slot >= 0) layoutPins.set(key, { savedAt: layouts[key].savedAt, slot, paneId: pinned.id });
  else layoutPins.delete(key);
  status(`${cwd} · 터미널 패널 ${count}개 배치 저장됨`);
}

async function restoreWorkspaceLayout(entry) {
  if (restoringLayoutPreset) return;
  restoringLayoutPreset = true;
  try {
    const anchor = workAreaFor().panel;
    let selectedPane;
    let firstPane;
    let failed = 0;
    async function mount(node) {
      if (node.cwd) {
        const launcher = node.launcher ?? 'shell';
        const pane = node.profileId && window.hermitProfiles
          ? await openProfileTerminal(node.cwd, node.profileId, null, false)
          : await openWorkspace(node.cwd, launcher, undefined, undefined, null, false);
        if (!pane || pane.exited || !panes.has(pane.id)) {
          if (pane && panes.has(pane.id)) await closeTab(pane.tab, { confirm: false });
          failed++;
          return null;
        }
        if (node.name) renameTab(pane.tab, node.name);
        firstPane ??= pane;
        if (node.focused) selectedPane = pane;
        return mountTerminalPanel(pane);
      }
      const first = await mount(node.first);
      const last = await mount(node.last);
      if (!first || !last) return first ?? last;
      const { split, divider } = createWorkspaceSplit(node.axis === 'horizontal');
      if (node.resized) split.dataset.resized = 'true';
      split.append(first, divider, last);
      setWorkspaceRatio(split, node.ratio);
      return split;
    }
    const count = layoutSize(entry.tree);
    if (!count || count > maxLayoutPanes) throw new Error('저장된 패널 배치를 읽을 수 없습니다.');
    const root = await mount(entry.tree);
    if (root) {
      const target = panelTree.contains(anchor) ? anchor : panelTree.querySelector('.workspace-panel');
      // 빈 패널(시작 화면)이면 그 자리를 배치로 바꾸고, 아니면 오른쪽에 붙인다.
      if (target?.workArea && !target.workArea.tabs.size && panelTree.querySelectorAll('.workspace-panel').length === 1) target.replaceWith(root);
      else placeWorkspacePanel(root, target, 'right');
      const pane = selectedPane ?? firstPane;
      focusWorkspacePanel(pane.tab.workspacePanel);
      selectTab(pane.tab, true);
      localStorage.setItem(lastLayoutKey, terminalFolderKey(entry.cwd));
      saveWorkbenchLayout();
    }
    status(`터미널 패널 ${count - failed}개 복원${failed ? ` · ${failed}개 열기 실패` : ''}`);
  } finally { restoringLayoutPreset = false; }
}

// 폴더와 프로필이 같아도 탭을 구분하지 못하면 자동 선택하지 않는다.
function matchOpenLayout(tree) {
  const tabs = allWorkAreaTabs().filter(tab => !tab.task && tab.activePane && terminalLeaf(tab));
  const used = new Set(), matched = [], info = [];
  const walk = node => {
    if (!node) return null;
    if (!node.cwd) return { axis: node.axis, ratio: node.ratio, resized: node.resized, first: walk(node.first), last: walk(node.last) };
    const options = tabs.filter(tab => {
      const entry = terminalLeaf(tab);
      return terminalFolderKey(entry.cwd) === terminalFolderKey(node.cwd) && (entry.launcher ?? 'shell') === (node.launcher ?? 'shell') &&
        (entry.profileId ?? '') === (node.profileId ?? '') && (!node.name || node.name === entry.name);
    });
    const tab = options.length === 1 && !used.has(options[0]) ? options[0] : null;
    const mark = tab ? '열림' : options.length ? '구분 필요' : '없음';
    info.push([node.focused ? '활성 칸' : '', node.name || node.launcher || '셸', node.cwd, mark].filter(Boolean).join(' · '));
    matched.push(tab);
    if (!tab) return null;
    used.add(tab);
    return { tab, focused: node.focused };
  };
  const root = walk(tree);
  return { root, matched, info, count: used.size };
}

function matchingLayoutPin(entry) {
  const saved = layoutPins.get(terminalFolderKey(entry.cwd));
  const review = window.hermitReviewPin;
  if (!saved || saved.savedAt !== entry.savedAt || !review || review.pinnedId() || review.hasClosedPin() || review.isFleetMode()) return null;
  const pane = matchOpenLayout(entry.tree).matched[saved.slot]?.activePane;
  return pane?.id === saved.paneId && panes.get(saved.paneId) === pane && pane.running && pane.tab.workArea?.current === pane.tab ? pane : null;
}

function layoutPreview(entry, content) {
  const preview = matchOpenLayout(entry.tree);
  const paneIds = preview.matched.map(tab => tab?.activePane?.id);
  const section = toolElement('details', '', 'layout-preview');
  const map = node => {
    if (node.cwd) return toolElement('span', node.focused ? '활성' : node.name || '셸', 'layout-slot');
    const group = toolElement('div', '', 'layout-tree');
    group.dataset.axis = node.axis;
    group.append(map(node.first), map(node.last));
    return group;
  };
  const apply = button('열린 탭만 재배치', () => {
    const now = matchOpenLayout(entry.tree);
    if (!now.count || now.matched.length !== paneIds.length || now.matched.some((tab, i) =>
      tab !== preview.matched[i] || tab?.activePane?.id !== paneIds[i])) {
      toast('열린 탭이 바뀌었습니다. 배치를 다시 확인하세요.', { kind: 'warn' });
      return;
    }
    toolsDialog.close();
    if (!window.arrangeOpenTabs(now.root)) return;
    const undoId = window.layoutUndoId();
    const target = matchingLayoutPin(entry);
    const stale = () => toast('배치나 검토 대상이 바뀌었습니다. 현재 작업을 확인하세요.', { kind: 'warn' });
    const paneId = target?.id;
    toast(target ? `재배치 완료 · 이전 검토 대상 ${target.tab.name || '셸'}` : '열린 탭을 재배치했습니다.', {
      timeout: 8000, action: { label: '되돌리기', run: () => window.layoutUndoId() === undoId ? window.undoLayout() : stale() },
      actions: target ? [{ label: '검토 다시 고정', run: () => {
        const pane = matchingLayoutPin(entry);
        if (window.layoutUndoId() !== undoId || !pane || pane.id !== paneId) return stale();
        window.hermitReviewPin.toggle(pane);
      } }] : []
    });
  });
  apply.disabled = preview.count === 0;
  const pin = matchingLayoutPin(entry);
  section.append(toolElement('summary', '배치 미리보기 · 열린 탭 ' + preview.count + '/' + preview.info.length),
    map(entry.tree), ...preview.info.map(text => toolElement('p', text, 'tool-muted')),
    toolElement('p', '없는 칸은 건너뜁니다. 다른 탭은 활성 칸에 모으고 명령은 실행하지 않습니다.', 'tool-muted'));
  if (pin) section.append(toolElement('p', '검토 대상 · ' + tabLabel(pin.tab) + ' · 적용 후 다시 고정할 수 있습니다.', 'tool-muted layout-pin-hint'));
  const actions = toolElement('div', '', 'tool-actions');
  actions.append(apply, button('현재 배치 유지', () => toolsDialog.close()));
  section.append(actions);
  content.append(section);
}

function showWorkspaceLayouts() {
  const content = toolDialog('저장된 터미널 배치');
  const layouts = loadToolSettings(layoutKey);
  const keys = Object.keys(layouts);
  if (!keys.length) content.append(toolElement('p', '열려 있는 셸의 위치와 분할을 저장합니다. 다음에 배치만 다시 적용할 수 있습니다.', 'tool-muted'),
    button('현재 배치 저장', async () => { await saveWorkspaceLayout(); showWorkspaceLayouts(); }));
  for (const key of keys) {
    const entry = layouts[key];
    const row = toolElement('div', '', 'tool-row tool-list-row');
    const text = toolElement('div');
    text.append(toolElement('strong', entry.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? entry.cwd),
      toolElement('div', entry.cwd + ' · 터미널 ' + layoutSize(entry.tree) + '개' + (entry.savedAt ? ' · ' + new Date(entry.savedAt).toLocaleString('ko-KR') : ''), 'tool-muted'));
    const actions = toolElement('div', '', 'tool-actions');
    layoutPreview(entry, text);
    actions.append(button('새 터미널로 열기', () => {
      toolsDialog.close();
      return restoreWorkspaceLayout(entry);
    }), button('삭제', async () => {
      if (!await confirmAction({ title: '저장된 배치를 지울까요?', target: entry.cwd, confirmLabel: '삭제', danger: true })) return;
      const next = loadToolSettings(layoutKey);
      delete next[key];
      localStorage.setItem(layoutKey, JSON.stringify(next));
      layoutPins.delete(key);
      showWorkspaceLayouts();
    }));
    row.append(text, actions);
    content.append(row);
  }
}

const runProfilesKey = 'workbench-run-profiles-v1';

// 이 명령이 등록된 프로필이면 그 프로필이 요구하는 증거('tests': 시험 건수).
function runProfileNeeds(cwd, command) {
  const profiles = loadToolSettings(runProfilesKey)[terminalFolderKey(cwd)] ?? [];
  return profiles.find(profile => profile.command === command)?.needs ?? '';
}

function showRunProfiles(cwd) {
  const content = toolDialog('실행 프로필');
  const key = terminalFolderKey(cwd);
  const stored = loadToolSettings(runProfilesKey);
  const profiles = stored[key] ?? [];
  content.append(toolElement('p', cwd, 'tool-muted'),
    toolElement('p', '저장한 명령은 이 폴더에서 실행합니다. 시험 건수를 요구하면 결과를 읽지 못한 검사도 통과하지 않습니다.', 'tool-muted'));
  const form = toolElement('form', '', 'tool-form');
  const name = toolInput('이름', '개발 서버', 80);
  const command = toolInput('PowerShell 명령', 'npm run dev', 500);
  const needs = toolElement('input');
  needs.type = 'checkbox';
  const needsField = toolElement('label', '', 'tool-check');
  needsField.append(needs, ' 시험 건수까지 확인');
  needsField.title = '시험이 0건이거나 건수를 읽지 못하면 종료 코드가 0이어도 통과로 치지 않습니다.';
  const save = toolElement('button', '프로필 추가');
  const feedback = toolElement('p');
  feedback.setAttribute('role', 'status');
  let editing;
  const cancel = button('편집 취소', () => {
    editing = undefined;
    form.reset();
    save.textContent = '프로필 추가';
    cancel.hidden = true;
  });
  cancel.className = 'ghost';
  cancel.hidden = true;
  function persist(next) {
    stored[key] = next;
    localStorage.setItem(runProfilesKey, JSON.stringify(stored));
    showRunProfiles(cwd);
  }
  profiles.forEach(profile => {
    const row = toolElement('div', '', 'tool-row tool-list-row');
    const text = toolElement('div');
    text.append(toolElement('strong', profile.name), toolElement('code', profile.command));
    const records = availableResults().filter(record => record.sourceCwd && terminalFolderKey(record.sourceCwd) === key && record.command?.trim() === profile.command.trim());
    const verified = tasks.filter(task => task.cwd && terminalFolderKey(task.cwd) === key).map(task => task.verification)
      .filter(result => result?.command?.trim() === profile.command.trim() && result.profile === profile.name);
    const last = [...records, ...verified].sort((a, b) => b.at - a.at)[0];
    if (last) {
      const tests = profile.needs === 'tests' || window.hermitCheck.isTestCommand(profile.command);
      const counts = last.counts ?? (tests ? window.hermitCheck.parseTestCounts(last.output ?? '') : null);
      const when = last.at ? new Date(last.at).toLocaleString('ko-KR') : '시각 미확인';
      const code = Number.isFinite(last.exitCode) ? '종료 코드 ' + last.exitCode : '종료 코드 미확인';
      const summary = [when, last.result || (last.exitCode ? '실패' : '셸 기록'), code, tests ? window.hermitCheck.countText(counts) || '검사 건수 미확인' : ''].filter(Boolean).join(' · ');
      text.append(toolElement('small', summary), button('마지막 결과 보기', () => {
        const log = toolDialog('실행 기록 · ' + profile.name);
        log.append(toolElement('p', cwd), toolElement('p', summary), toolElement('pre', last.output || '출력 기록 없음'));
      }));
    } else text.append(toolElement('small', '실행 기록 없음 · 이 폴더와 명령 기준'));
    const actions = toolElement('div', '', 'tool-actions');
    actions.append(button('실행', async () => {
      toolsDialog.close();
      const pane = await newShellTab(cwd);
      if (!pane?.running) throw new Error('PowerShell 프로필 실행에 실패했습니다.');
      renameTab(pane.tab, profile.name);
      await api.input(pane.id, profile.command + '\r');
    }), button('편집', () => {
      editing = profile.id;
      name.input.value = profile.name;
      command.input.value = profile.command;
      needs.checked = profile.needs === 'tests';
      save.textContent = '프로필 저장';
      cancel.hidden = false;
      name.input.focus();
    }), button('삭제', async () => {
      if (!await confirmAction({ title: '실행 프로필을 지울까요?', target: profile.name, details: [profile.command], confirmLabel: '삭제', danger: true })) return;
      persist(profiles.filter(item => item.id !== profile.id));
    }));
    row.append(text, actions);
    content.append(row);
  });
  const buttons = toolElement('div', '', 'tool-actions');
  buttons.append(save, cancel);
  form.append(name.field, command.field, needsField, buttons, feedback);
  form.onsubmit = event => {
    event.preventDefault();
    const profile = { id: editing ?? crypto.randomUUID(), name: name.input.value.trim(), command: command.input.value.trim(), ...(needs.checked ? { needs: 'tests' } : {}) };
    try {
      if (!profile.name || !profile.command || /[\x00-\x1f\x7f]/.test(profile.command)) throw new Error('이름과 한 줄짜리 PowerShell 명령을 입력하세요.');
      if (!editing && profiles.length >= 20) throw new Error('폴더당 실행 프로필은 최대 20개입니다.');
      persist(editing ? profiles.map(item => item.id === editing ? profile : item) : [...profiles, profile]);
    } catch (error) { toolError(feedback, error); }
  };
  content.append(form);
}

function parsePreviewAddress(value) {
  const input = value.trim();
  try {
    const address = new URL(/^https?:\/\//i.test(input) ? input : 'http://' + input);
    if (['http:', 'https:'].includes(address.protocol) && ['localhost', '127.0.0.1'].includes(address.hostname) && !address.username && !address.password) return address.href;
  } catch {}
  throw new Error('localhost 또는 127.0.0.1 주소를 입력하세요.');
}

function openPreviewPanel(area = workAreaFor(), saved) {
  const panel = toolElement('section', '', 'preview-panel work-document');
  const toolbar = toolElement('form', '', 'preview-toolbar');
  const input = toolElement('input');
  input.placeholder = 'http://localhost:5173';
  input.setAttribute('aria-label', '로컬 개발 서버 주소');
  input.required = true;
  const load = toolElement('button', '열기');
  let address;
  const reload = button('새로고침', () => toolbar.requestSubmit());
  const external = button('외부 브라우저', () => api.openLocalPreview(address));
  external.title = '표시 중인 주소를 기본 브라우저에서 열기';
  // 스크린샷을 앱 데이터에 PNG로 저장하고, 그 경로를 활성 터미널에 넣는다(Claude Code·Codex는 이미지 경로를 읽는다).
  const capture = button('스크린샷', async () => {
    const rect = frame.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) { toast('미리보기 화면이 보이지 않습니다.', { kind: 'warn' }); return; }
    capture.disabled = true;
    try {
      const saved = await api.previewCapture({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      // 리뷰 산출물(Phase 5): 고른 작업이 있으면 그 작업의 캡처로도 남긴다(코드 상태와 함께, 수정 전후 비교용).
      const task = typeof actionTask === 'function' ? actionTask() : null;
      if (task) window.hermitArtifacts?.saveCapture(task, saved.path, address);
      await window.ptyBridge.pasteToActiveTerminal(window.hermitTextUtils.quotePath(saved.path) + ' ', { label: '미리보기 스크린샷' });
    } catch (error) { report(error); }
    finally { capture.disabled = !address; }
  });
  capture.title = '미리보기 화면을 PNG로 저장하고 경로를 활성 터미널에 넣습니다';
  capture.className = 'preview-capture-btn';
  capture.title = '화면을 PNG로 저장하고 활성 터미널에 경로 붙여넣기';
  reload.disabled = external.disabled = capture.disabled = true;
  const feedback = toolElement('p', '', 'tool-error');
  feedback.hidden = true;
  feedback.setAttribute('role', 'status');
  let frame = toolElement('iframe');
  frame.title = '로컬 개발 서버';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin');
  frame.referrerPolicy = 'no-referrer';
  frame.hidden = true;
  const previewTools = [reload, external, capture];
  const showTools = visible => {
    for (const item of previewTools) item.hidden = item.disabled = !visible;
  };
  showTools(false);
  let loaded = false;
  let pending;
  input.oninput = () => {
    showTools(loaded && address === input.value);
    load.textContent = '열기';
  };
  toolbar.append(input, load, ...previewTools);
  toolbar.onsubmit = event => {
    event.preventDefault();
    try {
      const url = parsePreviewAddress(input.value);
      pending?.();
      loaded = false;
      showTools(false);
      input.value = address = url;
      const next = frame.cloneNode(false);
      next.removeAttribute('src');
      next.name = 'hermit-preview-' + crypto.randomUUID();
      next.hidden = false;
      feedback.textContent = '로컬 서버 연결 중…';
      feedback.hidden = false;
      load.textContent = '다시 열기';
      const finish = error => {
        if (frame !== next) return;
        pending?.();
        pending = null;
        if (error) {
          next.hidden = true;
          const target = new URL(url);
          feedback.textContent = '포트 ' + (target.port || (target.protocol === 'https:' ? '443' : '80')) + ' 연결 실패 · ' + error;
          load.textContent = '다시 시도';
          return;
        }
        loaded = true;
        load.textContent = '열기';
        tab.previewAddress = url;
        feedback.hidden = true;
        showTools(input.value === url);
        saveWorkbenchLayout();
      };
      const off = api.onPreviewResult((id, error) => {
        if (id === next.name) finish(error);
      });
      const timeout = setTimeout(() => finish('응답 시간 초과'), 30000);
      pending = () => { off(); clearTimeout(timeout); };
      next.src = url;
      frame.replaceWith(next);
      frame = next;
      external.title = '기본 브라우저에서 열기 · ' + address;
    } catch (error) {
      pending?.();
      pending = null;
      loaded = false;
      showTools(false);
      load.textContent = '다시 시도';
      toolError(feedback, error);
      feedback.hidden = false;
    }
  };
  const pane = area.current?.activePane ?? currentPane();
  if (pane) input.value = recentContext(pane).text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+/i)?.[0] ?? '';
  panel.append(toolbar, feedback, frame);
  const tab = { name: '웹 미리보기', icon: 'web', host: panel, cwd: area.current?.cwd ?? pane?.cwd ?? reviewCwd() };
  // 포트 배너 등에서 이 미리보기 탭을 다른 주소로 다시 쓴다.
  tab.previewPaneId = saved?.previewPaneId ?? pane?.id;
  tab.onClose = () => pending?.();
  tab.navigate = url => { input.value = url; toolbar.requestSubmit(); };
  attachWorkAreaTab(tab, area, !saved);
  if (saved) {
    tab.cwd = saved.cwd;
    input.value = saved.address ?? '';
    if (input.value) toolbar.requestSubmit();
  } else activateWorkAreaTab(tab);
  return tab;
}

// 터미널 동작(복사·지우기·결과·이어받기): 작업 영역에서는 탭 줄의 ⋯(패널 메뉴) 위쪽에, 스크래치에서는 그 탭 줄의 ⋯에 나온다.
function terminalMenuEntries(pane) {
  const buffer = pane.terminal.buffer.active;
  const copyEntry = (label, text) => [label, async () => { await api.copy(text); terminalMessage(pane, `${label} 완료`); }, !text?.trim()];
  const runningAgent = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher;
  return [
    copyEntry('선택 영역 복사', pane.terminal.getSelection()),
    copyEntry('현재 화면 복사', readTerminalRows(buffer, buffer.viewportY, pane.terminal.rows)),
    copyEntry('마지막 명령의 출력 복사', pane.records.at(-1)?.output),
    ['전체 선택', () => { pane.terminal.selectAll(); pane.terminal.focus(); }],
    ['현재 터미널 출력 지우기', () => { pane.terminal.clearSelection(); pane.terminal.write('\x1b[2J\x1b[3J\x1b[H'); pane.terminal.focus(); }],
    ['최근 화면 미리보기', () => showRecentContext(pane)],
    ['명령 결과 보기', () => { selectTab(pane.tab, false); selectPane(pane); openReview('results'); }],
    pane.tab?.task || hermitAgents.isAgent(runningAgent) ? null : undefined,
    pane.tab?.task || hermitAgents.isAgent(runningAgent) ? ['다른 에이전트로 이어받기…', () => window.openHandoff?.(pane.tab?.task ?? pane, { pane })] : undefined,
    ...externalControlEntries(pane)
  ];
}

// 터미널별 외부 제어(Phase 4): 외부 제어를 켰을 때만 보인다. 허용 = 에이전트 터미널이어도 hermit send·close를 받음, 차단 = 늘 거절.
function externalControlEntries(pane) {
  const control = window.hermitStatusControl;
  if (!control?.get()) return [];
  const rule = control.paneRule(pane.id);
  const set = (value, message) => [(value === rule ? '✓ ' : '') + message, () => control.setPaneRule(pane.id, value)?.then(() => terminalMessage(pane, '외부 제어: ' + message), report)];
  return [null, set(null, '외부 제어 기본 설정 따르기'), set('allow', '이 터미널 외부 제어 허용'), set('deny', '이 터미널 외부 제어 차단')];
}

function showTerminalCopyMenu(pane, trigger) {
  const entries = terminalMenuEntries(pane);
  if (!pane.tab.workArea) entries.push(null, ['스크래치 셸 모두 닫기', () => closeWorkAreaItems(dockTabs())]);
  const rect = trigger.getBoundingClientRect();
  showContextMenu(entries, rect.right - 240, rect.bottom + 3, '터미널 메뉴');
}

const notesKey = 'workbench-markdown-notes-v1';
const notesFolderKey = 'workbench.notes-folder';
const notesRecentKey = 'workbench.notes-recent-v1';
const floatingNotesRectKey = 'hermit-floating-notes-rect-v1';
const notes = loadToolSettings(notesKey);
const noteTabs = new Map();
let cachedNotesFolder = localStorage.getItem(notesFolderKey) || '';

api.notesFolderGet?.().then(info => {
  if (info?.folder) {
    cachedNotesFolder = info.folder;
    localStorage.setItem(notesFolderKey, info.folder);
  }
}).catch(() => {});

function loadRecentExternalNotes() {
  try {
    const raw = JSON.parse(localStorage.getItem(notesRecentKey) ?? '[]');
    return Array.isArray(raw) ? raw.filter(item => item && typeof item.file === 'string').slice(0, 15) : [];
  } catch { return []; }
}

function rememberExternalNote(file, name) {
  if (!file) return;
  if (cachedNotesFolder && file.toLowerCase().startsWith(cachedNotesFolder.toLowerCase())) return;
  const list = loadRecentExternalNotes().filter(item => item.file.toLowerCase() !== file.toLowerCase());
  list.unshift({ file, name: name || file.split(/[\\/]/).at(-1).replace(/\.md$/i, ''), at: Date.now() });
  localStorage.setItem(notesRecentKey, JSON.stringify(list.slice(0, 15)));
}

async function applyNotesFolder(folder) {
  if (!folder) return null;
  const res = await api.notesFolderSet(folder);
  if (!res?.folder) return null;
  cachedNotesFolder = res.folder;
  localStorage.setItem(notesFolderKey, res.folder);
  // 기존 localStorage 초안과 pending 노트를 모두 선택한 노트 폴더로 옮긴다.
  const legacyList = Object.values(notes);
  for (const item of legacyList) if (item.file) rememberExternalNote(item.file, item.name);
  const migrated = await api.noteMigrateDrafts({ folder: res.folder, drafts: legacyList }).catch(() => ({ moved: 0 }));
  for (const key of Object.keys(notes)) delete notes[key];
  localStorage.removeItem(notesKey);
  if (migrated.moved > 0) toast(`기존 노트 ${migrated.moved}개를 노트 폴더로 옮겼습니다.`, { kind: 'info', timeout: 4000 });
  document.dispatchEvent(new CustomEvent('hermit-notes-folder-change', { detail: res.folder }));
  return res.folder;
}

async function chooseNotesFolder() {
  const picked = await api.notesFolderPick();
  if (!picked?.folder) return null;
  return applyNotesFolder(picked.folder);
}

window.hermitNotes = {
  getFolder: () => cachedNotesFolder,
  setFolder: applyNotesFolder,
  chooseFolder: chooseNotesFolder,
  listNotes: () => api.noteList()
};

const scratchDraftsKey = 'hermit-scratch-drafts-v1';
function readScratchDrafts() {
  try {
    const raw = JSON.parse(localStorage.getItem(scratchDraftsKey) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}
function saveScratchDraft(tab) {
  if (!tab?.id) return;
  try {
    const map = readScratchDrafts();
    if (!tab.dirty || tab.discarded || !tab.text) delete map[tab.id];
    else map[tab.id] = { id: tab.id, name: tab.name, text: tab.text.slice(0, 65536), file: tab.file || null, view: tab.view || 'rich', updatedAt: Date.now() };
    localStorage.setItem(scratchDraftsKey, JSON.stringify(map));
  } catch {}
}
function clearScratchDraft(id) {
  if (!id) return;
  try {
    const map = readScratchDrafts();
    if (id in map) { delete map[id]; localStorage.setItem(scratchDraftsKey, JSON.stringify(map)); }
  } catch {}
}

function rememberNote(note) {
  // 레거시 호환: 파일로 저장되기 전에는 메모리에만 유지하고, 키 입력마다 전체 JSON.stringify 하지 않는다.
  if (note.file) rememberExternalNote(note.file, note.name);
}

// 노트를 닫기 전에 마지막 내용을 저장한다. 저장에 실패하거나 파일 충돌이 있으면 닫지 않는다(작업 탭·플로팅 공통).
// reveal(): 닫지 않을 때 그 노트를 다시 보여 줄 방법.
async function saveNoteBeforeClose(tab, reveal) {
  if (!tab.file && !cachedNotesFolder && tab.dirty && tab.text.trim()) {
    reveal();
    const choice = await window.confirmAction({title:'임시 메모를 저장할까요?',target:tab.name,
      result:'폴더를 선택하면 파일로 저장합니다. 취소하면 편집을 계속합니다.',confirmLabel:'폴더 선택',secondaryLabel:'버리기'});
    if (choice === 'secondary') { tab.discarded = true; return true; }
    if (choice !== true || !await chooseNotesFolder()) return false;
  }
  let saved;
  try { saved = await tab.flushSave?.(); }
  catch { saved = {ok:false}; }
  if (tab.dirty && saved?.ok !== false && (tab.file || tab.text.trim())) {
    reveal();
    toast('저장 중 내용이 변경되어 메모를 열어 두었습니다.',{kind:'warn'});
    return false;
  }
  if (saved && saved.ok === false) {
    reveal();
    toast(saved.conflict ? '노트 파일 충돌이 있어 닫지 않았습니다.' : '노트 저장에 실패해 닫지 않았습니다.', { kind: 'warn' });
    return false;
  }
  return true;
}

async function closeDocumentTab(tab) {
  if (tab.beforeClose && !await tab.beforeClose()) return false;
  if (tab.icon === 'note') {
    const closable = await saveNoteBeforeClose(tab, () => {
      if (tab.workArea && panelTree.contains(tab.workArea.panel)) activateWorkAreaTab(tab);
    });
    if (!closable) return false;
    noteTabs.delete(tab.id);
  }
  if (tab.onClose) {
    const onClose = tab.onClose;
    tab.onClose = null;
    onClose();
    if (!tab.workArea) return true;
  }
  const area = tab.workArea;
  const wasCurrent = area.current === tab;
  removeWorkAreaTab(tab);
  if (wasCurrent && area.current && panelTree.contains(area.panel)) activateWorkAreaTab(area.current);
  return true;
}

// The rich editor (TipTap, vendor/rich-editor.js) is ~440KB, so it loads the first time a note opens.
let richEditorLoad;
function loadRichEditor() {
  richEditorLoad ??= new Promise((resolve, reject) => {
    if (window.RichMarkdownEditor) { resolve(window.RichMarkdownEditor); return; }
    const script = document.createElement('script');
    script.src = 'vendor/rich-editor.js';
    script.onload = () => resolve(window.RichMarkdownEditor);
    script.onerror = () => { richEditorLoad = null; reject(new Error('Markdown 편집기를 불러오지 못했습니다.')); };
    document.head.append(script);
  });
  return richEditorLoad;
}

// 도구 막대(한 줄): 블록 드롭다운 | B I S <> | 목록 3종 | 인용·코드블록·구분선·링크 | 실행 취소·다시 실행
const noteToolbar = [
  ['bold', '굵게 (Ctrl+B)', 'B'], ['bulletList', '글머리 목록', 'icon:list-bullet'], ['code', '인라인 코드', 'icon:code'], ['link', '링크', 'icon:link'], null,
  ['italic', '기울임 (Ctrl+I)', 'I'], ['strike', '취소선', 'S'], ['orderedList', '번호 목록', 'icon:list-ordered'], ['taskList', '할 일 목록', 'icon:list-checks'], null,
  ['blockquote', '인용', 'icon:quote'], ['codeBlock', '코드 블록', 'icon:square-code'], ['rule', '구분선', 'icon:minus'], null,
  ['undo', '실행 취소 (Ctrl+Z)', 'icon:undo-2'], ['redo', '다시 실행 (Ctrl+Y)', 'icon:redo-2']
];

function buildNoteTab(note) {
  const host = toolElement('section', '', 'work-document note-workspace');
  const toolbar = toolElement('div', '', 'note-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', '노트 도구');
  const richTools = toolElement('div', '', 'note-rich-tools');

  // 블록 수준 드롭다운(본문 · 제목 1 · 제목 2 · 제목 3)
  const blockSelect = toolElement('select', '', 'note-block-select');
  blockSelect.setAttribute('aria-label', '제목 수준');
  for (const [val, label] of [['paragraph', '본문'], ['h1', '제목 1'], ['h2', '제목 2'], ['h3', '제목 3']]) {
    blockSelect.append(new Option(label, val));
  }
  richTools.append(blockSelect);

  const fields = toolElement('div', '', 'note-fields');
  const rich = toolElement('div', '', 'note-rich');
  const editor = toolElement('textarea', '', 'note-source');
  editor.setAttribute('aria-label', 'Markdown 원본');
  editor.placeholder = 'Markdown으로 메모를 작성하세요…';
  editor.spellcheck = false;
  editor.value = note.text ?? '';
  editor.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.shiftKey) return;
    const edit = window.hermitTextUtils.continueList(editor.value, editor.selectionStart, editor.selectionEnd);
    if (!edit) return;
    event.preventDefault();
    editor.setRangeText(edit.text, edit.start, edit.end, 'end');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
  fields.append(rich, editor);

  // 상태 줄(왼쪽: 경로·저장 상태 또는 폴더 선택 안내 / 충돌 배너, 오른쪽: 글자 수)
  const statusBar = toolElement('footer', '', 'note-statusbar');
  const feedback = toolElement('span', '', 'note-status-text');
  feedback.setAttribute('role', 'status');
  const chars = toolElement('span', '', 'note-status-chars');
  statusBar.append(feedback, chars);

  const collapse = button('도구 접기',()=>{
    const compact = host.classList.toggle('note-compact');
    delete host.dataset.autoCompact;
    collapse.textContent = compact ? '도구 펼치기' : '도구 접기';
    localStorage.setItem('hermit-note-compact',String(compact));
  });
  const compactPreference = localStorage.getItem('hermit-note-compact');
  if (compactPreference === 'true') {
    host.classList.add('note-compact');collapse.textContent = '도구 펼치기';
  }
  statusBar.append(collapse);
  host.append(statusBar,toolbar, fields);
  const syncAutoCompact = () => {
    if (!host.isConnected) return;
    const pref = localStorage.getItem('hermit-note-compact');
    if (pref !== null) return;
    if (toolbar.contains(document.activeElement)) return;
    const h = host.clientHeight;
    if (h <= 0) return;
    const compute = window.hermitTextUtils?.computeNoteCompactState;
    const next = compute
      ? compute({ height: h, currentCompact: host.classList.contains('note-compact'), userPref: null })
      : { compact: h <= 260, auto: h <= 260 };
    host.classList.toggle('note-compact', next.compact);
    if (next.compact && next.auto) host.dataset.autoCompact = 'true';
    else delete host.dataset.autoCompact;
    collapse.textContent = next.compact ? '도구 펼치기' : '도구 접기';
  };
  if (compactPreference === null) requestAnimationFrame(syncAutoCompact);
  const noteResizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { syncAutoCompact(); fitTools(); }) : null;
  noteResizeObserver?.observe(host);
  noteResizeObserver?.observe(richTools);
  const tab = { ...note, text: note.text ?? '', dirty: false, mtimeMs: note.mtimeMs ?? null, savedAt: null, host, icon: 'note' };
  let richEditor = null;
  let saveTimer = 0;

  const renamed = () => {
    if (tab.workArea) renderWorkArea(tab.workArea);
    tab.onRename?.();
  };

  function updateStatusBar() {
    chars.textContent = tab.text.length.toLocaleString('ko-KR') + '자';
    feedback.title = tab.file || '';
    const fileName = tab.file?.split(/[\\/]/).at(-1);
    if (tab.conflict) {
      feedback.replaceChildren(document.createTextNode('파일이 바깥에서 바뀌었습니다 · '));
      const reload = button('다시 불러오기', async () => {
        const fresh = await api.noteRead(tab.file);
        tab.text = fresh.text;
        tab.mtimeMs = fresh.mtimeMs;
        tab.dirty = false;
        tab.conflict = null;
        tab.saveError = null;
        editor.value = tab.text;
        richEditor?.setMarkdown(tab.text);
        renamed();
        updateStatusBar();
      });
      reload.className = 'ghost';
      const overwrite = button('내 내용으로 덮어쓰기', () => flushSave(true));
      overwrite.className = 'ghost';
      const saveCopy = button('다른 이름으로 저장', saveAsCopy);
      saveCopy.className = 'ghost';
      feedback.append(reload, overwrite, saveCopy);
      return;
    }
    if (tab.saveError) {
      // 저장에 실패해도 편집 내용은 그대로다. 다시 시도하거나 노트 폴더에 사본으로 저장한다.
      feedback.replaceChildren(document.createTextNode('저장 실패: ' + tab.saveError + ' · '));
      const retry = button('다시 시도', () => flushSave(false));
      retry.className = 'ghost';
      const saveCopy = button('다른 이름으로 저장', saveAsCopy);
      saveCopy.className = 'ghost';
      feedback.append(retry, saveCopy);
      return;
    }
    if (!cachedNotesFolder && !tab.file) {
      feedback.replaceChildren(document.createTextNode('임시 메모 · 파일로 저장되지 않음 · '));
      const pick = button('폴더 선택', async () => {
        if (await chooseNotesFolder()) { if (tab.dirty) await flushSave(); updateStatusBar(); }
      });
      pick.className = 'ghost';
      feedback.append(pick);
      return;
    }
    if (tab.dirty) {
      feedback.textContent = (saving ? '저장 중… · ' : '변경됨 · ') + (fileName || '새 노트');
      return;
    }
    if (tab.file) {
      feedback.textContent = (tab.savedAt ? '저장됨 · ' : '') + fileName;
    } else {
      feedback.textContent = cachedNotesFolder ? '노트 폴더에 자동 저장됩니다' : '';
    }
  }

  async function saveAsCopy() {
    const text = tab.text;
    try {
      const res = await api.noteWrite({
        suggestedTitle: (tab.name || '노트') + ' (복사본)',
        text,
        force: true
      });
      tab.conflict = null;
      tab.saveError = null;
      tab.file = res.file;
      if (res.name) tab.name = res.name;
      tab.mtimeMs = res.mtimeMs;
      tab.dirty = tab.text !== text;
      tab.savedAt = Date.now();
      if (!tab.dirty) clearScratchDraft(tab.id);
      rememberExternalNote(tab.file, tab.name);
      renamed();
      updateStatusBar();
      toast('새 파일로 저장했습니다: ' + tab.name, { kind: 'info' });
    } catch (error) {
      tab.saveError = error.message;
      updateStatusBar();
    }
  }

  // 저장은 한 번에 하나씩 한다. 자동 저장 중에 닫기·이동이 저장을 부르면 앞 저장이 끝난 뒤(새 수정 시각으로) 이어서 쓴다.
  // 동시에 쓰면 뒤 저장이 앞 저장의 수정 시각을 몰라 자기 자신과 충돌했다.
  let saving = null;
  async function flushSave(force = false) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    while (saving) await saving.catch(() => {});
    saving = writeNote(force);
    updateStatusBar();
    try { return await saving; } finally { saving = null; updateStatusBar(); }
  }
  async function writeNote(force) {
    // 휴지통으로 보낸 노트는 다시 쓰지 않는다(닫을 때 저장이 새 파일로 되살리지 않게).
    if (tab.discarded) return { ok: true };
    if (!tab.file && !tab.text.trim()) return { ok: true };
    if (!tab.file && !cachedNotesFolder) return {ok:false,temporary:true};
    const text = tab.text;
    try {
      const res = await api.noteWrite({
        file: tab.file || undefined,
        suggestedTitle: tab.name,
        text,
        expectedMtimeMs: tab.mtimeMs ?? undefined,
        force
      });
      if (res.conflict) {
        tab.conflict = res;
        tab.saveError = null;
        updateStatusBar();
        return { ok: false, conflict: true };
      }
      tab.conflict = null;
      tab.saveError = null;
      tab.file = res.file;
      if (res.created && res.name) tab.name = res.name;
      // 작업 머리줄의 '새 노트'로 만든 노트는 처음 저장할 때 그 작업에 연결한다.
      if (tab.taskId) { window.hermitReviewHeader?.linkNote(tab.taskId, tab.file, tab.name); tab.taskId = null; }
      tab.mtimeMs = res.mtimeMs;
      // 저장하는 동안 더 고쳤으면 아직 저장할 것이 남았다(자동 저장 타이머가 이어서 쓴다).
      tab.dirty = tab.text !== text;
      tab.savedAt = Date.now();
      if (!tab.dirty) clearScratchDraft(tab.id);
      rememberExternalNote(tab.file, tab.name);
      renamed();
      updateStatusBar();
      return { ok: true };
    } catch (error) {
      tab.saveError = error.message || '저장에 실패했습니다.';
      updateStatusBar();
      return { ok: false, error };
    }
  }
  tab.flushSave = flushSave;

  const changed = text => {
    tab.text = text;
    if (!tab.file) {
      const name = text.trim() ? window.hermitTextUtils.extractNoteTitle(text).slice(0,32) : tab.emptyTitle || '제목 없는 노트';
      if (name !== tab.name) { tab.name = name; }
    }
    tab.dirty = true;
    renamed();
    updateStatusBar();
    saveScratchDraft(tab);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flushSave(false), 1000);
  };
  let imeComposing = false;
  editor.addEventListener('compositionstart', () => { imeComposing = true; });
  editor.addEventListener('compositionend', () => {
    imeComposing = false;
    changed(editor.value);
  });
  editor.oninput = () => {
    if (imeComposing) {
      tab.text = editor.value;
      tab.dirty = true;
      return;
    }
    changed(editor.value);
  };

  host.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey && !event.shiftKey && !event.altKey && (event.key === 's' || event.key === 'S')) {
      event.preventDefault();
      flushSave(false);
    }
  });

  blockSelect.onchange = () => { richEditor?.run(blockSelect.value); };

  const toolButtons = [];
  for (const entry of noteToolbar) {
    if (!entry) { richTools.append(toolElement('span', '', 'note-toolbar-sep')); continue; }
    const [name, label, glyph] = entry;
    const item = button('', () => {
      if (!richEditor) return;
      if (name === 'link') {
        linkRow.hidden = false;
        linkInput.value = richEditor.linkHref();
        linkInput.focus();
        linkInput.select();
      } else richEditor.run(name);
    });
    item.className = 'note-tool';
    item.title = item.ariaLabel = label;
    item.dataset.tool = name;
    if (glyph.startsWith('icon:')) setPanelIcon(item, glyph.slice(5));
    else item.textContent = glyph;
    toolButtons.push(item);
    richTools.append(item);
  }
  // 좁으면 넘친 도구를 '더 보기' 메뉴로 옮긴다(S4). 모두 보인 상태에서 한 번만 재고, 들어가지 않는 것만 숨긴다.
  const overflow = button('', () => {
    const rect = overflow.getBoundingClientRect();
    showContextMenu(toolButtons.filter(item => item.hidden).map(item => [(item.ariaPressed === 'true' ? '✓ ' : '') + item.title, () => item.click(), item.disabled]), rect.left, rect.bottom + 4, '서식 도구 더 보기');
  });
  overflow.className = 'note-tool note-tool-more';
  overflow.title = overflow.ariaLabel = '서식 도구 더 보기';
  overflow.setAttribute('aria-haspopup', 'menu');
  overflow.hidden = true;
  setPanelIcon(overflow, 'chevron-down');
  richTools.append(overflow);
  function fitTools() {
    const parts = [...richTools.children].filter(node => node !== overflow);
    for (const node of [...parts, overflow]) node.hidden = false;
    const room = richTools.clientWidth, left = richTools.getBoundingClientRect().left;
    if (!room) { overflow.hidden = true; return; }
    const ends = parts.map(node => node.getBoundingClientRect().right - left);
    const fits = ends.at(-1) <= room;
    overflow.hidden = fits;
    if (fits) return;
    const limit = room - 28;
    let last = -1;
    for (const [index, node] of parts.entries()) { node.hidden = index > 0 && ends[index] > limit; if (!node.hidden) last = index; }
    if (parts[last]?.classList.contains('note-toolbar-sep')) parts[last].hidden = true; // 줄 끝에 구분선만 남기지 않는다
  }

  // 서식 | 원본 + ⋯ 메뉴를 같은 도구 줄 오른쪽에 배치
  const toolbarRight = toolElement('div', '', 'note-toolbar-right');
  const views = toolElement('div', '', 'segmented note-views');
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', '노트 보기');

  const moreBtn = button('', () => {
    const rect = moreBtn.getBoundingClientRect();
    showContextMenu([
      ['이름 바꾸기…', async () => {
        if (!tab.file) { await flushSave(false); if (!tab.file) return; }
        const labelEl = document.querySelector('.floating-notes .work-tab[data-active=true] .work-tab-label')
          ?? tab.workArea?.strip.querySelector('.work-tab[data-active=true] .work-tab-label');
        if (labelEl) {
          editInline(labelEl, async next => {
            const res = await api.noteRename({ file: tab.file, newTitle: next });
            tab.file = res.file; tab.name = res.name; tab.mtimeMs = res.mtimeMs;
            renamed(); updateStatusBar();
          });
        }
      }],
      ['다른 이름으로 저장…', async () => {
        const result = await api.saveMarkdownNote(tab.text, tab.file, tab.cwd);
        if (!result) return;
        await api.noteAllowExternal(result.file);
        Object.assign(tab, result, { dirty: false, savedAt: Date.now() });
        rememberExternalNote(tab.file, tab.name);
        renamed(); updateStatusBar();
      }],
      null,
      tab.file ? ['폴더에서 보기', () => api.openInExplorer(tab.file.replace(/[\\/][^\\/]+$/, ''))] : null,
      tab.file ? ['경로 복사', async () => { await api.copy(tab.file); toast('노트 경로를 복사했습니다.', { timeout: 2000 }); }] : null,
      ['내용 복사', async () => { await api.copy(tab.text); toast('노트 내용을 복사했습니다.', { timeout: 2000 }); }],
      ['작업 터미널에 붙여넣기', () => window.ptyBridge.pasteToActiveTerminal(tab.text, { label: tab.name })],
      ['채팅으로 보내기', () => window.hermitChat?.sendNote(tab)],
      ['채팅 답을 여기에 붙이기', () => { if (tab.workArea) activateWorkAreaTab(tab); return window.hermitChat?.importToNote(tab); }],
      null,
      tab.file ? ['노트 삭제 (휴지통)', async () => {
        const ok = await confirmAction({
          title: '노트를 휴지통으로 보낼까요?',
          target: tab.name + '\n' + tab.file,
          result: '파일을 Windows 휴지통으로 이동합니다.',
          confirmLabel: '휴지통으로',
          danger: true
        });
        if (!ok) return;
        await api.noteTrash(tab.file);
        tab.discarded = true;
        tab.dirty = false;
        tab.file = null;
        if (tab.workArea) closeDocumentTab(tab);
        else if (window.scratchNotes.has(tab)) window.scratchNotes.close(tab);
        else floatingNotes.close(tab);
      }] : null
    ], rect.right - 200, rect.bottom + 4, '노트 동작');
  });
  moreBtn.className = 'icon-button';
  moreBtn.title = moreBtn.ariaLabel = '노트 메뉴';
  setPanelIcon(moreBtn, 'more');

  toolbarRight.append(views, moreBtn);
  toolbar.append(richTools, toolbarRight);

  // Inline link editor (Electron has no prompt()): Enter applies, Esc cancels, empty removes the link.
  const linkRow = toolElement('form', '', 'note-link-row');
  linkRow.hidden = true;
  const linkInput = toolElement('input');
  linkInput.type = 'url';
  linkInput.placeholder = 'https://… (비우면 링크 해제)';
  linkInput.setAttribute('aria-label', '링크 주소');
  const linkCancel = button('취소', () => { linkRow.hidden = true; richEditor?.focus(); });
  linkCancel.className = 'ghost';
  const linkApply = button('적용', () => {});
  linkApply.type = 'submit';
  linkApply.className = 'primary';
  linkRow.append(linkInput, linkCancel, linkApply);
  linkRow.onsubmit = event => {
    event.preventDefault();
    richEditor?.setLink(linkInput.value.trim());
    linkRow.hidden = true;
  };
  linkInput.onkeydown = event => { if (event.key === 'Escape') { event.stopPropagation(); linkCancel.click(); } };
  toolbar.after(linkRow);

  const syncToolbar = () => {
    for (const item of toolButtons) item.setAttribute('aria-pressed', String(!!richEditor?.isActive(item.dataset.tool)));
    if (richEditor) {
      blockSelect.value = richEditor.isActive('h1') ? 'h1' : richEditor.isActive('h2') ? 'h2' : richEditor.isActive('h3') ? 'h3' : 'paragraph';
    }
  };

  let sourceSelection = null, viewGeneration = 0;
  const setView = async (view, focus = true) => {
    const generation = ++viewGeneration;
    if (host.dataset.view === 'source') sourceSelection = {
      start: editor.selectionStart, end: editor.selectionEnd, direction: editor.selectionDirection, top: editor.scrollTop
    };
    host.dataset.view = view;
    saveWorkbenchLayout();
    for (const choice of views.children) choice.setAttribute('aria-pressed', String(choice.dataset.view === view));
    if (view === 'source') {
      editor.value = tab.text;
      if (sourceSelection) {
        editor.setSelectionRange(sourceSelection.start, sourceSelection.end, sourceSelection.direction);
        editor.scrollTop = sourceSelection.top;
      }
      if (focus) editor.focus({ preventScroll: true });
      return;
    }
    try {
      const apiEditor = await loadRichEditor();
      if (generation !== viewGeneration) return;
      if (!richEditor) {
        richEditor = apiEditor.create({ element: rich, markdown: tab.text, placeholder: '메모를 작성하세요. # 제목, - 목록, **굵게**를 쓰면 바로 서식이 적용됩니다.',
          onChange: changed, onSelection: syncToolbar });
      } else richEditor.setMarkdown(tab.text);
      // 서식 편집기가 못 담는 구문(표 등)이 있으면 고치는 순간 그 내용이 파일에서 사라진다. 원본으로 연다.
      if (!window.hermitTextUtils.markdownKeepsText(tab.text, richEditor.getMarkdown())) {
        toast('서식 보기에서 지원하지 않는 내용(표 등)이 있어 원본으로 엽니다.', { kind: 'info' });
        host.dataset.richBlocked = 'true';
        return setView('source', focus);
      }
      delete host.dataset.richBlocked;
      syncToolbar();
      if (focus) richEditor.focus();
    } catch (error) {
      if (generation !== viewGeneration) return;
      feedback.textContent = error.message + ' 원본으로 편집합니다.';
      setView('source', focus);
    }
  };
  for (const [view, label] of [['rich', '서식'], ['source', '원본']]) {
    const choice = button(label, () => setView(view));
    choice.dataset.view = view;
    views.append(choice);
  }
  tab.setView = setView;
  tab.actions = [];
  const ready = setView(note.view ?? 'rich', false);
  tab.focusEditor = () => {
    if (host.dataset.view === 'source') return editor.focus();
    if (richEditor) return richEditor.focus();
    // Keep input away from the terminal while the editor module loads.
    host.tabIndex = -1;
    host.focus({preventScroll:true});
    ready.then(() => {
      // 서랍·작업 영역 어디에 있든, 모듈을 불러오는 동안 포커스가 그대로 메모에 있었을 때만 편집기로 옮긴다.
      if (!host.offsetHeight || document.activeElement !== host) return;
      if (host.dataset.view === 'source') editor.focus();
      else richEditor?.focus();
    });
  };
  updateStatusBar();
  document.addEventListener('hermit-notes-folder-change', updateStatusBar);
  noteTabs.set(tab.id, tab);
  return tab;
}
// 스크래치 노트는 셸과 탭 줄만 공유한다. PTY 목록에는 등록하지 않는다.
window.scratchNotes = (() => {
  const notes = new Set();
  let current = null;
  const entries = new Map();
  function model() {
    const live = new Set([...dockTabs(), ...notes]);
    for (const tab of entries.keys()) if (!live.has(tab)) entries.delete(tab);
    for (const tab of live) {
      const kind = notes.has(tab) ? 'note' : 'terminal';
      if (!entries.has(tab)) entries.set(tab, {kind, id:kind+':'+tab.id, location:'scratch', tab});
    }
    return {items:[...entries.values()], selectedId:scratchChoosing ? null : entries.get(current ?? scratchCurrent)?.id ?? null};
  }
  function neighbor(tab) {
    const all = model().items.map(item=>item.tab);
    const i = all.indexOf(tab);
    return all[i+1] ?? all[i-1];
  }
  function recent() {
    const rows = loadRecentExternalNotes().slice(0,5).map(({name,file})=>['최근 · '+name,async()=>{
      try {await api.noteAllowExternal(file); showNote({id:crypto.randomUUID(),...await api.noteRead(file)},'scratch');}
      catch {toast('파일을 다시 선택하세요.',{kind:'warn',action:{label:'열기',run:()=>openMarkdownFile('scratch')}});}
    }]);
    return rows.length ? [null,...rows] : [];
  }
  function hide() {
    if (current) current.host.hidden = true;
    current = null;
    byId('dock-pane-actions').hidden = false;
  }
  function show(tab) {
    hide();
    setDrawer(true);
    scratchChoosing = false;
    if (scratchCurrent) scratchCurrent.host.hidden = true;
    byId('empty-terminal').hidden = true;
    byId('dock-pane-actions').hidden = true;
    active = null;
    syncSelectedTerminal();
    notes.add(tab);
    current = tab;
    tab.onRename = renderSidebar;
    if (tab.host.parentNode !== byId('terminals')) byId('terminals').append(tab.host);
    tab.host.hidden = false;
    renderSidebar();
    tab.focusEditor?.();
  }
  function remove(tab) {
    const next = neighbor(tab);
    notes.delete(tab);
    tab.host.remove();
    tab.onRename = null;
    if (current === tab) {
      hide();
      if (notes.has(next)) show(next);
      else if (next) selectTab(next);
      else openScratchChooser();
    }
    renderSidebar();
  }
  function close(tab) {
    if (tab.closing) return tab.closing;
    tab.closing = saveNoteBeforeClose(tab, () => show(tab)).then(ok => {
      if (ok) { remove(tab); noteTabs.delete(tab.id); }
      return ok;
    }).finally(() => { tab.closing = null; });
    return tab.closing;
  }
  function render(nodes) {
    if (current) {
      for (const chip of nodes) {
        chip.dataset.active = 'false';
        chip.querySelector('[role=tab]')?.setAttribute('aria-selected','false');
      }
      byId('empty-terminal').hidden = true;
      if (scratchCurrent) scratchCurrent.host.hidden = true;
    }
    for (const tab of notes) {
      const chip = toolElement('div','','scratch-tab');
      chip.dataset.active = String(current === tab);
      chip.dataset.noteId = tab.id;
      const pick = button('', () => show(tab));
      const mark = toolElement('span','','work-tab-icon');
      setPanelIcon(mark,'note');
      const suffix = tab.conflict ? ' ⚠ 충돌' : tab.dirty ? ' •' : '';
      pick.append(mark,toolElement('span',tab.name+suffix,'scratch-tab-label'));
      pick.ariaLabel = tab.name + (tab.conflict ? ' 충돌' : tab.dirty ? ' 저장 안 됨' : '');
      pick.setAttribute('role','tab');
      pick.setAttribute('aria-selected',chip.dataset.active);
      pick.title = tab.name;
      const x = button('×', () => close(tab));
      x.className = 'icon-button';
      x.ariaLabel = '노트 닫기';
      chip.append(pick,x);
      nodes.push(chip);
    }
    const {items, selectedId} = model();
    const order = new Map(items.map(({id},i)=>[id,i]));
    for (const node of nodes) {
      const {noteId, terminalTabId} = node.dataset;
      if (!noteId && !terminalTabId) continue;
      const id = noteId ? 'note:'+noteId : 'terminal:'+terminalTabId;
      node.dataset.scratchId = id;
      node.dataset.active = String(id === selectedId);
      node.querySelector('[role=tab]')?.setAttribute('aria-selected',node.dataset.active);
    }
    nodes.sort((a,b)=>(order.get(a.dataset.scratchId) ?? Infinity)-(order.get(b.dataset.scratchId) ?? Infinity));
  }
  return {model,show,hide,remove,close,render,neighbor,recent,has:tab=>notes.has(tab),get current(){return current;}};
})();

function showNote(note, area) {
  // 'scratch'는 옛 이름이다. 노트는 한 가지이고 지금 작업 영역의 탭으로 연다.
  if (area === 'scratch') area = workAreaFor();
  const existing = noteTabs.get(note.id) ?? [...noteTabs.values()].find(t => note.file && t.file && terminalFolderKey(t.file) === terminalFolderKey(note.file));
  if (existing) {
    revealNote(existing);
    return;
  }
  const tab = buildNoteTab(note);
  if (area?.panel && panelTree.contains(area.panel)) {
    attachWorkAreaTab(tab, area);
    activateWorkAreaTab(tab);
  } else {
    floatingNotes.show(tab);
  }
  return tab;
}

let noteExitPending = false;
window.addEventListener('beforeunload',event=>{
  const files = leaves().flatMap(leaf=>[...(leaf.workArea?.tabs ?? [])]).filter(t=>t.beforeClose && t.dirty);
  if (!files.length && ![...noteTabs.values()].some(t=>t.dirty && !t.discarded && (t.file || t.text.trim()))) return;
  event.preventDefault();
  event.returnValue = false;
  if (noteExitPending) return;
  noteExitPending = true;
  setTimeout(async()=>{
    try {
      for (const t of noteTabs.values()) {
        if (!t.dirty || t.discarded) continue;
        if (!await saveNoteBeforeClose(t,()=>revealNote(t))) return;
      }
      for (const t of files) if (!await t.beforeClose()) return;
      window.close();
    } finally {noteExitPending=false;}
  },0);
});

function revealNote(tab) {
  if (window.scratchNotes.has(tab)) return window.scratchNotes.show(tab);
  if (tab.workArea) activateWorkAreaTab(tab);
  else floatingNotes.show(tab);
}

// Orca opens a new note in a small floating window over the app; "최대화" moves it into a main tab.
const floatingNotes = (() => {
  const panel = toolElement('section', '', 'floating-notes');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Markdown 노트 창');
  try {
    const rect = JSON.parse(localStorage.getItem(floatingNotesRectKey) ?? 'null');
    if (rect && rect.width >= 320 && rect.height >= 220) {
      panel.style.width = rect.width + 'px';
      panel.style.height = rect.height + 'px';
      if (Number.isFinite(rect.left) && Number.isFinite(rect.top)) {
        panel.style.left = Math.min(Math.max(0, rect.left), innerWidth - 120) + 'px';
        panel.style.setProperty('--note-top', Math.min(Math.max(0, rect.top), innerHeight - 60) + 'px');
        panel.style.right = panel.style.bottom = 'auto';
      }
    }
  } catch {}
  const saveRect = () => {
    if (panel.hidden) return;
    const r = panel.getBoundingClientRect();
    if (r.width >= 320 && r.height >= 220) {
      localStorage.setItem(floatingNotesRectKey, JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }));
    }
  };
  function fitNoteWindow() {
    if (panel.hidden) return;
    const rect = panel.getBoundingClientRect();
    if (rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight) {
      panel.style.left = Math.max(0, Math.min(rect.left, innerWidth - rect.width - 8)) + 'px';
      panel.style.setProperty('--note-top', Math.max(0, Math.min(rect.top, innerHeight - rect.height - 8)) + 'px');
      panel.style.right = panel.style.bottom = 'auto';
    }
  }
  window.addEventListener('resize', fitNoteWindow);
  new ResizeObserver(() => {
    fitNoteWindow();
    // 창에 맞춰 임시로 줄인 크기는 직접 정한 배치에 덮어쓰지 않는다.
    const limits = getComputedStyle(panel);
    if (panel.offsetWidth < parseFloat(limits.maxWidth) && panel.offsetHeight < parseFloat(limits.maxHeight)) saveRect();
  }).observe(panel);

  const header = toolElement('header', '', 'floating-notes-bar');
  const strip = toolElement('nav', '', 'floating-notes-tabs');
  strip.setAttribute('aria-label', '떠 있는 노트');
  const add = button('', () => newNote());
  add.className = 'icon-button';
  add.title = add.ariaLabel = '새 노트';
  setPanelIcon(add, 'plus');
  const tools = toolElement('div', '', 'floating-notes-tools');
  const maximize = button('', () => dock());
  maximize.className = 'icon-button';
  maximize.title = maximize.ariaLabel = '작업 탭으로 옮기기';
  setPanelIcon(maximize, 'expand');
  const minimize = button('', () => { panel.hidden = true; });
  minimize.className = 'icon-button';
  minimize.title = minimize.ariaLabel = '노트 창 숨기기 (노트는 닫히지 않습니다)';
  setPanelIcon(minimize, 'minus');
  tools.append(maximize, minimize);
  header.append(strip, add, tools);
  const body = toolElement('div', '', 'floating-notes-body');
  panel.append(header, body);
  document.body.append(panel);
  const open = [];
  let current = null;

  function render() {
    strip.replaceChildren(...open.map(tab => {
      const item = toolElement('div', '', 'work-tab');
      item.dataset.active = String(tab === current);
      const select = button('', () => show(tab));
      const icon = toolElement('span', '', 'work-tab-icon');
      setPanelIcon(icon, 'note');
      const label = toolElement('span', tab.name, 'work-tab-label');
      select.append(icon, label);
      if (tab.dirty) {
        const dot = toolElement('span', '●', 'note-dirty-dot');
        dot.title = '저장되지 않은 변경';
        select.append(dot);
      }
      select.title = tab.file ?? tab.name;
      const close = button('', () => closeNote(tab));
      close.title = close.ariaLabel = tab.name + ' 닫기';
      setPanelIcon(close, 'close');
      item.append(select, close);
      return item;
    }));
    panel.hidden = !current;
  }
  function show(tab) {
    window.closePanelOverlay?.();
    if (!open.includes(tab)) {
      open.push(tab);
      tab.onRename = render;
      body.append(tab.host);
    }
    for (const entry of open) entry.host.hidden = entry !== tab;
    current = tab;
    render();
    fitNoteWindow();
    tab.focusEditor?.();
  }
  function remove(tab) {
    const index = open.indexOf(tab);
    if (index < 0) return;
    open.splice(index, 1);
    tab.onRename = null;
    tab.host.remove();
    if (current === tab) current = open[Math.min(index, open.length - 1)] ?? null;
    if (current) current.host.hidden = false;
    render();
  }
  // 저장을 마친 뒤에 화면에서 뺀다. 저장 중 닫기를 다시 눌러도 한 번만 처리한다.
  async function closeNote(tab) {
    if (!open.includes(tab)) return true;
    if (tab.closing) return tab.closing;
    tab.closing = saveNoteBeforeClose(tab, () => { if (open.includes(tab)) show(tab); }).then(closable => {
      if (closable) {
        remove(tab);
        noteTabs.delete(tab.id);
      }
      return closable;
    }).finally(() => { tab.closing = null; });
    return tab.closing;
  }
  function dock() {
    const tab = current;
    if (!tab) return;
    remove(tab);
    tab.host.hidden = false;
    attachWorkAreaTab(tab, workAreaFor());
    activateWorkAreaTab(tab);
  }
  header.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const rect = panel.getBoundingClientRect();
    const dx = event.clientX - rect.left;
    const dy = event.clientY - rect.top;
    trackPointer(event, next => {
      panel.style.left = Math.min(Math.max(0, next.clientX - dx), innerWidth - rect.width) + 'px';
      panel.style.setProperty('--note-top', Math.min(Math.max(0, next.clientY - dy), innerHeight - rect.height) + 'px');
      panel.style.right = panel.style.bottom = 'auto';
    }, saveRect);
  });
  return { show, close: closeNote, remove, panel };
})();

// 새 노트: 작업 영역을 주면 그 영역의 탭으로, 아니면 떠 있는 창으로 연다.
function newNote(area) {
  const titles = new Set([...noteTabs.values()].map(tab=>tab.name));
  let name = '제목 없는 노트';
  for (let n = 2; titles.has(name); n++) name = '제목 없는 노트 ' + n;
  return showNote({ id: crypto.randomUUID(), name, emptyTitle:name, text: '', cwd: reviewCwd() }, area);
}
async function openMarkdownFile(area) {
  const result = await api.openMarkdownNote(reviewCwd());
  if (!result) return;
  await api.noteAllowExternal(result.file);
  rememberExternalNote(result.file, result.name);
  showNote({ id: crypto.randomUUID(), ...result }, area === 'scratch' || panelTree.contains(area?.panel) ? area : workAreaFor());
}

// 노트 선택창을 다시 열면 같은 폴더에서만 이전 검색을 이어 간다.
let noteFilter = null;
async function showMarkdownNotes(area = workAreaFor()) {
  const content = toolDialog('Markdown 노트');
  const topBar = toolElement('div', '', 'tool-actions');
  const createBtn = button('새 노트', () => { toolsDialog.close(); newNote(area); });
  createBtn.className = 'primary';
  const openBtn = button('파일 열기…', async () => { toolsDialog.close(); await openMarkdownFile(area); });
  const folderBtn = button(cachedNotesFolder ? '노트 폴더 변경…' : '노트 폴더 선택…', async () => {
    if (await chooseNotesFolder()) showMarkdownNotes(area);
  });
  folderBtn.className = 'ghost';
  topBar.append(createBtn, openBtn, folderBtn);

  const search = toolElement('input', '', 'note-list-search');
  search.type = 'search';
  search.placeholder = '제목·첫 줄 또는 최근 파일 경로 검색';
  search.setAttribute('aria-label', '노트 검색');

  const folder = toolElement('div', '노트 폴더 확인 중…', 'note-list-folder');
  const listWrap = toolElement('div', '', 'note-list-wrap');
  content.append(topBar, folder, search, listWrap);
  search.disabled = true;
  let data;
  try { data = await api.noteList(); }
  catch (error) {
    if (!content.isConnected || !toolsDialog.open) return;
    folder.textContent = '노트 폴더를 읽지 못했습니다.';
    toolError(listWrap, error);
    return;
  }
  if (!content.isConnected || !toolsDialog.open) return;
  const path = data.isPending ? '' : data.folder;
  folder.textContent = path || '노트 폴더 미지정 · 폴더를 선택하면 자동 저장됩니다.';
  folder.title = folder.textContent;
  folderBtn.textContent = path ? '노트 폴더 변경…' : '노트 폴더 선택…';
  search.disabled = false;
  search.value = noteFilter?.folder === path ? noteFilter.query : '';
  const recentExt = loadRecentExternalNotes();

  const renderList = () => {
    const q = search.value.trim().toLowerCase();
    noteFilter = { folder: path, query: search.value };
    listWrap.replaceChildren();
    const filtered = (data.notes ?? []).filter(n => !q || n.name.toLowerCase().includes(q) || n.firstLine.toLowerCase().includes(q));
    const extFiltered = recentExt.filter(n => !q || (n.name ?? '').toLowerCase().includes(q) || n.file.toLowerCase().includes(q));
    if (!filtered.length && !extFiltered.length) {
      const empty = toolElement('p', q ? '검색 결과가 없습니다.' : path ? '저장된 노트가 없습니다. 새 노트로 시작하세요.' : '노트 폴더를 선택하거나 파일을 여세요.', 'tool-muted');
      empty.setAttribute('role', 'status');
      listWrap.append(empty);
      if (q) {
        const clear = button('검색 지우기', () => { search.value = ''; renderList(); search.focus(); });
        clear.className = 'ghost note-list-clear';
        listWrap.append(clear);
      }
      return;
    }
    for (const item of filtered) {
      const row = toolElement('div', '', 'tool-row note-list-row');
      const main = button('', async () => {
        toolsDialog.close();
        const loaded = await api.noteRead(item.file);
        showNote({ id: crypto.randomUUID(), ...loaded }, area);
      });
      main.className = 'note-list-main';
      main.title = item.file;
      const title = toolElement('strong', item.name);
      const preview = toolElement('span', item.firstLine || '(비어 있음)', 'note-list-preview');
      const time = toolElement('span', new Date(item.mtimeMs).toLocaleDateString('ko-KR'), 'note-list-time');
      main.append(title, preview, time);
      const more = button('', () => {
        const rect = more.getBoundingClientRect();
        showContextMenu([
          ['탐색기에서 보기', () => api.openInExplorer(item.file.replace(/[\\/][^\\/]+$/, ''))],
          ['휴지통으로 보내기', async () => {
            const ok = await confirmAction({ title: '노트를 휴지통으로 보낼까요?', target: item.name, confirmLabel: '휴지통으로', danger: true });
            if (!ok) return;
            await api.noteTrash(item.file);
            showMarkdownNotes(area);
          }]
        ], rect.right - 160, rect.bottom + 2, item.name);
      });
      more.className = 'icon-button';
      more.title = more.ariaLabel = '노트 동작';
      setPanelIcon(more, 'more');
      row.append(main, more);
      listWrap.append(row);
    }
    if (extFiltered.length) {
      listWrap.append(toolElement('div', '최근 연 파일', 'palette-group'));
      for (const ext of extFiltered) {
        const row = toolElement('div', '', 'tool-row note-list-row');
        const main = button('', async () => {
          toolsDialog.close();
          try {
            await api.noteAllowExternal(ext.file);
            const loaded = await api.noteRead(ext.file);
            showNote({ id: crypto.randomUUID(), ...loaded }, area);
          } catch (error) { report(error); }
        });
        main.className = 'note-list-main';
        main.append(toolElement('strong', ext.name), toolElement('span', ext.file, 'note-list-preview'));
        row.append(main);
        listWrap.append(row);
      }
    }
  };
  search.oninput = renderList;
  search.onkeydown = event => {
    if (event.key !== 'Escape' || !search.value || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    search.value = '';
    renderList();
  };
  renderList();
  search.focus();
  search.select();
}

// Ctrl+P: 활성 터미널(없으면 현재 작업)의 저장소에서 파일을 찾아 소스 탭으로 연다.
const fileLists = new Map();
function projectFiles(cwd) {
  const key = terminalFolderKey(cwd);
  const cached = fileLists.get(key);
  if (cached && Date.now() - cached.at < 60000) return cached.result;
  const result = api.gitListFiles(cwd).catch(() => ({ root: null, files: [] }));
  fileLists.set(key, { at: Date.now(), result });
  return result;
}

async function quickOpenFile() {
  const cwd = reviewCwd();
  if (!cwd) return status('파일을 찾을 터미널이나 작업 세션을 여세요.');
  const area = workAreaFor();
  const content = toolDialog('파일 빠른 열기');
  const input = toolElement('input');
  input.placeholder = '파일 이름 또는 상대 경로';
  input.setAttribute('aria-label', '파일 이름 또는 상대 경로');
  const list = toolElement('div');
  list.setAttribute('role', 'listbox');
  const where = toolElement('small', cwd);
  content.append(where, input, list);
  input.focus();
  const { root, files } = await projectFiles(cwd);
  if (!root) { list.textContent = 'Git 저장소가 아닌 폴더입니다. 파일 탐색(검토 패널)을 쓰세요.'; return; }
  where.textContent = root;
  const render = () => {
    const matches = window.hermitTextUtils.rankFiles(files, input.value, 30);
    list.replaceChildren(...matches.map(name => button(name, () => {
      toolsDialog.close();
      return openFileTab(root, name, { line: 1, area: panelTree.contains(area.panel) ? area : workAreaFor() });
    })));
    if (!matches.length) list.textContent = '일치하는 파일이 없습니다.';
  };
  input.oninput = render;
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') list.firstElementChild?.click();
    else if (event.key === 'ArrowDown') { event.preventDefault(); list.querySelector('button')?.focus(); }
  };
  // 결과 목록에서는 위아래 방향키로 옮겨 다니고, 맨 위에서 위로 가면 입력창으로 돌아간다.
  list.onkeydown = event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? document.activeElement.nextElementSibling : document.activeElement.previousElementSibling;
    (next ?? (event.key === 'ArrowUp' ? input : null))?.focus();
  };
  render();
}

async function showSource(cwd, name, line, task, fromRoot = false) {
  const file = await api.sourceFile(cwd, name, fromRoot);
  const content = toolDialog(file.name);
  const source = toolElement('textarea');
  source.readOnly = true;
  source.wrap = 'off';
  source.className = 'source-reader';
  source.setAttribute('aria-label', file.name);
  source.value = file.text;
  const lines = source.value.split('\n');
  const first = Math.max(1, Math.min(line, lines.length));
  const start = lines.slice(0, first - 1).reduce((sum, text) => sum + text.length + 1, 0);
  content.append(toolElement('small', cwd + ' · ' + first + '행'), source);
  content.append(button('선택한 줄을 터미널에 붙여넣기', () => {
    const low = source.value.slice(0, source.selectionStart).split('\n').length;
    const end = Math.max(source.selectionStart, source.selectionEnd - 1);
    const high = source.value.slice(0, end).split('\n').length;
    toolsDialog.close();
    const reference = file.name + ':L' + low + (high > low ? '-L' + high : '');
    return window.ptyBridge.pasteToActiveTerminal(reference + '\n```\n' + lines.slice(low - 1, high).join('\n') + '\n```', { label: reference });
  }));
  source.focus();
  source.setSelectionRange(start, start + lines[first - 1].length);
  source.scrollTop = Math.max(0, first - 3) * parseFloat(getComputedStyle(source).lineHeight);
}

// 입력을 기다리는 작업 → 확인 안 한 완료 작업 순서로 이동한다(Ctrl+Shift+Y, A2).
let lastWaitingTask;
function focusWaitingTask() {
  const open = tasks.filter(task => !closedTasks.has(task.id));
  const waiting = open.filter(task => taskState(runtime(task)) === 'waiting');
  const unread = open.filter(task => taskState(runtime(task)) !== 'waiting' && runtime(task).unreadDone);
  const pool = [...waiting, ...unread];
  if (!pool.length) return status('입력을 기다리거나 확인하지 않은 작업이 없습니다.');
  const task = pool[(pool.findIndex(item => item.id === lastWaitingTask) + 1) % pool.length];
  lastWaitingTask = task.id;
  return chooseTask(task);
}

async function showFeedbackHistory(task) {
  if (!task) return status('PR 작업을 여세요.');
  const content = toolDialog('PR 피드백 수정 전후 확인');
  if (!task.feedbackHistory?.length) { content.textContent = '전달한 PR 피드백이 없습니다.'; return; }
  const current = await api.githubPrFeedback(task.cwd).catch(() => null);
  if (current) {
    prFeedback.updateFollowups(task.feedbackHistory, current);
    persist();
  }
  for (const entry of [...task.feedbackHistory].reverse()) {
    content.append(toolElement('strong', 'PR #' + entry.number + ' · ' + entry.head.slice(0, 8) + ' → ' + (entry.latestHead?.slice(0, 8) || '확인 대기')));
    for (const check of entry.checks) {
      content.append(toolElement('p', check.workflow + ' / ' + check.name + ' · 실패 → ' + (check.latestState || '결과 대기')));
    }
    for (const review of entry.reviews) {
      const toggle = button('', () => { review.resolved = !review.resolved; persist(); update(); });
      const update = () => { toggle.textContent = review.label + ' · ' + (review.resolved ? '해결됨' : '확인 대기'); };
      update();
      content.append(toggle);
    }
  }
}
