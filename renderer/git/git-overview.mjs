// Git 개요 탭(고도화 §6.2, T-D14): 작업 영역 콘텐츠 탭, 창마다 하나.
// 섹션 순서: 계정과 신원(G3) → 잔디(G1) → 워크트리(G2) → 최근 커밋과 그래프(G5).
// 여는 곳: 상태바 Git 메뉴의 'Git 개요'·계정 줄, 팔레트 "Git: 개요", prefix 사용자의 g o.
// 대상 저장소는 현재 패인의 저장소가 기본이고, 위의 선택 상자로 열린 공간의 저장소를 고른다.
// 외부 문자열(경로, 이메일, 계정, 커밋 제목)은 textContent로만 넣는다.
/* global attachWorkAreaTab, activateWorkAreaTab, workAreaFor, panelTree, reviewCwd, actionTask, currentPane, terminalItems, tasks,
   newShellTab, toast, report, showCommitDetails */
import { renderHeatmap, countsFromCommits } from './activity-heatmap.mjs';
import { loadIdentityPrefs, expectedEmailFor, setExpectedEmail } from './identity-prefs.mjs';

const api = window.workbench;
let tab = null;
const view = { cwd: '', root: '', activitySource: 'local', identity: null, activity: null, github: null, renderToken: 0 };
// 다른 단위(G2 워크트리 표, G5 그래프)가 자기 섹션을 더한다: { id, title, order, render(container, context) }
const extraSections = [];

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
const tabOpen = () => !!tab?.workArea && panelTree.contains(tab.host);
const baseName = folder => String(folder ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
const sameFolder = (first, second) => String(first ?? '').replace(/[\\/]+$/, '').toLowerCase() === String(second ?? '').replace(/[\\/]+$/, '').toLowerCase();

function defaultCwd() {
  return (typeof reviewCwd === 'function' && reviewCwd()) || actionTask?.()?.cwd || currentPane?.()?.cwd || '';
}

// 열린 공간의 폴더(먼저)와 최근 작업 폴더. 잔디 대상과 저장소 선택 상자에 쓴다.
export function candidateFolders() {
  const out = [];
  const add = folder => { if (typeof folder === 'string' && folder && !out.some(item => sameFolder(item, folder))) out.push(folder); };
  if (view.cwd) add(view.cwd);
  try { for (const item of terminalItems()) add(item.pane?.promptDirectory || item.cwd); } catch { /* 목록이 아직 없으면 건너뜀 */ }
  try {
    for (const task of [...tasks].sort((first, second) => (second.activeAt ?? second.createdAt ?? 0) - (first.activeAt ?? first.createdAt ?? 0))) add(task.cwd);
  } catch { /* 작업이 없으면 건너뜀 */ }
  return out.slice(0, 90);
}

function section(id, title, ...actions) {
  const box = el('section', 'gov-section');
  box.dataset.section = id;
  const head = el('header', 'gov-section-head');
  head.append(el('h3', '', title), ...actions);
  const body = el('div', 'gov-section-body');
  box.append(head, body);
  return { box, body };
}

// ── G3 계정과 신원 ─────────────────────────────────────────────
function identityRows(identity) {
  const rows = [];
  const gh = identity.gh ?? {};
  rows.push(['GitHub CLI', !gh.installed ? '설치되지 않음' : gh.loggedIn
    ? [gh.account, gh.protocol, gh.scopes ? '범위 ' + (gh.scopes.join(', ') || '없음') : ''].filter(Boolean).join(' · ') : '로그인하지 않음']);
  const cred = identity.credential ?? {};
  rows.push(['자격 증명 도우미', [(cred.helpers ?? []).join(', ') || '설정 없음', cred.gcmInstalled ? 'Git Credential Manager ' + (cred.gcmVersion ?? '') : 'GCM 없음'].join(' · ')]);
  const remote = identity.remote;
  const via = { gh: 'gh 계정 ' + (identity.remoteAccount ?? ''), gcm: 'Git Credential Manager에 저장된 계정', 'ssh-key': 'SSH 키의 계정([SSH 확인])', unknown: '확인할 수 없음' }[identity.remoteVia] ?? '';
  rows.push(['원격 origin', remote ? [remote.host ?? '로컬 경로', remote.protocol, remote.owner && remote.repo ? remote.owner + '/' + remote.repo : '', via].filter(Boolean).join(' · ') : '없음']);
  const commit = identity.commit ?? {};
  rows.push(['커밋 신원', [commit.name ?? '이름 없음', commit.email ?? '이메일 없음'].join(' · ') +
    (commit.emailScope ? ' (' + commit.emailScope + (commit.emailOrigin ? ': ' + commit.emailOrigin : '') + ')' : '')]);
  const ssh = identity.ssh;
  rows.push(['SSH', ssh ? (ssh.ok ? '확인됨 · ' + ssh.account + ' @ ' + ssh.host : '실패 · ' + (ssh.reason ?? '')) : '확인하지 않음 (네트워크를 쓰므로 버튼을 눌러야 확인합니다)']);
  return rows;
}

function renderIdentity(body, identity) {
  body.replaceChildren();
  if (!identity) { body.append(el('p', 'gov-muted', '신원을 확인하는 중…')); return; }
  if (!identity.repository) { body.append(el('p', 'gov-muted', 'Git 저장소가 아닙니다.')); return; }
  const table = el('dl', 'gov-identity');
  for (const [label, value] of identityRows(identity)) {
    const term = el('dt', '', label);
    const detail = el('dd', '', value);
    table.append(term, detail);
  }
  body.append(table);
  if (identity.warnings?.length) {
    const list = el('ul', 'gov-warnings');
    for (const warning of identity.warnings) {
      const item = el('li', 'gov-warning');
      const mark = el('span', 'gov-warning-icon');
      window.setPanelIcon?.(mark, 'alert');
      item.append(mark, el('span', '', warning.text));
      list.append(item);
    }
    body.append(list);
  }
  // 저장소별 기대 이메일(T-D17): 비어 있으면 검사하지 않는다.
  const expected = el('input', 'gov-input');
  expected.type = 'email';
  expected.placeholder = '비워 두면 검사하지 않음';
  expected.value = expectedEmailFor(identity.root);
  expected.setAttribute('aria-label', '이 저장소의 기대 이메일');
  expected.onchange = () => {
    try { setExpectedEmail(identity.root, expected.value); refreshIdentity(false); }
    catch (error) { toast(error.message, { kind: 'warn' }); expected.value = expectedEmailFor(identity.root); }
  };
  const line = el('label', 'gov-field');
  line.append(el('span', '', '기대 이메일'), expected);
  const actions = el('div', 'gov-actions');
  if (identity.gh && identity.gh.installed && !identity.gh.loggedIn) {
    actions.append(btn('로그인 (새 터미널에서 gh auth login)', () => loginInTerminal(identity.root)));
  }
  if (identity.remote?.protocol === 'ssh' || identity.ssh) {
    const check = btn('SSH 확인', async () => {
      check.disabled = true;
      check.textContent = 'SSH 확인 중…';
      try { view.identity = { ...view.identity, ssh: await api.gitSshCheck(identity.root, identity.remote?.host || 'github.com') }; }
      catch (error) { report(error); }
      renderIdentity(body, view.identity);
    });
    actions.append(check);
  } else {
    actions.append(btn('SSH 확인', async () => {
      try { view.identity = { ...view.identity, ssh: await api.gitSshCheck(identity.root, 'github.com') }; }
      catch (error) { report(error); }
      renderIdentity(body, view.identity);
    }));
  }
  body.append(line, actions);
}

// 로그인은 사용자가 새 터미널에서 직접 한다. 자격 증명은 Hermit이 저장하지도 입력하지도 않는다.
async function loginInTerminal(cwd) {
  try {
    const pane = await newShellTab(cwd);
    if (!pane?.running) throw new Error('PowerShell을 시작하지 못했습니다.');
    await api.input(pane.id, 'gh auth login\r');
    toast('새 터미널에서 gh auth login을 진행하세요. 끝나면 Git 개요에서 새로 고침을 누르세요.', { kind: 'info', timeout: 6000 });
  } catch (error) { report(error); }
}

async function refreshIdentity(force) {
  if (!view.cwd || !api.gitIdentity) return;
  const cwd = view.cwd;
  const prefsRoot = view.root || cwd;
  try {
    const value = await api.gitIdentity(cwd, { refresh: force, expected: expectedEmailFor(prefsRoot) });
    if (cwd !== view.cwd) return;
    view.identity = value;
    if (value?.root) view.root = value.root;
    // 처음에는 루트를 몰라 기대 이메일을 못 넘겼을 수 있다. 루트가 다르면 한 번 더 경고를 계산한다.
    if (value?.root && !sameFolder(value.root, prefsRoot) && expectedEmailFor(value.root)) {
      view.identity = await api.gitIdentity(cwd, { expected: expectedEmailFor(value.root) });
    }
  } catch (error) { view.identity = { repository: false, error: error.message }; }
  const body = tab?.host.querySelector('[data-section="identity"] .gov-section-body');
  if (body) renderIdentity(body, view.identity);
}

// ── G1 잔디 ───────────────────────────────────────────────────
async function loadActivity(force = false) {
  const prefs = loadIdentityPrefs();
  if (view.activitySource === 'github') {
    view.github = await api.gitActivity({ source: 'github', refresh: force }).catch(error => ({ available: false, reason: error.message }));
    return;
  }
  view.activity = await api.gitActivity({ source: 'local', folders: candidateFolders(), emails: prefs.emails, refresh: force })
    .catch(error => ({ error: error.message, commits: [] }));
}

function renderActivity(body) {
  body.replaceChildren();
  const switcher = el('div', 'segmented gov-source');
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', '잔디 출처');
  const ghReady = view.identity?.gh?.loggedIn === true;
  for (const [value, label] of [['local', '로컬'], ['github', 'GitHub']]) {
    const option = btn(label, () => {
      if (view.activitySource === value) return;
      view.activitySource = value;
      localStorage.setItem('hermit-git-activity-source', value);
      paintActivity(false);
    }, '');
    option.dataset.value = value;
    option.setAttribute('aria-pressed', String(view.activitySource === value));
    if (value === 'github' && !ghReady) {
      option.disabled = true;
      option.title = view.identity?.gh?.installed === false ? 'GitHub CLI(gh)가 없어 쓸 수 없습니다.' : 'gh에 로그인하지 않아 쓸 수 없습니다.';
    }
    switcher.append(option);
  }
  const head = el('div', 'gov-activity-head');
  head.append(switcher);
  if (!ghReady) head.append(el('small', 'gov-muted gov-github-reason', view.identity?.gh?.installed === false ? 'GitHub: gh가 없습니다' : 'GitHub: gh 로그인 필요'));
  body.append(head);
  const map = el('div', 'heatmap');
  if (view.activitySource === 'github') {
    const data = view.github;
    if (!data) map.append(el('p', 'gov-muted', 'GitHub 기여 기록을 가져오는 중…'));
    else if (!data.available) map.append(el('p', 'gov-muted', data.reason ?? 'GitHub 기여 기록을 쓸 수 없습니다.'));
    else renderHeatmap(map, { counts: data.days, byRepo: {}, commits: [] }, { source: 'github' });
    body.append(map, el('p', 'gov-note', '비공개 저장소 기여는 GitHub 프로필 설정에 따라 포함될 수도 있습니다.'));
    return;
  }
  const data = view.activity;
  if (!data) { map.append(el('p', 'gov-muted', '저장소의 커밋을 세는 중…')); body.append(map); return; }
  const { counts, byRepo } = countsFromCommits(data.commits);
  renderHeatmap(map, { counts, byRepo, commits: data.commits }, {
    source: 'local',
    onCommit: commit => showCommitDetails(commit.repo, commit.sha)
  });
  const note = el('p', 'gov-note', '저장소 ' + (data.repos?.length ?? 0) + '개 · 신원 ' + (data.identities ?? 0) + '개 · ' +
    (data.cachedRepos ? '캐시 ' + data.cachedRepos + '개 · ' : '') + (data.elapsedMs ?? 0) + 'ms · 네트워크를 쓰지 않음');
  note.title = (data.repos ?? []).join('\n');
  body.append(map, note);
  if (data.errors?.length) body.append(el('p', 'gov-muted', '읽지 못한 저장소 ' + data.errors.length + '개'));
  if (!loadIdentityPrefs().emails.length) body.append(el('p', 'gov-muted', '내 이메일 목록이 비어 있어 저장소마다 user.email만 셉니다(설정 > 작업공간 > Git 계정과 신원).'));
}

async function paintActivity(force) {
  const body = tab?.host.querySelector('[data-section="activity"] .gov-section-body');
  if (body) renderActivity(body);
  const token = ++view.renderToken;
  await loadActivity(force);
  if (token !== view.renderToken) return;
  const fresh = tab?.host.querySelector('[data-section="activity"] .gov-section-body');
  if (fresh) renderActivity(fresh);
}

// ── 탭 ───────────────────────────────────────────────────────
function repoPicker() {
  const select = el('select', 'gov-repo');
  select.setAttribute('aria-label', '대상 저장소');
  for (const folder of candidateFolders().slice(0, 30)) select.append(new Option(baseName(folder) + ' — ' + folder, folder));
  select.value = view.cwd;
  select.onchange = () => setTarget(select.value);
  return select;
}

function render() {
  if (!tabOpen()) return;
  const host = tab.host;
  const top = el('header', 'gov-top');
  const title = el('h2', '', 'Git 개요');
  const refresh = btn('새로 고침', () => refreshAll(true));
  refresh.classList.add('gov-refresh');
  top.append(title, repoPicker(), refresh);
  const inner = el('div', 'gov-inner');
  inner.append(top);
  const identity = section('identity', '계정과 신원');
  const activity = section('activity', '잔디');
  inner.append(identity.box, activity.box);
  renderIdentity(identity.body, view.identity);
  renderActivity(activity.body);
  const context = { cwd: view.cwd, root: view.root, identity: view.identity, el, btn };
  for (const extra of [...extraSections].sort((first, second) => first.order - second.order)) {
    const part = section(extra.id, extra.title);
    inner.append(part.box);
    try { extra.render(part.body, context); }
    catch (error) { part.body.replaceChildren(el('p', 'gov-muted', error.message)); }
  }
  host.replaceChildren(inner);
}

function setTarget(cwd) {
  view.cwd = cwd || '';
  view.root = '';
  view.identity = null;
  render();
  refreshAll(false);
}

async function refreshAll(force) {
  await refreshIdentity(force);
  // GitHub 전환 가능 여부가 신원 확인 뒤에 정해진다.
  const body = tab?.host.querySelector('[data-section="activity"] .gov-section-body');
  if (body) renderActivity(body);
  paintActivity(force);
  for (const extra of extraSections) extra.refresh?.(force);
  document.dispatchEvent(new CustomEvent('hermit-git-overview-refresh', { detail: { cwd: view.cwd, root: view.root, force } }));
}

// section: 열고 나서 그 섹션으로 스크롤(팔레트 "Git: 워크트리" → 'worktrees')
function reveal(section) {
  if (!section) return;
  requestAnimationFrame(() => tab?.host.querySelector('[data-section="' + CSS.escape(section) + '"]')?.scrollIntoView({ block: 'start' }));
}

export function openGitOverview({ cwd, area = workAreaFor(), section } = {}) {
  const target = cwd || defaultCwd() || view.cwd;
  if (tabOpen()) {
    activateWorkAreaTab(tab);
    if (target && !sameFolder(target, view.cwd)) setTarget(target);
    reveal(section);
    return tab;
  }
  view.activitySource = localStorage.getItem('hermit-git-activity-source') === 'github' ? 'github' : 'local';
  const host = el('section', 'work-document git-overview');
  host.setAttribute('aria-label', 'Git 개요');
  tab = { name: 'Git 개요', icon: 'git-graph', host, gitOverview: true };
  tab.onClose = () => { tab = null; };
  attachWorkAreaTab(tab, area, true);
  activateWorkAreaTab(tab);
  setTarget(target);
  reveal(section);
  return tab;
}

export function registerOverviewSection(part) {
  if (!part?.id || typeof part.render !== 'function') throw new Error('섹션 정보가 올바르지 않습니다.');
  const index = extraSections.findIndex(item => item.id === part.id);
  if (index >= 0) extraSections.splice(index, 1, part); else extraSections.push(part);
  if (tabOpen()) render();
}

document.addEventListener('hermit-git-identity-prefs', () => { if (tabOpen()) refreshIdentity(false).then(() => paintActivity(false)); });

window.openGitOverview = openGitOverview;
window.hermitGitOverview = {
  open: openGitOverview,
  registerSection: registerOverviewSection,
  get state() { return { cwd: view.cwd, root: view.root, identity: view.identity, activity: view.activity, github: view.github, source: view.activitySource }; },
  refresh: force => refreshAll(force === true),
  render: () => render(),
  isOpen: tabOpen
};
