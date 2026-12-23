// 새 작업·새 탭 창(재설계 6.9, 새 화면). 고르는 것과 시작하는 것을 나눈다: 행은 고르기만 하고, 아래 단추가 시작한다.
// 무엇이 나오고 단추에 무엇이라 적을지는 core/start-model.mjs가 정한다. 여는 일은 이미 있는 함수를 부른다.
/* global hermitAgents, projectFolders, tasks, taskProjectFolder, removedProjects, projectKey, projectNameOf, workFolder, workAreaFor, panelTree, areaFolder, openWorkspace, openProfileTerminal,
   openWorktreeTerminal, newNote, showMarkdownNotes, showPlanner, newDockTerminal, openPreviewPanel, leaves, gitHeadFor, currentPane */
import { el, icon } from '../ui/morph.mjs';
import { AGENTS, FLOWS, flowSummary, moveChoice, normalizeStartPrefs, primaryLabel, remainingInfo, startGroups } from '../core/start-model.mjs';
import { isTemplate } from '../core/todo-model.mjs';

const prefsKey = 'hermit-start-v1';
const api = window.workbench;
let prefs;
try { prefs = normalizeStartPrefs(JSON.parse(localStorage.getItem(prefsKey) ?? 'null')); } catch { prefs = normalizeStartPrefs(null); }
const savePrefs = patch => { prefs = normalizeStartPrefs({ ...prefs, ...patch }); localStorage.setItem(prefsKey, JSON.stringify(prefs)); };
const agentName = id => AGENTS.find(agent => agent.id === id)?.name ?? id;

let dialog = null, parts = null, state = null, remote = false;
let session = 0; // 창을 연 횟수. 늦게 온 결과가 다음에 연 창을 건드리지 않게 한다.

function build() {
  dialog = el('dialog', { id: 'start-dialog', class: 'start-dialog', 'aria-labelledby': 'start-title' });
  const title = el('h2', { id: 'start-title' });
  const close = el('button', { class: 'nx-icon', title: '닫기 (Esc)', 'aria-label': '닫기', onclick: () => dialog.close() }, icon('close'));
  const folder = el('select', { class: 'sd-folder', 'aria-label': '작업 폴더' }), place = el('span', { class: 'sd-place' });
  const search = el('input', { type: 'search', class: 'sd-search', spellcheck: 'false' });
  const list = el('div', { class: 'sd-list', role: 'radiogroup', 'aria-label': '무엇으로 시작할지' });
  const problem = el('div', { class: 'sd-problem', role: 'alert', hidden: true });
  const start = el('button', { class: 'nx-btn primary sd-start', onclick: () => run() });
  const cancel = el('button', { class: 'nx-btn', onclick: () => dialog.close() }, '취소');
  dialog.append(el('header', { class: 'sd-head' }, title, close), el('div', { class: 'sd-where' }, folder, place), el('label', { class: 'sd-find' }, icon('search'), search), list, problem, el('footer', { class: 'sd-foot' }, cancel, start));
  parts = { title, folder, place, search, list, problem, start, cancel };
  folder.onchange = () => chooseFolder(folder.value);
  search.oninput = () => { state.query = search.value; pickFirst(); renderList(); };
  dialog.addEventListener('keydown', onKey);
  // close 알림은 늦게 온다. 그사이 다시 열었으면 새로 연 것의 상태를 지우지 않는다.
  dialog.addEventListener('close', () => { if (!dialog.open) { session++; state?.refs?.stop(); state = null; } });
  dialog.addEventListener('click', event => { if (event.target === dialog && !state?.busy) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (state?.busy) event.preventDefault(); });
  list.addEventListener('click', event => {
    if (event.target.closest('[data-act=all-shells]')) { state.allShells = true; renderList(); parts.list.querySelector('[data-group=shells] [role=radio]:last-of-type')?.focus(); return; }
    if (event.target.closest('[data-act=rescan]')) { rescan(event.target.closest('button')); return; }
    if (event.target.closest('[data-act=clear]')) { search.value = state.query = ''; pickFirst(); renderList(); search.focus(); return; }
    const row = event.target.closest('[role=radio]');
    if (row && !state.busy) select(row.dataset.id, true);
  });
  document.body.append(dialog);
}

