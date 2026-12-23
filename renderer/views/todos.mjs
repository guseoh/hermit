// 할 일(N-7)과 작업 템플릿(N-2)으로 시작하기. 할 일은 왼쪽 프로젝트 카드 아래에 모이고, 템플릿은 프로필에 첫 요청·새 worktree·순서를 더한 것이다.
// 시작은 늘 같은 창(startDialog)을 거친다: 보낼 글을 보고 고친 뒤 시작한다. 보내기는 createPipelineTaskSession이 준비를 기다려 한다.
/* global toolsDialog, toolDialog, toolElement, button, showContextMenu, projectFolders, projectNameOf, taskProjectFolder, tasks, removedProjects, projectKey, workFolder, workAreaFor, tasksSidebar, toast, hermitAgents */
import { MAX_TODOS, isTemplate, mergeRequest, normalizeTodo, normalizeTodos, templateHasSlot, todoKey, todoPrompt, todosIn } from '../core/todo-model.mjs';

let todos = [];
try { todos = normalizeTodos(JSON.parse(localStorage.getItem(todoKey) ?? '[]')); } catch {}
const agents = [['claude', 'Claude Code'], ['codex', 'Codex'], ['agy', 'Antigravity']];
const save = () => { localStorage.setItem(todoKey, JSON.stringify(todos)); tasksSidebar(); };
const closeDialog = () => toolsDialog.close();
const el = (tag, text = '', className = '') => toolElement(tag, text, className);
const field = (label, control) => { const box = el('label', '', 'td-field'); box.append(el('span', label), control); return box; };
const folders = extra => [...new Map([extra, ...[...projectFolders, ...tasks.map(taskProjectFolder)].filter(folder => folder && !removedProjects.has(projectKey(folder)))].filter(Boolean).map(folder => [projectKey(folder), folder])).values()];
function folderSelect(current) {
  const node = document.createElement('select');
  for (const folder of folders(current)) node.append(new Option(projectNameOf(folder), folder));
  node.value = folders(current).find(folder => projectKey(folder) === projectKey(current ?? '')) ?? node.options[0]?.value ?? '';
  return node;
}
function actionsRow(label, run) {
  const box = el('div', '', 'tool-actions'), ok = button(label, run), cancel = button('취소', closeDialog);
  ok.className = 'primary'; cancel.className = 'ghost';
  box.append(cancel, ok);
  return box;
}
const submitKey = (host, run) => { host.onkeydown = event => { if (event.key === 'Enter' && (event.ctrlKey || event.target.tagName === 'INPUT') && !event.isComposing) { event.preventDefault(); run(); } }; };

function edit(todo = null, folder = null) {
  const content = toolDialog(todo ? '할 일 고치기' : '할 일 적기');
  const title = document.createElement('input'), note = document.createElement('textarea'), where = folderSelect(todo?.folder ?? folder ?? workFolder());
  title.maxLength = 200; title.value = todo?.title ?? ''; title.placeholder = '예: 환불 실패 때 재시도 추가';
  note.rows = 6; note.maxLength = 4000; note.value = todo?.note ?? ''; note.placeholder = '에이전트에게 함께 보낼 설명(없어도 됩니다)';
  const error = el('p', '', 'tool-error');
  error.setAttribute('role', 'alert'); error.hidden = true;
  const fail = text => { error.textContent = text; error.hidden = false; };
  const done = () => {
    const next = normalizeTodo({ ...todo, id: todo?.id ?? 'todo-' + crypto.randomUUID().slice(0, 8), title: title.value, note: note.value, folder: where.value });
    if (!title.value.trim()) { fail('제목을 적으세요.'); title.focus(); return; }
    if (!next) { fail('프로젝트를 고르세요. 왼쪽 목록에 폴더가 없으면 먼저 폴더를 여세요.'); return; }
    if (!todo && todos.length >= MAX_TODOS) { fail(`할 일은 ${MAX_TODOS}개까지 둡니다. 끝난 것을 지우세요.`); return; }
    todos = todo ? todos.map(item => (item.id === todo.id ? next : item)) : [next, ...todos];
    save(); closeDialog();
    window.hermitSidePanel?.showTodos?.(next.folder);
  };
  content.classList.add('td-form');
  content.append(field('제목', title), field('설명', note), field('프로젝트', where), error, actionsRow(todo ? '저장' : '적어 두기', done));
  submitKey(content, done);
  title.focus();
}
function remove(todo) {
  const before = todos;
  todos = todos.filter(item => item.id !== todo.id);
  save();
  toast('할 일을 지웠습니다: ' + todo.title, { kind: 'info', timeout: 6000, action: { label: '되돌리기', run: () => { todos = before; save(); } } });
}

const templates = () => (window.hermitProfiles?.list() ?? []).filter(profile => isTemplate(profile) && profile.available !== false && hermitAgents.isAgent(profile.launcher));

