// G5 커밋 기록과 그래프(고도화 §6 G5): Git 개요 탭의 '커밋 기록' 섹션.
// 최근 200개 커밋을 레인 그래프(graph-lanes.mjs)와 ref 배지로 보여 준다. 필터는 브랜치·작성자·경로(다시 읽음), 검색은 불러온 목록 안에서.
// 커밋을 누르면 기존 커밋 상세를 연다. 메뉴: 이 커밋과 비교(G4-8이 있으면 그쪽, 없으면 diff 대화상자), 이 커밋부터 브랜치 만들기,
// cherry-pick·revert(확인 대화상자를 거친 뒤에만). 외부 문자열은 textContent로만 넣고, SVG는 createElementNS로 그린다.
/* global showCommitDetails, confirmAction, toolDialog, toolsDialog, showContextMenu, toast, report, ipcMessage, refreshGit */
import { registerOverviewSection } from './git-overview.mjs';
import { computeLanes, parseRefs, matchCommit } from './graph-lanes.mjs';

const api = window.workbench;
const ROW = 40;
const LANE = 14;
const SVG = 'http://www.w3.org/2000/svg';
const state = { cwd: '', data: null, lanes: null, error: '', loading: false, token: 0, filters: { branch: '', author: '', path: '' }, search: '' };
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
function ago(at) {
  if (!at) return '';
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return minutes + '분 전';
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours + '시간 전';
  const days = Math.round(hours / 24);
  if (days < 60) return days + '일 전';
  return new Date(at).toISOString().slice(0, 10);
}
const short = hash => String(hash ?? '').slice(0, 8);

async function load(cwd, force = false) {
  if (!cwd) { state.cwd = ''; state.data = null; paint(); return; }
  if (!force && state.cwd === cwd && (state.data || state.loading)) return;
  const token = ++state.token;
  state.cwd = cwd;
  state.loading = true;
  state.error = '';
  paint();
  try {
    const filters = Object.fromEntries(Object.entries(state.filters).filter(([, value]) => value));
    const data = await api.gitGraphLog(cwd, filters);
    if (token !== state.token) return;
    for (const commit of data.commits) commit.refs = parseRefs(commit.decoration, data.remotes);
    state.data = data;
    state.lanes = computeLanes(data.commits);
  } catch (error) {
    if (token !== state.token) return;
    state.data = null;
    state.lanes = null;
    state.error = ipcMessage(error);
  } finally {
    if (token === state.token) { state.loading = false; paint(); }
  }
}

function laneSvg(row, width, head) {
  const svg = document.createElementNS(SVG, 'svg');
  const pixels = Math.max(1, width) * LANE + 6;
  svg.setAttribute('class', 'cg-lanes');
  svg.setAttribute('width', String(pixels));
  svg.setAttribute('height', String(ROW));
  svg.setAttribute('viewBox', '0 0 ' + pixels + ' ' + ROW);
  svg.setAttribute('aria-hidden', 'true');
  const x = lane => 3 + lane * LANE + LANE / 2;
  for (const segment of row.segments) {
    const path = document.createElementNS(SVG, 'path');
    const x1 = x(segment.x1), y1 = segment.y1 * ROW, x2 = x(segment.x2), y2 = segment.y2 * ROW;
    const mid = (y1 + y2) / 2;
    path.setAttribute('d', x1 === x2 ? 'M' + x1 + ' ' + y1 + 'V' + y2 : 'M' + x1 + ' ' + y1 + 'C' + x1 + ' ' + mid + ' ' + x2 + ' ' + mid + ' ' + x2 + ' ' + y2);
    path.setAttribute('class', 'cg-edge cg-lane-' + (segment.lane % 6));
    svg.append(path);
  }
  const dot = document.createElementNS(SVG, 'circle');
  dot.setAttribute('cx', String(x(row.col)));
  dot.setAttribute('cy', String(ROW / 2));
  dot.setAttribute('r', head ? '5' : '3.5');
  dot.setAttribute('class', 'cg-dot cg-lane-' + (row.col % 6) + (row.merge ? ' cg-dot-merge' : '') + (head ? ' cg-dot-head' : ''));
  svg.append(dot);
  return svg;
}