const allItems = () => state.groups.flatMap(group => group.items);
const current = () => allItems().find(item => item.id === state.choice) ?? null;
const canWorktree = item => state.surface === 'task' && ((item?.kind === 'agent' && state.view === 'terminal') || (item?.kind === 'shell' && item.launcher === 'shell'));

function folderOptions() {
  const folders = [state.folder, ...projectFolders, ...tasks.map(taskProjectFolder)].filter(folder => folder && !removedProjects.has(projectKey(folder)));
  return [...new Map(folders.map(folder => [projectKey(folder), folder])).values()];
}
async function chooseFolder(value) {
  if (value !== '__pick__') { state.folder = value; clearProblem(); renderWhere(); renderOptions(null); return; }
  parts.folder.value = state.folder;
  const mine = session, picked = await api.folder().catch(error => { showProblem(error.message); return null; });
  if (mine !== session || !picked) return;
  state.folder = picked;
  clearProblem();
  renderWhere();
  renderOptions(null);
}

function flowItems() {
  const orchestrator = window.hermitOrchestrator;
  const presets = orchestrator?.presetsFor?.(projectKey(state.folder ?? '')) ?? [];
  const checks = Boolean(window.hermitCompose?.hasChecks?.(state.folder));
  return FLOWS.map(flow => {
    // 검사할 명령이 없는 폴더에서는 검사 단계가 든 순서를 고르지 않는다(있는 척하지 않는다).
    const preset = flow.presets.filter(id => checks || !/verify/.test(id) || flow.presets.length === 1).map(id => presets.find(item => item.id === id)).find(Boolean);
    return { ...flow, presetId: preset?.id ?? null, detail: flow.detail ?? flowSummary(preset, { agentName, checks }) };
  }).filter(flow => flow.presetId || !flow.presets.length);
}

function collect() {
  const profiles = window.hermitProfiles?.list() ?? [];
  const templates = window.hermitTodos?.templates() ?? [];
  const { groups, hiddenShells } = startGroups({ surface: state.surface, profiles: profiles.filter(profile => !isTemplate(profile)), defaultShell: window.hermitProfiles?.defaultId, recentShells: prefs.shells,
    templates, externals: (window.hermitProviderUi?.providerCatalog?.() ?? []).filter(provider => !AGENTS.some(agent => agent.id === provider.name)), remote, flows: state.surface === 'task' ? flowItems() : [], query: state.query, allShells: state.allShells });
  state.groups = groups;
  state.hiddenShells = hiddenShells;
}
function pickFirst() {
  collect();
  if (!current()) state.choice = moveChoice(state.groups, null, 1);
}
function select(id, focus = false) {
  if (!id) return;
  const before = current()?.provider;
  state.choice = id;
  if (current()?.provider !== before) { state.model = state.effort = null; state.catalog = null; }
  clearProblem();
  renderList();
  const row = parts.list.querySelector(`[data-id="${CSS.escape(id)}"]`);
  row?.scrollIntoView({ block: 'nearest' });
  if (focus) row?.focus({ preventScroll: true });
}

