// G2 워크트리 관리(고도화 §6 G2): Git 개요 탭의 워크트리 표, 행 메뉴, 정리 흐름.
// 정리: 변경이 있는 worktree는 자동으로 체크하지 않는다. preRemove 훅 → 정션·링크 떼기 → git worktree remove → 브랜치 삭제(병합된 경우만 기본 체크).
// 기준 브랜치 가져오기는 merge --ff-only만(main/git-worktrees.cjs). 외부 문자열은 textContent로만 넣는다.
/* global newShellTab, openWorkspace, workAreaFor, activateWorkAreaTab, terminalItems, tasks, panes, openReview, toast, report,
   confirmAction, toolDialog, toolsDialog, showContextMenu, ipcMessage */
import { registerOverviewSection } from './git-overview.mjs';

const api = window.workbench;
const state = { cwd: '', data: null, error: '', loading: false, token: 0 };
let host = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}
function btn(label, onClick, className = 'ghost') {
  const node = el('button', className, label);
  node.type = 'button';
  node.onclick = onClick;
  return node;
}
const norm = value => String(value ?? '').replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
const inside = (child, parent) => { const c = norm(child); const p = norm(parent); return c === p || c.startsWith(p + '\\'); };
const baseName = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
function shortPath(full, root) {
  const value = String(full ?? '');
  const parent = String(root ?? '').replace(/[\\/][^\\/]+[\\/]?$/, '');
  const trimmed = parent && norm(value).startsWith(norm(parent) + '\\') ? '…' + value.slice(parent.length) : value;
  return trimmed.length > 48 ? trimmed.slice(0, 18) + '…' + trimmed.slice(-28) : trimmed;
}
function ago(at) {
  if (!at) return '';
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return minutes + '분 전';
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours + '시간 전';
  return Math.round(hours / 24) + '일 전';
}

// 작업의 worktree 기준 브랜치(task.worktree.base)를 main에 넘긴다.
function taskBases() {
  const bases = {};
  try { for (const task of tasks) if (task.worktree?.path && task.worktree.base) bases[task.worktree.path.toLowerCase()] = task.worktree.base; } catch { /* 작업 없음 */ }
  return bases;
}

// 터미널 행마다 가장 깊은(가장 긴) worktree 경로 하나에만 붙인다(중첩된 .worktrees 대비).
function linkedItems(rows) {
  const out = new Map(rows.map(row => [row.path, []]));
  let items = [];
  try { items = terminalItems(); } catch { items = []; }
  for (const item of items) {
    const folder = item.pane?.promptDirectory || item.cwd;
    const owner = rows.filter(row => row.path && inside(folder, row.path)).sort((first, second) => second.path.length - first.path.length)[0];
    if (owner) out.get(owner.path).push(item);
  }
  return out;
}

function linkedCell(items) {
  const cell = el('span', 'wt-linked');
  const glyphs = window.hermitGlyphs;
  for (const item of items.slice(0, 4)) {
    const shown = glyphs?.glyphState?.(item) ?? 'idle';
    const mark = shown !== 'idle' && shown !== 'exited' && glyphs?.stateIconSvg ? glyphs.stateIconSvg(shown, { size: 14 })
      : glyphs?.agentTile ? glyphs.agentTile(item.agent || 'shell', { size: 14, tile: false }) : el('span', '', '•');
    const wrap = el('span', 'wt-linked-item');
    wrap.dataset.state = shown;
    wrap.title = (item.name || item.agent || '터미널') + ' · ' + (glyphs?.stateDisplayLabel?.(shown) ?? shown);
    wrap.append(mark);
    cell.append(wrap);
  }
  if (items.length > 4) cell.append(el('span', 'wt-linked-more', '+' + (items.length - 4)));
  if (!items.length) cell.append(el('span', 'wt-empty', ''));
  return cell;
}

const COLUMNS = ['경로', '브랜치', '기준', '앞/뒤', '변경', '마지막 커밋', '터미널', '병합', '상태', '정션', ''];