function refBadges(refs) {
  const box = el('span', 'cg-refs');
  for (const ref of refs ?? []) {
    if (ref.kind === 'head') continue;
    const badge = el('span', 'cg-ref', ref.name);
    badge.dataset.kind = ref.kind;
    if (ref.current) badge.dataset.current = 'true';
    badge.title = { branch: '브랜치', remote: '원격 브랜치', tag: '태그' }[ref.kind] + ' ' + ref.name + (ref.current ? ' (HEAD)' : '');
    box.append(badge);
  }
  return box;
}

function toolbar() {
  const bar = el('div', 'cg-toolbar');
  const branch = el('select', 'cg-branch');
  branch.setAttribute('aria-label', '브랜치 필터');
  branch.append(new Option('모든 브랜치', ''));
  for (const name of state.data?.branches ?? []) branch.append(new Option(name, name));
  if (state.filters.branch && ![...branch.options].some(option => option.value === state.filters.branch)) branch.append(new Option(state.filters.branch, state.filters.branch));
  branch.value = state.filters.branch;
  branch.onchange = () => { state.filters.branch = branch.value; load(state.cwd, true); };
  const field = (key, placeholder, label) => {
    const input = el('input', 'cg-filter');
    input.type = 'search';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', label);
    input.dataset.filter = key;
    input.value = key === 'search' ? state.search : state.filters[key];
    input.maxLength = key === 'path' ? 500 : 200;
    if (key === 'search') input.oninput = () => { state.search = input.value; applySearch(); };
    else input.onchange = () => { state.filters[key] = input.value.trim(); load(state.cwd, true); };
    input.onkeydown = event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (key === 'search') jumpToMatch(event.shiftKey ? -1 : 1);
      else input.onchange();
    };
    return input;
  };
  const refresh = btn('새로 고침', () => load(state.cwd, true));
  refresh.classList.add('cg-refresh');
  bar.append(branch, field('author', '작성자', '작성자 필터'), field('path', '경로', '경로 필터'), field('search', '찾기: 해시·제목·작성자·ref', '불러온 커밋에서 찾기'), refresh);
  return bar;
}

function commitRow(commit, laneRow, width) {
  const row = el('div', 'cg-row');
  row.tabIndex = -1;
  row.setAttribute('role', 'row');
  row.dataset.hash = commit.hash;
  const head = commit.hash === state.data?.head;
  if (head) row.dataset.head = 'true';
  const text = el('div', 'cg-text');
  const line = el('div', 'cg-line');
  line.append(refBadges(commit.refs), el('span', 'cg-subject', commit.subject));
  const meta = el('div', 'cg-meta');
  meta.append(el('span', 'cg-hash', short(commit.hash)), el('span', 'cg-author', commit.author), el('span', 'cg-time', ago(commit.at)));
  meta.lastChild.title = commit.at ? new Date(commit.at).toLocaleString() : '';
  if (commit.parents.length > 1) meta.append(el('span', 'cg-tag-merge', '병합'));
  text.append(line, meta);
  const more = btn('⋯', event => { event.stopPropagation(); rowMenu(commit, event.currentTarget); }, 'ghost cg-more');
  more.title = more.ariaLabel = '커밋 메뉴';
  const open = el('button', 'cg-open');
  open.type = 'button';
  open.title = '커밋 상세 열기';
  open.append(laneSvg(laneRow, width, head), text);
  open.onclick = () => openDetails(commit);
  row.append(open, more);
  row.oncontextmenu = event => { event.preventDefault(); rowMenu(commit, null, event.clientX, event.clientY); };
  return row;
}

function paint() {
  if (!host?.isConnected) return;
  const box = el('div', 'cg');
  box.append(toolbar());
  const status = el('p', 'gov-muted cg-status');
  status.setAttribute('role', 'status');
  box.append(status);
  if (!state.cwd) { status.textContent = '저장소를 고르면 커밋 기록을 보여 줍니다.'; host.replaceChildren(box); return; }
  if (state.error) { status.textContent = state.error; status.dataset.error = 'true'; host.replaceChildren(box); return; }
  if (!state.data) { status.textContent = state.loading ? '커밋 기록을 읽는 중…' : ''; host.replaceChildren(box); return; }
  const { commits } = state.data;
  status.textContent = (state.loading ? '다시 읽는 중… · ' : '') + '커밋 ' + commits.length + '개' +
    (state.data.truncated ? ' (최근 200개만)' : '') + (Object.values(state.filters).some(Boolean) ? ' · 필터 적용' : '');
  if (!commits.length) { box.append(el('p', 'gov-muted', '조건에 맞는 커밋이 없습니다.')); host.replaceChildren(box); return; }
  const list = el('div', 'cg-list');
  list.setAttribute('role', 'table');
  list.setAttribute('aria-label', '커밋 기록');
  const width = state.lanes.width;
  list.style.setProperty('--cg-lanes', String(width));
  commits.forEach((commit, index) => list.append(commitRow(commit, state.lanes.rows[index], width)));
  list.onkeydown = event => {
    const rows = [...list.querySelectorAll('.cg-row')];
    const at = rows.indexOf(document.activeElement?.closest('.cg-row'));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.querySelector('.cg-open').focus();
    } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const commit = commits[at];
      if (commit) rowMenu(commit, rows[at].querySelector('.cg-more'));
    }
  };
  box.append(list);
  host.replaceChildren(box);
  applySearch();
}