// ── 고른 에이전트의 설정: 여기 한 곳에서만 고른다 ──
function field(name, control) { return el('label', { class: 'sd-field' }, el('span', {}, name), control); }
function modelOptions(item) {
  const models = hermitAgents.visibleModels(item.provider, state.catalog?.provider === item.provider ? state.catalog.models : undefined) ?? [];
  const model = el('select', { 'aria-label': '모델' }, new Option('CLI 기본값', ''), models.map(entry => new Option(entry.label ?? entry.id, entry.id)));
  if (state.model && !models.some(entry => entry.id === state.model)) model.append(new Option(state.model, state.model));
  model.value = state.model ?? '';
  const efforts = models.find(entry => entry.id === state.model)?.efforts ?? ['low', 'medium', 'high'];
  if (state.effort && !efforts.includes(state.effort)) state.effort = null;
  const effort = el('select', { 'aria-label': '추론 수준' }, new Option('CLI 기본값', ''), efforts.map(value => new Option({ low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' }[value] ?? value, value)));
  effort.value = state.effort ?? '';
  effort.disabled = !efforts.length;
  model.onchange = () => { state.model = model.value || null; renderOptions('model'); };
  effort.onchange = () => { state.effort = effort.value || null; };
  // 목록 조회는 CLI를 부를 수 있어, 모델을 고르려 할 때 처음 한 번만 한다.
  model.onfocus = () => loadCatalog(item.provider);
  return [field('모델', model), field('추론 수준', effort)];
}
async function loadCatalog(provider) {
  if (state.catalog?.provider === provider) return;
  const mine = session;
  state.catalog = { provider, models: undefined, note: '모델 목록을 확인하는 중입니다.' };
  noteModel();
  const result = await Promise.resolve(api.modelCatalog?.(provider, false)).catch(() => null);
  if (mine !== session || state.catalog?.provider !== provider) return;
  state.catalog = { provider, models: result?.models?.length ? result.models : undefined, note: result?.models?.length ? '' : '모델 목록을 읽지 못해 알려진 목록을 보입니다.' };
  // 펼쳐 둔 선택 상자를 닫지 않게 항목만 바꾼다.
  const box = parts.list.querySelector('.sd-options select[aria-label=모델]');
  if (box && state.catalog.models) {
    const wanted = box.value, known = new Set([...box.options].map(option => option.value));
    for (const entry of hermitAgents.visibleModels(provider, state.catalog.models)) if (!known.has(entry.id)) box.append(new Option(entry.label ?? entry.id, entry.id));
    box.value = wanted;
  }
  noteModel();
}
function noteModel() {
  const node = parts.list.querySelector('.sd-model-note');
  if (node) { node.textContent = state.catalog?.note ?? ''; node.hidden = !node.textContent; }
}
function optionsFor(item) {
  if (item.kind === 'shell') return canWorktree(item) ? el('div', { class: 'sd-options' }, worktreeCheck()) : null;
  if (item.kind !== 'agent') return null;
  const views = el('div', { class: 'ct-seg', role: 'group', 'aria-label': '여는 방식' }, [['terminal', '터미널'], ['chat', '채팅']].map(([id, name]) =>
    el('button', { 'aria-pressed': String(state.view === id), data: { view: id }, onclick: () => { state.view = id; renderOptions('view'); } }, name)));
  const request = el('textarea', { rows: '2', maxlength: '8000', placeholder: '비워 두면 빈 대화로 엽니다', 'aria-label': '첫 요청' });
  request.value = state.request;
  // 참고 자료는 연결한 폴더가 있는 프로젝트에서만, 요청을 글로 보내는 때만 고른다.
  // 모델을 바꾸는 것 같은 다시 그리기에서는 고른 것을 지킨다.
  if (state.refsFolder !== state.folder) {
    state.refs?.stop();
    state.refsFolder = state.folder;
    state.refs = state.surface === 'task' ? window.hermitKnowledge?.picker(state.folder) ?? null : null;
    if (state.request.trim()) state.refs?.update(state.request);
  }
  request.oninput = () => { state.request = request.value; state.refs?.update(state.request); };
  return el('div', { class: 'sd-options' }, views, el('div', { class: 'sd-pair' }, modelOptions(item)), el('p', { class: 'sd-model-note', hidden: true }),
    item.provider === 'agy' && state.view === 'chat' ? el('p', { class: 'sd-note' }, 'Antigravity 채팅은 읽기 전용(계획) 권한으로 시작합니다. 파일을 고치려면 터미널로 여세요.') : null,
    state.surface === 'task' ? field('첫 요청', request) : null, state.refs?.node ?? null, canWorktree(item) ? worktreeCheck() : null);
}
function worktreeCheck() {
  const input = el('input', { type: 'checkbox' });
  input.checked = state.worktree;
  input.onchange = () => { state.worktree = input.checked; renderStart(); };
  return el('label', { class: 'sd-check' }, input, '새 브랜치와 worktree에서');
}
function renderOptions(focus) {
  const old = parts.list.querySelector('.sd-options'), next = optionsFor(current());
  if (old && next) old.replaceWith(next);
  noteModel();
  renderStart();
  if (focus) parts.list.querySelector(focus === 'view' ? `.sd-options [data-view=${state.view}]` : '.sd-options select[aria-label=모델]')?.focus();
}

// ── 그리기 ──
function rowNode(item, usage) {
  const chosen = item.id === state.choice;
  const quota = item.kind === 'agent' ? remainingInfo(usage.data?.[item.provider], item.provider === 'agy' ? usage.agyExhausted : null) : null;
  const mark = item.kind === 'agent' ? window.hermitSidePanel.mark(item.provider, { size: 16 }) : icon({ external: 'sparkles', shell: 'terminal', flow: 'workflow', template: 'layers', todo: 'list', remote: 'terminal' }[item.kind] ?? ({ 'tool:preview': 'web', 'tool:scratch-shell': 'terminal' }[item.id] ?? 'note'));
  return el('button', { class: 'sd-row', role: 'radio', 'aria-checked': String(chosen), tabindex: chosen ? '0' : '-1', data: { id: item.id } },
    el('span', { class: 'sd-mark' }, mark), el('span', { class: 'sd-name' }, item.name), item.detail ? el('span', { class: 'sd-detail', title: item.detail }, item.detail) : null,
    quota ? el('span', { class: 'sd-quota', data: { tone: quota.left === null ? null : quota.left < 10 ? 'failed' : quota.left < 25 ? 'waiting' : null }, title: [quota.detail, quota.stale ? '15분 넘게 갱신되지 않은 값입니다' : ''].filter(Boolean).join('\n') || null }, quota.text + (quota.stale ? ' (오래된 값)' : '')) : null,
    item.keys ? el('kbd', {}, item.keys) : null, el('span', { class: 'sd-pick' }, chosen ? icon('check') : null));
}
function renderList() {
  collect();
  const usage = window.hermitAgentUsage?.state ?? {}, scroll = parts.list.scrollTop;
  parts.list.replaceChildren(...state.groups.map(group => el('section', { data: { group: group.id }, 'aria-label': group.name }, el('h3', {}, group.name),
    group.items.flatMap(item => [rowNode(item, usage), item.id === state.choice ? optionsFor(item) : null]),
    group.id === 'shells' ? el('div', { class: 'sd-more' }, state.hiddenShells ? el('button', { class: 'nx-btn quiet', data: { act: 'all-shells' } }, `셸 ${state.hiddenShells}개 더 보기`) : null, el('button', { class: 'nx-btn quiet', data: { act: 'rescan' }, title: 'PowerShell 7·WSL 배포판·Git Bash·명령 프롬프트를 다시 찾습니다' }, '셸 다시 찾기')) : null)));
  if (!state.groups.length) parts.list.append(el('p', { class: 'sd-empty' }, `'${state.query.trim()}'에 맞는 것이 없습니다.`, el('button', { class: 'nx-btn', data: { act: 'clear' } }, '검색 지우기')));
  parts.list.scrollTop = scroll;
  noteModel();
  renderStart();
}
function renderWhere() {
  const options = folderOptions();
  parts.folder.replaceChildren(...options.map(folder => new Option(projectNameOf(folder), folder)), new Option('다른 폴더 고르기…', '__pick__'));
  parts.folder.value = options.find(folder => projectKey(folder) === projectKey(state.folder ?? '')) ?? '';
  const branch = state.folder ? gitHeadFor(state.folder)?.branch : '';
  const spot = state.surface === 'tab' && leaves().length > 1 ? `칸 ${leaves().indexOf(state.area.panel) + 1}` : '';
  parts.place.textContent = [spot, branch, state.folder].filter(Boolean).join(' · ');
  parts.place.title = state.folder ?? '';
}
function renderStart() {
  const item = current();
  parts.start.textContent = state.busy || primaryLabel(item, { view: state.view, worktree: state.worktree && canWorktree(item) });
  parts.start.disabled = Boolean(state.busy) || !item;
  parts.cancel.disabled = Boolean(state.busy);
}
function busy(text) {
  // 글자가 바뀌어도 단추 폭이 줄지 않게 지금 폭을 지킨다.
  if (text && !state.busy) parts.start.style.minWidth = parts.start.offsetWidth + 'px';
  if (!text) parts.start.style.minWidth = '';
  state.busy = text;
  renderStart();
}
function showProblem(text, actions = []) {
  if (!state) return;
  parts.problem.hidden = false;
  parts.problem.replaceChildren(icon('alert'), el('span', {}, text), ...actions.map(([name, action]) => el('button', { class: 'nx-btn', onclick: action }, name)));
}
function clearProblem() { parts.problem.hidden = true; parts.problem.replaceChildren(); }
async function rescan(button) {
  const mine = session;
  button.disabled = true;
  button.textContent = '찾는 중…';
  await window.hermitProfiles?.refresh(true);
  if (mine === session) { state.allShells = true; renderList(); }
}

// ── 시작 ──
const area = () => (state.area && panelTree.contains(state.area.panel) ? state.area : workAreaFor());
/** 시작 전에 폴더와 실행 파일을 확인한다. 막히면 까닭과 고칠 길을 보이고 고른 것은 그대로 둔다. */
async function ready(item, folder) {
  if (!folder) { showProblem('작업 폴더를 고르세요.', [['폴더 고르기…', () => chooseFolder('__pick__')]]); return false; }
  const found = await api.filesList(folder, '').then(() => true, () => false);
  if (!found) { showProblem('폴더를 열 수 없습니다: ' + folder, [['다른 폴더 고르기…', () => chooseFolder('__pick__')]]); return false; }
  if (item.kind !== 'agent') return true;
  const key = 'agent-exe-' + item.provider;
  const probe = refresh => api.agentProbe(item.provider, folder, localStorage.getItem(key) || undefined, refresh).then(result => ({ result }), error => ({ error }));
  const { result, error } = await probe(state.recheck);
  state && (state.recheck = false);
  if (result) return true;
  showProblem(error?.message ?? `${item.name} 실행 파일을 찾지 못했습니다. 설치했는지 확인하거나 파일을 고르세요.`, [
    ['다시 찾기', () => { state.recheck = true; clearProblem(); run(); }],
    ['파일 고르기…', async () => { const file = await api.agentBrowse(); if (file && state) { localStorage.setItem(key, file); state.recheck = true; clearProblem(); run(); } }]]);
  return false;
}
async function run() {
  if (!state || state.busy) return;
  const item = current(), mine = session;
  if (!item) return;
  const { folder, view, model, effort, onStarted } = state, target = area(), typed = state.surface === 'task' ? state.request.trim() : '';
  const request = typed && item.kind === 'agent' ? typed + (state.refs?.text() ?? '') : typed;
  const worktree = state.worktree && canWorktree(item);
  clearProblem();
  busy('확인하는 중…');
  try {
    if (['agent', 'external', 'shell', 'flow'].includes(item.kind) && !await ready(item, folder)) return;
    if (mine !== session) return;
    if (item.kind === 'agent') savePrefs({ agent: item.provider, view });
    if (item.kind === 'shell') savePrefs({ shells: [item.profile, ...prefs.shells.filter(id => id !== item.profile)] });
    // worktree는 만드는 데 실패할 수 있어 창을 열어 둔 채 만든다.
    if (worktree || (item.kind === 'agent' && view === 'terminal' && request)) {
      busy(worktree ? 'worktree 만드는 중…' : '여는 중…');
      const made = item.kind === 'agent' ? await window.createPipelineTaskSession({ name: request ? request.split(/\r?\n/, 1)[0].slice(0, 60) : `${projectNameOf(folder)} · ${item.name}`, provider: item.provider, cwd: folder, prompt: request || undefined, worktree, model, effort, area: target })
        : await openWorktreeTerminal({ folder, launcher: 'shell', area: target });
      onStarted?.(made);
      if (mine === session) dialog.close();
      currentPane()?.terminal?.focus();
      return;
    }
    dialog.close();
    const made = await launch(item, { folder, view, model, effort, request, target });
    if (['agent', 'shell', 'external'].includes(item.kind)) onStarted?.(made);
  } catch (error) {
    if (mine === session) showProblem(window.ipcMessage?.(error) ?? error.message); else window.report?.(error);
  } finally { if (mine === session && state) busy(''); }
}
async function launch(item, { folder, view, model, effort, request, target }) {
  if (item.kind === 'agent' && view === 'chat') return window.openAgentChatTab({ provider: item.provider, cwd: folder, area: target, initialPrompt: request, model, effort });
  if (item.kind === 'agent') return openWorkspace(folder, item.provider, undefined, localStorage.getItem('agent-exe-' + item.provider) || undefined, target, true, tab => { if (model || effort) tab.resumeConfig = { model, effort }; });
  if (item.kind === 'external') return window.openAgentChatTab({ provider: item.provider, cwd: folder, area: target, initialPrompt: request });
  if (item.kind === 'shell') return openProfileTerminal(folder, item.profile, target);
  if (item.kind === 'flow') return item.presetId ? window.hermitCompose.open({ cwd: folder, presetId: item.presetId, area: target, goal: item.goal ?? null }) : window.hermitAgentChat.openLead({ cwd: folder, area: target });
  if (item.kind === 'template') return window.hermitTodos.startTemplate(window.hermitTodos.templates().find(template => template.id === item.template), { folder });
  if (item.kind === 'todo') return window.hermitTodos.edit(null, folder);
  if (item.kind === 'remote') return window.hermitRemoteUi.openRemoteStartDialog();
  return { 'tool:note': () => newNote(target), 'tool:scratch-note': () => newNote('scratch'), 'tool:open-note': () => showMarkdownNotes('scratch'), 'tool:memo': () => showPlanner(), 'tool:scratch-shell': () => newDockTerminal(), 'tool:preview': () => openPreviewPanel(target) }[item.id]?.();
}

function onKey(event) {
  if (!state || event.isComposing || event.keyCode === 229) return;
  if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 't') {
    event.preventDefault();
    if (state.busy || event.repeat) return;
    state.query = parts.search.value = '';
    state.choice = 'shell:' + window.hermitProfiles.defaultId;
    renderList();
    run();
    return;
  }
  const onRow = event.target.matches('[role=radio]');
  if (event.target !== parts.search && !onRow) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) { event.preventDefault(); select(moveChoice(state.groups, state.choice, step), onRow); }
  else if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) run(); }
}