/** 무엇으로 시작하든 이 창 하나. todo·template은 둘 다 없어도 된다(빈 요청으로 시작). */
function startDialog({ todo = null, template = null, provider = template?.launcher ?? 'claude', worktree = Boolean(template?.worktree), folder = todo?.folder ?? template?.cwd ?? workFolder() } = {}) {
  const content = toolDialog(todo ? '할 일 시작' : template ? template.name : '새 작업');
  const text = document.createElement('textarea'), agent = document.createElement('select'), where = folderSelect(folder), tree = document.createElement('input');
  text.rows = 9; text.maxLength = 8000;
  text.value = mergeRequest(template?.prompt, todo ? todoPrompt(todo) : templateHasSlot(template?.prompt) ? '{할 일}' : '');
  for (const [id, label] of agents) agent.append(new Option(label, id));
  agent.value = provider;
  tree.type = 'checkbox'; tree.checked = worktree;
  const check = el('label', '', 'td-check');
  check.append(tree, el('span', '새 브랜치와 worktree에서'));
  const error = el('p', '', 'tool-error');
  error.setAttribute('role', 'alert'); error.hidden = true;
  const note = el('p', '에이전트가 준비되면 이 글을 보냅니다.', 'tool-muted');
  let busy = false;
  const start = async () => {
    const prompt = text.value.trim();
    if (busy) return;
    if (!prompt || prompt.includes('{할 일}')) { error.textContent = prompt ? '{할 일} 자리에 할 일을 적으세요.' : '보낼 글을 적으세요.'; error.hidden = false; text.focus(); return; }
    if (!where.value) { error.textContent = '프로젝트를 고르세요.'; error.hidden = false; return; }
    busy = true;
    const profile = template && template.launcher === agent.value ? template : null;
    try {
      const name = (todo?.title ?? (template && !templateHasSlot(template.prompt) ? template.name : prompt.split(/\r?\n/, 1)[0])).slice(0, 60);
      const created = await window.createPipelineTaskSession({ name, provider: agent.value, cwd: where.value, prompt, worktree: tree.checked, profileId: profile?.executable ? profile.id : null, area: workAreaFor() });
      if (!created?.task) throw new Error('작업을 만들지 못했습니다.');
      if (todo) { todos = todos.filter(item => item.id !== todo.id); save(); }
      closeDialog();
    } catch (failure) { busy = false; error.textContent = window.ipcMessage?.(failure) ?? failure.message; error.hidden = false; }
  };
  content.classList.add('td-form');
  const pair = el('div', '', 'td-pair');
  pair.append(field('에이전트', agent), field('프로젝트', where));
  content.append(field('보낼 글', text), pair, check, note, error, actionsRow('시작', start));
  submitKey(content, start);
  text.focus();
  const slot = text.value.indexOf('{할 일}');
  if (slot >= 0) text.setSelectionRange(slot, slot + 5); else text.setSelectionRange(text.value.length, text.value.length);
}
/** 순서(여러 단계)가 있는 템플릿은 여러 단계로 시키기 창을 그 순서와 글로 연다. */
function startTemplate(template, { todo = null, folder = null } = {}) {
  if (!template.presetId) return startDialog({ template, todo, ...(folder ? { folder } : {}) });
  return composeWith({ presetId: template.presetId, folder: folder ?? todo?.folder ?? template.cwd ?? workFolder(), goal: mergeRequest(template.prompt, todo ? todoPrompt(todo) : ''), todo });
}
function composeWith({ presetId, folder, goal, todo }) {
  window.hermitCompose.open({ cwd: folder, presetId, goal, onStart: todo ? () => { todos = todos.filter(item => item.id !== todo.id); save(); } : null });
}
function menu(todo, anchor) {
  const rect = anchor.getBoundingClientRect(), own = templates();
  showContextMenu([
    ...agents.map(([id, label]) => [label + '로 시작…', () => startDialog({ todo, provider: id })]),
    ['여러 단계로 시키기…', () => composeWith({ folder: todo.folder, goal: todoPrompt(todo), todo })],
    ...(own.length ? [null, ...own.slice(0, 6).map(template => [template.name + ' 템플릿으로…', () => startTemplate(template, { todo })])] : []),
    null, ['고치기…', () => edit(todo)], ['지우기', () => remove(todo)]
  ], rect.left + 12, rect.bottom + 2, todo.title);
}
/** 새 작업 메뉴·프로젝트의 + 메뉴에 더할 항목. */
function newEntries(folder = null) {
  if (!window.hermitUi?.isNext()) return [];
  return [null, ...templates().slice(0, 6).map(template => [template.name + '…', () => startTemplate(template, folder ? { folder } : {})]), ['할 일 적기…', () => edit(null, folder)]];
}
window.hermitTodos = { list: folder => (folder ? todosIn(todos, folder) : todos.slice()), edit, remove, menu, startDialog, startTemplate, templates, newEntries, mergeRequest };