function applySearch() {
  if (!host?.isConnected || !state.data) return;
  const rows = [...host.querySelectorAll('.cg-row')];
  const query = state.search.trim();
  let hits = 0;
  rows.forEach((row, index) => {
    const hit = !!query && matchCommit(state.data.commits[index], query);
    if (hit) hits++;
    if (!query) delete row.dataset.match; else row.dataset.match = String(hit);
  });
  const status = host.querySelector('.cg-status');
  if (status) {
    status.querySelector('.cg-hits')?.remove();
    if (query) status.append(el('span', 'cg-hits', ' · 찾기 ' + hits + '개'));
  }
}

function jumpToMatch(step) {
  const rows = [...(host?.querySelectorAll('.cg-row[data-match="true"]') ?? [])];
  if (!rows.length) return;
  const current = rows.indexOf(document.activeElement?.closest('.cg-row'));
  const next = rows[(current + step + rows.length) % rows.length];
  next.querySelector('.cg-open').focus();
  next.scrollIntoView({ block: 'nearest' });
}

function openDetails(commit) {
  try { showCommitDetails(state.data?.root ?? state.cwd, commit.hash); }
  catch (error) { report(error); }
}

// G4-8(레인 A #39)이 비교 범위 진입점을 내놓으면 그쪽을 쓴다: hermitReviewScope.compareWith({ kind:'commit', from, to:'worktree', cwd }).
async function compareWith(commit) {
  const cwd = state.data?.root ?? state.cwd;
  const scope = window.hermitReviewScope;
  if (typeof scope?.compareWith === 'function') {
    // 그 저장소에 열린 패인이 없으면 false를 돌려준다. 그때는 아래 diff 대화상자로 보여 준다.
    try { if (await scope.compareWith({ kind: 'commit', from: commit.hash, to: 'worktree', cwd }) !== false) return; }
    catch (error) { report(error); return; }
  }
  const content = toolDialog('이 커밋과 비교 · ' + short(commit.hash));
  content.classList.add('cg-compare');
  const head = el('p', 'tool-muted', short(commit.hash) + ' ' + commit.subject + ' ↔ 작업 트리');
  const stat = el('pre', 'cg-compare-stat', '비교하는 중…');
  const patch = el('pre', 'cg-compare-patch');
  content.append(head, stat, patch);
  try {
    const result = await api.gitGraphCompare(cwd, commit.hash);
    stat.textContent = result.stat.trim() || '차이가 없습니다.';
    patch.textContent = result.patch + (result.truncated ? '\n… (너무 길어 앞부분만 보여 줍니다)' : '');
  } catch (error) { stat.textContent = ipcMessage(error); stat.className = 'tool-error'; }
}

function createBranch(commit) {
  const cwd = state.data?.root ?? state.cwd;
  const content = toolDialog('이 커밋부터 브랜치 만들기');
  const form = el('form', 'tool-form cg-branch-form');
  content.append(el('p', 'tool-muted', short(commit.hash) + ' ' + commit.subject), form);
  const label = el('label', '', '새 브랜치 이름');
  const input = el('input');
  input.required = true;
  input.maxLength = 250;
  input.placeholder = 'feature/from-' + short(commit.hash);
  input.id = 'cg-branch-name';
  label.append(input);
  const note = el('p', 'tool-muted', '브랜치만 만들고 체크아웃하지 않습니다.');
  const feedback = el('p');
  feedback.setAttribute('role', 'status');
  const create = el('button', 'primary', '만들기');
  create.type = 'submit';
  create.id = 'cg-branch-create';
  form.append(label, note, create, feedback);
  form.onsubmit = async event => {
    event.preventDefault();
    create.disabled = true;
    feedback.className = '';
    try {
      const result = await api.gitGraphBranch(cwd, input.value, commit.hash);
      toolsDialog.close();
      toast('브랜치 ' + result.branch + '을(를) ' + short(result.hash) + '에서 만들었습니다.', { kind: 'info', timeout: 4000 });
      load(state.cwd, true);
    } catch (error) {
      feedback.textContent = ipcMessage(error);
      feedback.className = 'tool-error';
      create.disabled = false;
    }
  };
  requestAnimationFrame(() => input.focus());
}