// onStarted: 시작한 터미널·탭을 돌려준다(작업에 세션을 붙일 때). title: 창 제목을 바꾼다.
export function open({ surface = 'task', area: target = workAreaFor(), folder = null, title = null, onStarted = null } = {}) {
  if (!dialog) build();
  if (dialog.open) return;
  session++;
  state = { surface, onStarted, area: target, folder: folder ?? areaFolder(target) ?? workFolder() ?? null, query: '', choice: 'agent:' + prefs.agent, view: prefs.view, model: null, effort: null, request: '', worktree: false, catalog: null, allShells: false, busy: '', groups: [], hiddenShells: 0, recheck: false };
  parts.title.textContent = title ?? (surface === 'tab' ? '새 탭' : '새 작업');
  parts.search.value = '';
  parts.search.placeholder = surface === 'tab' ? '에이전트, 셸, 도구 찾기' : '에이전트, 셸, 워크플로 찾기';
  parts.search.setAttribute('aria-label', parts.search.placeholder);
  parts.start.style.minWidth = '';
  clearProblem();
  renderWhere();
  renderList();
  dialog.showModal();
  parts.search.focus();
  const mine = session;
  if (!state.folder) api.home().then(home => { if (mine === session) { state.folder = home; renderWhere(); renderList(); } });
  // 등록한 공급자와 원격 호스트는 창을 열 때 다시 읽는다. 바뀐 것이 있을 때만 다시 그린다.
  const known = JSON.stringify(window.hermitProviderUi?.providerCatalog?.() ?? []);
  window.hermitProviderUi?.refreshProviderCatalog?.().then(list => { if (mine === session && JSON.stringify(list) !== known) renderList(); }).catch(() => {});
  api.remoteState?.().then(value => { if (mine === session && remote !== Boolean(value.hosts.length)) { remote = Boolean(value.hosts.length); renderList(); } }).catch(() => {});
}

window.hermitStart = { open, isOpen: () => Boolean(dialog?.open) };