function renderTable(container) {
  container.replaceChildren();
  const data = state.data;
  const head = el('div', 'wt-toolbar');
  const refresh = btn('새로 고침', () => load(state.cwd, true));
  const cleanup = btn('병합된 worktree 정리…', () => openCleanup({ mergedOnly: true }));
  cleanup.disabled = !data?.rows?.some(row => !row.main && row.merged && !row.prunable);
  head.append(refresh, cleanup);
  if (data?.prunable) head.append(btn('prune (' + data.prunable + ')', () => runPrune()));
  container.append(head);
  if (state.error) { container.append(el('p', 'gov-muted', state.error)); return; }
  if (!data) { container.append(el('p', 'gov-muted', state.loading ? 'worktree를 확인하는 중…' : '저장소를 고르세요.')); return; }
  const linked = linkedItems(data.rows);
  const scroll = el('div', 'wt-scroll');
  const table = el('table', 'wt-table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const name of COLUMNS) headRow.append(el('th', '', name));
  thead.append(headRow);
  const body = el('tbody');
  for (const row of data.rows) {
    const tr = el('tr');
    tr.dataset.path = row.path ?? '';
    if (row.main) tr.dataset.main = '';
    const pathCell = el('td', 'wt-path', row.main ? baseName(row.path) + ' (기본)' : shortPath(row.path, data.root));
    pathCell.title = row.path ?? '';
    const branchCell = el('td', 'wt-branch', row.branch ?? (row.detached ? '(분리됨)' : ''));
    branchCell.title = row.branch ?? '';
    const sync = row.ahead === null && row.behind === null ? '' : [row.ahead ? '↑' + row.ahead : '', row.behind ? '↓' + row.behind : ''].filter(Boolean).join(' ') || '=';
    const status = [row.locked ? 'locked' : '', row.prunable ? 'prunable' : ''].filter(Boolean).join(' · ');
    const statusCell = el('td', 'wt-status', status);
    if (row.lockReason) statusCell.title = row.lockReason;
    const merged = row.main ? '' : row.merged === true ? '병합됨' : row.merged === false ? '아니오' : '';
    const linksCell = el('td', 'wt-links', row.links?.length ? row.links.join(', ') : '');
    const changes = el('td', 'wt-num', row.changes ? String(row.changes) : '');
    if (row.changes) changes.dataset.dirty = '';
    const linkedTd = el('td');
    linkedTd.append(linkedCell(linked.get(row.path) ?? []));
    const actions = el('td', 'wt-actions');
    const more = btn('⋯', event => rowMenu(row, event.currentTarget), 'ghost icon-button');
    more.setAttribute('aria-label', (row.branch ?? baseName(row.path)) + ' 메뉴');
    more.setAttribute('aria-haspopup', 'menu');
    actions.append(more);
    tr.append(pathCell, branchCell, el('td', 'wt-base', row.main ? '' : row.base ?? ''), el('td', 'wt-num', row.main ? '' : sync), changes,
      el('td', 'wt-time', ago(row.lastCommitAt)), linkedTd, el('td', 'wt-merged', merged), statusCell, linksCell, actions);
    tr.addEventListener('contextmenu', event => { event.preventDefault(); rowMenu(row, null, event.clientX, event.clientY); });
    body.append(tr);
  }
  table.append(thead, body);
  scroll.append(table);
  container.append(scroll);
}

function paint() {
  const body = host?.isConnected ? host : document.querySelector('.git-overview [data-section="worktrees"] .gov-section-body');
  if (body) { host = body; renderTable(body); }
}

async function load(cwd, force = false) {
  if (!cwd) { state.data = null; paint(); return; }
  const token = ++state.token;
  state.cwd = cwd;
  state.loading = true;
  state.error = '';
  if (force || !state.data) paint();
  try {
    const data = await api.gitWorktreeDetails(cwd, { bases: taskBases() });
    if (token !== state.token) return;
    state.data = data;
  } catch (error) {
    if (token !== state.token) return;
    state.data = null;
    state.error = /not a git repository/i.test(error.message) ? 'Git 저장소가 아닙니다.' : (ipcMessage?.(error) ?? error.message);
  }
  state.loading = false;
  paint();
}

// ── 행 메뉴 ──────────────────────────────────────────────────
function paneIn(folder) {
  for (const pane of panes.values()) if (!pane.exited && norm(pane.promptDirectory || pane.cwd) === norm(folder)) return pane;
  return null;
}

async function openTerminal(row) {
  const existing = paneIn(row.path);
  if (existing?.tab) { activateWorkAreaTab(existing.tab); return existing; }
  return newShellTab(row.path);
}

async function startAgent(row, provider) {
  try { await openWorkspace(row.path, provider, undefined, localStorage.getItem('agent-exe-' + provider) || undefined, workAreaFor()); }
  catch (error) { report(error); }
}

async function viewChanges(row) {
  try {
    await openTerminal(row);
    window.hermitReviewScope?.setScope?.('branch');
    openReview('changes');
  } catch (error) { report(error); }
}

async function createPullRequest(row) {
  try { await window.openPullRequestFor?.(row.path); }
  catch (error) { report(error); }
}

async function fastForward(row) {
  const base = row.base;
  if (!base) { toast('기준 브랜치를 알 수 없습니다.', { kind: 'warn' }); return; }
  const ok = await confirmAction({
    title: '기준 브랜치를 빨리 감기로 가져올까요?',
    target: row.path + '\n' + (row.branch ?? '') + ' ← ' + base,
    result: 'git merge --ff-only ' + base + '만 실행합니다. 갈라져 있거나 변경이 있으면 실행하지 않고 안내만 합니다.',
    confirmLabel: '가져오기'
  });
  if (!ok) return;
  try {
    const result = await api.gitWorktreeFf(state.cwd, row.path, base);
    if (result.ok) toast((row.branch ?? baseName(row.path)) + ': ' + base + '의 커밋 ' + result.behind + '개를 빨리 감기로 가져왔습니다.', { kind: 'info', timeout: 4000 });
    else toast(result.message, { kind: result.reason === 'up-to-date' ? 'info' : 'warn', timeout: 7000 });
  } catch (error) { report(error); }
  load(state.cwd, true);
}

function rowMenu(row, anchor, x, y) {
  const rect = anchor?.getBoundingClientRect();
  const agents = window.hermitAgents?.ids ?? ['claude', 'codex', 'agy'];
  const usable = !row.bare && !row.prunable;
  const entries = [
    ['터미널 열기', () => openTerminal(row).catch(report), !usable],
    ...agents.map(id => ['에이전트 시작: ' + (window.hermitAgents?.short?.(id) || id), () => startAgent(row, id), !usable]),
    null,
    ['변경 보기 (기준 대비)', () => viewChanges(row), !usable || row.main],
    ['PR 만들기', () => createPullRequest(row), !usable || !row.branch || row.main],
    ['기준 브랜치 가져오기 (ff만)', () => fastForward(row), !usable || row.main || !row.base || !row.behind],
    null,
    ['정리…', () => openCleanup({ only: row.path }), row.main || row.locked]
  ];
  showContextMenu(entries, x ?? rect?.left ?? 0, y ?? rect?.bottom ?? 0, (row.branch ?? baseName(row.path)) + ' worktree');
}

async function runPrune() {
  const ok = await confirmAction({
    title: '폴더가 없는 worktree 기록을 지울까요?',
    target: state.data?.root ?? state.cwd,
    result: 'git worktree prune을 실행합니다. 폴더가 사라진(prunable) worktree ' + (state.data?.prunable ?? 0) + '개의 등록만 지웁니다.',
    confirmLabel: 'prune'
  });
  if (!ok) return;
  try {
    const result = await api.gitWorktreePrune(state.cwd);
    toast('worktree 기록 ' + result.pruned + '개를 정리했습니다.', { kind: 'info' });
  } catch (error) { report(error); }
  load(state.cwd, true);
}

// ── 정리 대화상자 ──────────────────────────────────────────────
// 기본 체크: 변경 없음 + 병합됨 + 열린 터미널 없음 + 잠기지 않음. 브랜치 삭제는 병합된 경우만 기본 체크.
export function defaultChecks(row, linkedCount = 0) {
  const removable = !row.main && !row.locked;
  return {
    remove: removable && !row.changes && (row.merged === true || row.prunable) && !linkedCount,
    deleteBranch: removable && row.merged === true && !!row.branch
  };
}

function openCleanup({ mergedOnly = false, only = null } = {}) {
  const data = state.data;
  if (!data) return;
  const linked = linkedItems(data.rows);
  const rows = data.rows.filter(row => !row.main && !row.locked && (only ? norm(row.path) === norm(only) : !mergedOnly || row.merged === true || row.prunable));
  if (!rows.length) { toast('정리할 worktree가 없습니다.', { kind: 'info' }); return; }
  const content = toolDialog(mergedOnly ? '병합된 worktree 정리' : 'worktree 정리');
  content.classList.add('wt-cleanup');
  content.append(el('p', 'tool-note', '순서: preRemove 훅 → 정션·링크 떼기 → git worktree remove → 브랜치 삭제. 변경이 있는 worktree는 자동으로 체크하지 않으며, 체크하면 변경을 백업 ref로 남긴 뒤 지웁니다.'));
  const list = el('div', 'wt-cleanup-list');
  const choices = [];
  for (const row of rows) {
    const count = (linked.get(row.path) ?? []).length;
    const checks = defaultChecks(row, count);
    const line = el('div', 'wt-cleanup-row');
    line.dataset.path = row.path;
    const remove = el('input');
    remove.type = 'checkbox';
    remove.checked = checks.remove;
    remove.className = 'wt-check-remove';
    remove.setAttribute('aria-label', (row.branch ?? baseName(row.path)) + ' 정리');
    const label = el('label', 'wt-cleanup-label');
    const text = el('span');
    text.append(el('strong', '', row.branch ?? baseName(row.path)), el('small', '', row.path));
    label.append(remove, text);
    const notes = [];
    if (row.changes) notes.push('변경 ' + row.changes + '개(백업 후 삭제)');
    if (count) notes.push('열린 터미널 ' + count + '개 — 먼저 닫으세요');
    if (row.links?.length) notes.push('정션 ' + row.links.join(', ') + '(링크만 떼고 원본은 남김)');
    notes.push(row.prunable ? '폴더 없음' : row.merged ? row.base + '에 병합됨' : row.base ? row.base + '에 병합 안 됨' : '');
    const meta = el('small', 'wt-cleanup-meta', notes.filter(Boolean).join(' · '));
    const branch = el('input');
    branch.type = 'checkbox';
    branch.checked = checks.deleteBranch;
    branch.disabled = !row.branch || row.merged !== true;
    branch.className = 'wt-check-branch';
    const branchLabel = el('label', 'wt-cleanup-branch');
    branchLabel.append(branch, document.createTextNode(' 브랜치도 삭제'));
    branchLabel.title = row.merged === true ? '기준 브랜치에 병합된 브랜치만 지웁니다.' : '병합되지 않은 브랜치는 지우지 않습니다.';
    line.append(label, meta, branchLabel);
    list.append(line);
    choices.push({ row, remove, branch });
  }
  const status = el('p', 'tool-note');
  status.setAttribute('role', 'status');
  const run = btn('정리 실행', async () => {
    const picked = choices.filter(choice => choice.remove.checked);
    if (!picked.length) { status.textContent = '체크한 worktree가 없습니다.'; return; }
    const dirty = picked.filter(choice => choice.row.changes);
    const ok = await confirmAction({
      title: 'worktree ' + picked.length + '개를 정리할까요?',
      target: picked.map(choice => (choice.row.branch ?? '') + '  ' + choice.row.path).join('\n'),
      result: (dirty.length ? '변경이 있는 ' + dirty.length + '개는 백업 ref(refs/workbench/discarded/…)를 남기고 지웁니다. ' : '') +
        '브랜치 삭제 ' + picked.filter(choice => choice.branch.checked && !choice.branch.disabled).length + '개.',
      confirmLabel: '정리', danger: true
    });
    if (!ok) return;
    run.disabled = true;
    const results = [];
    for (const { row, branch } of picked) {
      status.textContent = '정리하는 중: ' + (row.branch ?? row.path);
      try {
        const pre = await api.worktreeHooksPreRemove?.(state.cwd, row.path).catch(error => ({ ok: false, error }));
        if (pre && pre.ok === false) toast('preRemove 훅 일부가 실패했습니다. 정리를 계속합니다: ' + (row.branch ?? ''), { kind: 'warn', timeout: 3000 });
        const result = await api.gitRemoveWorktree(state.cwd, row.path, { force: !!row.changes, deleteBranch: branch.checked && !branch.disabled, base: row.base });
        results.push({ row, result });
      } catch (error) { results.push({ row, error: ipcMessage?.(error) ?? error.message }); }
    }
    const removed = results.filter(item => item.result?.removed).length;
    const failed = results.filter(item => item.error || !item.result?.removed);
    status.textContent = '정리 ' + removed + '개' + (failed.length ? ' · 실패 ' + failed.length + '개: ' + failed.map(item => (item.row.branch ?? '') + ' ' + (item.error ?? '변경 있음')).join(', ') : '');
    toast('worktree 정리: ' + removed + '개' + (failed.length ? ' · 실패 ' + failed.length + '개' : ''), { kind: failed.length ? 'warn' : 'info', timeout: 5000 });
    run.disabled = false;
    load(state.cwd, true);
    if (!failed.length) toolsDialog.close();
  }, 'primary');
  run.id = 'wt-cleanup-run';
  const cancel = btn('취소', () => toolsDialog.close());
  const actions = el('div', 'actions');
  actions.append(cancel, run);
  content.append(list, status, actions);
}

registerOverviewSection({
  id: 'worktrees', title: '워크트리', order: 30,
  render(container, context) {
    host = container;
    if (context.cwd !== state.cwd) { state.data = null; load(context.cwd); }
    renderTable(container);
  },
  // 개요의 [새로 고침]. 처음 열 때는 render가 이미 읽는다.
  refresh(force) { if (force && state.cwd) load(state.cwd, true); }
});

// 터미널 상태가 바뀌면 '터미널' 열만 다시 그린다(목록은 그대로).
let repaintTimer = 0;
document.addEventListener('hermit-agent-hook', () => { clearTimeout(repaintTimer); repaintTimer = setTimeout(() => { if (state.data && host?.isConnected) paint(); }, 500); });

window.hermitWorktreeTable = {
  get state() { return state; },
  load: (cwd, force) => load(cwd ?? state.cwd, force === true),
  openCleanup,
  defaultChecks
};