async function applyCommit(commit, kind) {
  const cwd = state.data?.root ?? state.cwd;
  const pick = kind === 'cherry-pick';
  const ok = await confirmAction({
    title: pick ? '이 커밋을 현재 브랜치에 cherry-pick할까요?' : '이 커밋을 되돌리는(revert) 커밋을 만들까요?',
    target: cwd + '\n' + (state.data?.branch || '분리된 HEAD') + ' ← ' + short(commit.hash) + ' ' + commit.subject,
    result: (pick ? 'git cherry-pick ' : 'git revert --no-edit ') + short(commit.hash) + '을 실행해 새 커밋을 만듭니다. ' +
      '커밋하지 않은 변경이 있으면 실행하지 않고, 충돌이 나면 바로 취소(--abort)해 원래대로 둡니다.',
    confirmLabel: pick ? 'cherry-pick' : 'revert'
  });
  if (!ok) return;
  try {
    const result = await api.gitGraphApply(cwd, commit.hash, kind);
    if (result.ok) toast(kind + ' 완료: ' + result.head + ' ' + result.subject, { kind: 'info', timeout: 5000 });
    else toast(result.message, { kind: 'warn', timeout: 8000 });
  } catch (error) { report(error); }
  load(state.cwd, true);
  try { refreshGit?.(true); } catch { /* 변경 패널이 없으면 넘어간다 */ }
}

function rowMenu(commit, anchor, x, y) {
  const rect = anchor?.getBoundingClientRect();
  const merge = commit.parents.length > 1;
  const entries = [
    ['커밋 상세', () => openDetails(commit)],
    ['해시 복사', () => navigator.clipboard.writeText(commit.hash).then(() => toast('해시를 복사했습니다.', { kind: 'info', timeout: 2000 }), report)],
    null,
    ['이 커밋과 비교', () => compareWith(commit)],
    ['이 커밋부터 브랜치 만들기…', () => createBranch(commit)],
    null,
    [merge ? 'cherry-pick… (병합 커밋 제외)' : 'cherry-pick…', () => applyCommit(commit, 'cherry-pick'), merge || commit.hash === state.data?.head],
    [merge ? 'revert… (병합 커밋 제외)' : 'revert…', () => applyCommit(commit, 'revert'), merge]
  ];
  showContextMenu(entries, x ?? rect?.left ?? 0, y ?? rect?.bottom ?? 0, '커밋 ' + short(commit.hash));
}

registerOverviewSection({
  id: 'graph', title: '커밋 기록', order: 40,
  render(container, context) {
    host = container;
    if (context.cwd !== state.cwd) { state.data = null; state.lanes = null; load(context.cwd); }
    paint();
  },
  refresh(force) { if (force && state.cwd) load(state.cwd, true); }
});

window.hermitCommitGraph = {
  get state() { return state; },
  load: (cwd, force) => load(cwd ?? state.cwd, force === true),
  setFilters(filters = {}) { Object.assign(state.filters, filters); return load(state.cwd, true); },
  setSearch(text) { state.search = String(text ?? ''); paint(); },
  menu: (hash, x = 100, y = 100) => { const commit = state.data?.commits.find(item => item.hash.startsWith(hash)); if (commit) rowMenu(commit, null, x, y); return !!commit; },
  compareWith: hash => { const commit = state.data?.commits.find(item => item.hash.startsWith(hash)); return commit ? compareWith(commit) : null; },
  createBranch: hash => { const commit = state.data?.commits.find(item => item.hash.startsWith(hash)); if (commit) createBranch(commit); },
  apply: (hash, kind) => { const commit = state.data?.commits.find(item => item.hash.startsWith(hash)); return commit ? applyCommit(commit, kind) : null; }
};
