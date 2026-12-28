// 커밋 상자: 스테이지, AI 커밋 메시지, 커밋, 푸시, PR 만들기(변경 검토 패널 아래).
// renderer/workspace에서 옮겼다. 기존 전역 스크립트의 함수(byId, api, refreshGit, confirmAction 등)를 그대로 쓰고,
// 바깥에서 부르는 함수만 window로 내보낸다. 상태(commitState)는 이 모듈 안에만 두고 읽기 함수로 알려 준다.
const commitDrafts = new Map();
// 커밋 메시지 칸을 펼친 저장소. 요청할 때만 펼치고, 접었다 열거나 작업을 바꿔도 초안(commitDrafts)은 남는다.
const composeOpen = new Set();
let commitState = null;
let commitBusy = false;

function setCommitStatus(message, error = false) {
  byId('commit-status').textContent = message ?? '';
  byId('commit-status').dataset.error = String(!!error);
}

function updateCommitButtons() {
  const snapshot = commitState?.snapshot;
  const staged = snapshot?.files.some(file => file.kind === 'staged');
  const unstaged = snapshot?.files.some(file => file.kind !== 'staged');
  const branch = snapshot?.branch && snapshot.branch !== '(detached)';
  const open = !!commitState && composeOpen.has(commitState.cwd);
  byId('commit-compose').hidden = !open;
  const toggle = byId('commit-compose-toggle');
  toggle.hidden = !open && !staged && !byId('commit-message').value.trim();
  toggle.setAttribute('aria-expanded', String(open));
  toggle.title = toggle.ariaLabel = open ? '커밋 메시지 접기' : '커밋 메시지 펼치기';
  setPanelIcon(toggle, open ? 'chevron-down' : 'chevron-up');
  byId('stage-all').disabled = commitBusy || !unstaged;
  byId('ai-commit-message').disabled = commitBusy || !staged;
  byId('commit-button').disabled = commitBusy || !staged || !byId('commit-message').value.trim();
  byId('push-button').disabled = commitBusy || !branch || (!!snapshot.upstream && !snapshot.ahead);
  byId('pr-button').disabled = commitBusy || !branch || !snapshot.upstream;
  // One main action, picked like Orca: commit what is staged, else publish/push, else open a PR.
  const action = commitPrimaryAction();
  const primary = byId('commit-primary');
  primary.dataset.action = action.kind;
  primary.disabled = action.disabled;
  primary.title = [snapshot?.branch, action.title].filter(Boolean).join(' · ');
  primary.setAttribute('aria-description', primary.title);
  byId('commit-primary-label').textContent = action.label;
  setPanelIcon(primary.querySelector('.commit-primary-icon'), commitBusy ? 'loader' : action.icon);
  primary.classList.toggle('busy', commitBusy);
  byId('commit-more').disabled = commitBusy;
}

// 이 저장소에 연결된 PR(작업의 PR 확인 결과). 확인되지 않았으면 null.
function linkedPullRequest() {
  const task = window.actionTask?.();
  if (!task || !commitState) return null;
  const same = (a, b) => String(a ?? '').replace(/[\\/]+$/, '').toLowerCase() === String(b ?? '').replace(/[\\/]+$/, '').toLowerCase();
  return same(task.cwd, commitState.cwd) ? window.runtime?.(task)?.pullRequest ?? null : null;
}

// 주 단추 하나: 스테이지 0이면 모두 스테이지 → 스테이지가 있으면 메시지 작성·커밋 → 게시·푸시 → PR 열기·만들기.
// 앞 동작이 우선이면 뒤 동작은 ▾ 메뉴에서 연다.
function commitPrimaryAction() {
  const snapshot = commitState?.snapshot;
  const stagedCount = snapshot?.files.filter(file => file.kind === 'staged').length ?? 0;
  const unstagedCount = snapshot?.files.filter(file => file.kind !== 'staged').length ?? 0;
  const message = byId('commit-message').value.trim();
  if (stagedCount && !composeOpen.has(commitState.cwd)) return { kind: 'compose', label: '스테이지 ' + stagedCount + ' · 커밋 메시지 작성', icon: 'chevron-up',
    disabled: commitBusy, title: '커밋 메시지 칸을 펼칩니다' };
  if (stagedCount || !snapshot) return { kind: 'commit', label: '커밋', icon: 'check', disabled: byId('commit-button').disabled,
    title: !stagedCount ? '스테이지한 변경이 없습니다' : !message ? '커밋 메시지를 입력하세요' : '스테이지한 변경을 커밋 (Ctrl+Enter)' };
  if (unstagedCount) return { kind: 'stage', label: '스테이지 0 · 모두 스테이지', icon: 'plus-square', disabled: byId('stage-all').disabled,
    title: '변경 ' + unstagedCount + '개를 모두 스테이지합니다' };
  if (!byId('push-button').disabled) return snapshot.upstream
    ? { kind: 'push', label: '푸시 ' + snapshot.ahead, icon: 'arrow-up', disabled: false, title: snapshot.branch + ' → ' + snapshot.upstream }
    : { kind: 'push', label: '브랜치 게시', icon: 'upload', disabled: false, title: snapshot.branch + '을 원격에 올립니다' };
  const pr = linkedPullRequest();
  if (pr && !commitBusy) return { kind: 'pr-open', label: 'PR #' + pr.number + ' 열기', icon: 'pull-request', disabled: false, title: pr.title ?? '' };
  if (!byId('pr-button').disabled) return { kind: 'pr', label: 'PR 만들기', icon: 'pull-request', disabled: false, title: 'GitHub Pull Request 만들기' };
  return { kind: 'commit', label: '커밋', icon: 'check', disabled: true, title: '커밋할 변경이 없습니다' };
}

function setCompose(open, focus = false) {
  const cwd = commitState?.cwd;
  if (!cwd) return;
  if (open) composeOpen.add(cwd); else composeOpen.delete(cwd);
  updateCommitButtons();
  if (open && focus) byId('commit-message').focus();
}

// The commit menu (▾): every git action, each with its icon and whether it can run now.
const commitMenu = document.createElement('div');
commitMenu.popover = 'auto';
commitMenu.className = 'record-menu commit-menu';
commitMenu.setAttribute('role', 'menu');
document.body.append(commitMenu);
function showCommitMenu(trigger) {
  const pushable = !byId('push-button').disabled;
  const entries = [
    ['chevron-up', composeOpen.has(commitState?.cwd) ? '커밋 메시지 접기' : '커밋 메시지 작성', !commitState, () => setCompose(!composeOpen.has(commitState.cwd), true)],
    ['check', '커밋', byId('commit-button').disabled, () => commitNow()],
    ['upload', '커밋 후 푸시', byId('commit-button').disabled, () => commitNow(true)],
    null,
    ['arrow-up', commitState?.snapshot.upstream ? '푸시' : '브랜치 게시', !pushable, () => byId('push-button').click()],
    linkedPullRequest() ? ['pull-request', 'PR #' + linkedPullRequest().number + ' 열기', false, () => openLinkedPullRequest()] : undefined,
    ['pull-request', 'PR 만들기', byId('pr-button').disabled, () => byId('pr-button').click()],
    null,
    ['plus-square', '변경을 모두 스테이지', byId('stage-all').disabled, () => byId('stage-all').click()],
    ['sparkles', 'AI로 커밋 메시지 쓰기', byId('ai-commit-message').disabled, () => { setCompose(true); byId('ai-commit-message').click(); }]
  ];
  commitMenu.replaceChildren(...entries.filter(entry => entry !== undefined).map(entry => {
    if (!entry) return document.createElement('hr');
    const [icon, label, disabled, run] = entry;
    const item = button('', () => { commitMenu.hidePopover(); run(); });
    item.setAttribute('role', 'menuitem');
    const mark = document.createElement('span');
    setPanelIcon(mark, icon);
    const text = document.createElement('span');
    text.textContent = label;
    item.append(mark, text);
    item.disabled = disabled;
    return item;
  }));
  const rect = trigger.getBoundingClientRect();
  commitMenu.style.left = Math.max(4, Math.min(rect.right - 240, innerWidth - 248)) + 'px';
  commitMenu.style.top = Math.max(4, rect.top - 8 - entries.length * 31) + 'px';
  commitMenu.showPopover();
  commitMenu.querySelector('button:not(:disabled)')?.focus();
}

function renderCommitBox(cwd, snapshot) {
  const box = byId('commit-box');
  box.hidden = !snapshot.root;
  if (commitState?.cwd !== cwd) {
    if (commitState) commitDrafts.set(commitState.cwd, byId('commit-message').value);
    byId('commit-message').value = commitDrafts.get(cwd) ?? '';
    setCommitStatus('');
  }
  commitState = { cwd, snapshot };
  if (!snapshot.root) return;
  const staged = snapshot.files.filter(file => file.kind === 'staged').length;
  const sync = !snapshot.branch || snapshot.branch === '(detached)' ? '브랜치 없음(detached)'
    : !snapshot.upstream ? '원격에 없는 브랜치'
    : [snapshot.ahead ? '↑' + snapshot.ahead : '', snapshot.behind ? '↓' + snapshot.behind : ''].filter(Boolean).join(' ') || '원격과 같음';
  // Branch · remote state · staged count, each with its icon (Orca's source control header).
  const piece = (icon, text, className) => {
    const span = document.createElement('span');
    if (className) span.className = className;
    const mark = document.createElement('span');
    setPanelIcon(mark, icon);
    span.append(mark, document.createTextNode(text));
    return span;
  };
  // 브랜치 이름은 변경 머리줄과 상태바에 있으므로 여기서는 되풀이하지 않는다(분리된 HEAD만 경고).
  const detached = !snapshot.branch || snapshot.branch === '(detached)';
  const remote = detached ? piece('alert', 'detached', 'commit-sync-warn')
    : !snapshot.upstream ? piece('cloud-off', '원격 없음')
    : snapshot.ahead || snapshot.behind
      ? piece(snapshot.ahead ? 'arrow-up' : 'arrow-down', [snapshot.ahead ? '↑' + snapshot.ahead : '', snapshot.behind ? '↓' + snapshot.behind : ''].filter(Boolean).join(' '))
      : piece('cloud-check', '최신');
  byId('commit-sync').replaceChildren(remote, piece('check', '스테이지 ' + staged));
  byId('commit-sync').title = (snapshot.upstream ? snapshot.branch + ' → ' + snapshot.upstream : snapshot.branch) + ' · ' + sync;
  updateCommitButtons();
  renderCommitChecks();
  refreshCommitIdentity();
  refreshCommitSecrets();
  refreshCommitSession();
}

async function runGitAction(cwd, action, done, step) {
  if (commitBusy) return;
  if (!cwd || cwd !== window.reviewCwd?.() || cwd !== commitState?.cwd) {
    window.toast('검토 대상이 바뀌었습니다. 폴더를 다시 확인하세요.', { kind: 'warn' });
    return;
  }
  commitBusy = true;
  updateCommitButtons();
  try {
    const result = await action();
    done?.(result);
  } catch (error) {
    if (commitState?.cwd === cwd) setCommitStatus((step ? step + ' 실패 · ' : '') + ipcMessage(error), true);
  } finally {
    commitBusy = false;
    if (commitState?.cwd === cwd) updateCommitButtons();
    await refreshGit(true);
  }
}

byId('commit-message').oninput = updateCommitButtons;
byId('commit-message').onkeydown = event => {
  if (event.key === 'Enter' && event.ctrlKey && !byId('commit-button').disabled) {
    event.preventDefault();
    byId('commit-box').requestSubmit();
  }
};
byId('stage-all').onclick = () => {
  const cwd = commitState?.cwd;
  if (cwd) runGitAction(cwd, () => api.gitStageAll(cwd), () => setCommitStatus('모든 변경을 스테이지했습니다.'));
};
byId('ai-commit-message').onclick = () => {
  const cwd = commitState?.cwd;
  if (!cwd) return;
  const provider = actionTask()?.provider ?? 'codex';
  setCommitStatus((provider === 'claude' ? 'Claude Code' : 'Codex') + '가 커밋 메시지를 쓰는 중… (최대 몇 분)');
  const ai = byId('ai-commit-message');
  ai.classList.add('generating');
  setPanelIcon(ai, 'loader');
  runGitAction(cwd, () => api.aiCommitMessage(cwd, provider), message => {
    if (commitState?.cwd === cwd) {
      byId('commit-message').value = message;
      setCommitStatus('AI가 쓴 메시지입니다. 확인하고 고친 뒤 커밋하세요.');
    } else commitDrafts.set(cwd, message);
  }).finally(() => {
    ai.classList.remove('generating');
    setPanelIcon(ai, 'sparkles');
  });
};
async function commitNow(thenPush = false) {
  const cwd = commitState?.cwd;
  const message = byId('commit-message').value;
  if (!cwd || !message.trim()) return;
  setCommitStatus('커밋하는 중…');
  let committed = false;
  await runGitAction(cwd, () => api.gitCommit(cwd, message), result => {
    committed = true;
    commitDrafts.delete(cwd);
    composeOpen.delete(cwd);
    if (commitState?.cwd === cwd) byId('commit-message').value = '';
    setCommitStatus('커밋했습니다: ' + result.hash + ' ' + result.subject);
  }, '커밋');
  if (thenPush && committed && commitState?.cwd === cwd && !byId('push-button').disabled) await pushChanges(true);
}
byId('commit-box').onsubmit = event => {
  event.preventDefault();
  commitNow();
};
byId('commit-primary').onclick = () => {
  const kind = byId('commit-primary').dataset.action;
  if (kind === 'push') byId('push-button').click();
  else if (kind === 'pr') byId('pr-button').click();
  else if (kind === 'pr-open') openLinkedPullRequest();
  else if (kind === 'stage') byId('stage-all').click();
  else if (kind === 'compose') setCompose(true, true);
  else commitNow();
};
byId('commit-compose-toggle').onclick = () => setCompose(!composeOpen.has(commitState?.cwd), true);
function openLinkedPullRequest() {
  const pr = linkedPullRequest();
  if (!pr) return;
  if (window.openPullRequestTab && commitState?.cwd) window.openPullRequestTab({ cwd: commitState.cwd, repository: pr.repository, number: pr.number, title: pr.title ?? '' });
  else api.githubOpen(pr.repository, pr.number).catch(report);
}
byId('commit-more').onclick = event => showCommitMenu(event.currentTarget);
byId('push-button').onclick = () => pushChanges(false);
async function pushChanges(afterCommit) {
  const cwd = commitState?.cwd;
  const branch = commitState?.snapshot.branch;
  if (!cwd) return;
  if (['main', 'master'].includes(branch)) {
    const { upstream, ahead } = commitState.snapshot;
    const accepted = await confirmAction({
      title: branch + ' 브랜치에 바로 푸시할까요?',
      target: cwd + '\n' + branch + ' → ' + (upstream || '새 원격 브랜치'),
      result: '리뷰 없이 기본 브랜치에 ' + (upstream ? '커밋 ' + ahead + '개를 올립니다.' : '브랜치를 게시합니다.'),
      confirmLabel: '푸시', danger: true
    });
    // 확인하는 사이 다른 작업으로 바뀌었으면 엉뚱한 저장소에 푸시하지 않는다.
    if (!accepted || commitState?.cwd !== cwd || commitState.snapshot.branch !== branch) return;
  }
  setCommitStatus('푸시하는 중…');
  await runGitAction(cwd, () => api.gitPush(cwd), result => { setCommitStatus(result.branch + ' → ' + result.upstream + ' 푸시했습니다.'); window.recheckPullRequests?.(); }, afterCommit ? '로컬 커밋 완료 · 원격 푸시' : '푸시');
}
byId('pr-button').onclick = () => {
  const cwd = commitState?.cwd;
  if (!cwd) return;
  setCommitStatus('PR 정보를 확인하는 중…');
  runGitAction(cwd, () => api.githubPrDraft(cwd), draft => {
    setCommitStatus('');
    if (draft.existing) {
      setCommitStatus('이 브랜치의 PR이 이미 있습니다: #' + draft.existing.number + ' ' + draft.existing.title);
      api.githubOpen(draft.repository, draft.existing.number).catch(report);
      return;
    }
    openPullRequestDialog(cwd, draft);
  });
};

function openPullRequestDialog(cwd, draft) {
  const dialog = byId('pr-dialog');
  byId('pr-target').textContent = draft.repository + ' · ' + draft.branch + ' → ' + draft.base +
    (draft.pushed ? '' : '\n푸시하지 않은 커밋이 ' + draft.ahead + '개 있습니다. 먼저 푸시하세요.');
  byId('pr-title').value = draft.title;
  byId('pr-body').value = draft.body;
  byId('pr-base').value = draft.base;
  byId('pr-draft').checked = false;
  byId('pr-error').hidden = true;
  byId('pr-create').disabled = false;
  // 에이전트로 다시 쓰기: 작업의 에이전트 CLI를 한 번 실행해 커밋·변경을 보고 제목과 본문을 쓴다.
  const rewrite = byId('pr-ai');
  rewrite.disabled = false;
  rewrite.textContent = '에이전트로 다시 쓰기';
  rewrite.onclick = async () => {
    const provider = actionTask()?.provider === 'codex' ? 'codex' : 'claude';
    rewrite.disabled = true;
    rewrite.textContent = agentName({ provider }) + '가 쓰는 중…';
    byId('pr-error').hidden = true;
    try {
      const written = await api.aiPullRequestDraft(cwd, provider, byId('pr-base').value.trim());
      if (!dialog.open) return;
      byId('pr-title').value = written.title;
      byId('pr-body').value = written.body;
    } catch (error) {
      byId('pr-error').textContent = ipcMessage(error);
      byId('pr-error').hidden = false;
    } finally {
      rewrite.disabled = false;
      rewrite.textContent = '에이전트로 다시 쓰기';
    }
  };
  const form = dialog.querySelector('form');
  form.onsubmit = async event => {
    if (event.submitter?.value !== 'create') return;
    event.preventDefault();
    byId('pr-create').disabled = true;
    byId('pr-error').hidden = true;
    try {
      const result = await api.githubPrCreate(cwd, {
        title: byId('pr-title').value, body: byId('pr-body').value,
        base: byId('pr-base').value.trim(), draft: byId('pr-draft').checked
      });
      dialog.close();
      setCommitStatus('PR을 만들었습니다' + (result.number ? ': #' + result.number : '') + (result.url ? '\n' + result.url : ''));
      if (result.number) api.githubOpen(result.repository, result.number).catch(report);
      if (byId('results-panel').dataset.review === 'github') refreshGitHub();
      window.recheckPullRequests?.(1000);
    } catch (error) {
      byId('pr-error').textContent = ipcMessage(error);
      byId('pr-error').hidden = false;
      byId('pr-create').disabled = false;
    }
  };
  dialog.showModal();
}


// G3: 커밋 전 신원 확인. 저장소별 기대 이메일(설정, 기본 비어 있음)과 실제 user.email이 다르면 커밋 버튼 옆에 경고만 보인다(막지 않는다).
const commitChecks = document.createElement('div');
commitChecks.id = 'commit-checks';
commitChecks.className = 'commit-checks';
commitChecks.hidden = true;
document.querySelector('#commit-box .commit-split')?.after(commitChecks);
let identityCheck = { root: null, at: 0, value: null, pending: null };
async function refreshCommitIdentity(force = false) {
  const root = commitState?.snapshot?.root;
  if (!root || !api.gitIdentity) { identityCheck = { root: null, at: 0, value: null, pending: null }; renderCommitChecks(); return; }
  if (!force && identityCheck.root === root && (identityCheck.pending || Date.now() - identityCheck.at < 60000)) return;
  const expected = window.hermitGitIdentityPrefs?.expectedFor(root) ?? '';
  const pending = api.gitIdentity(root, { expected }).catch(() => null);
  identityCheck = { root, at: Date.now(), value: identityCheck.root === root ? identityCheck.value : null, pending };
  const value = await pending;
  if (identityCheck.pending !== pending) return;
  identityCheck = { root, at: Date.now(), value, pending: null };
  renderCommitChecks();
}
// G6: 스테이지가 있으면 검사 세 가지(비밀 값·신원·스테이지 수와 세션 밖 변경)를 나란히, 푸시할 것이 있으면 원격·브랜치·ahead 한 줄.
// 모두 경고만 하고 커밋·푸시를 막지 않는다. 비밀 값 내용은 화면에 옮기지 않고 종류와 파일만 보인다.
let secretCheck = { key: '', findings: null, truncated: false, pending: null, at: 0 };
let sessionCheck = { key: '', outside: 0, hasSession: false, pending: null };
const stagedFilesOf = snapshot => (snapshot?.files ?? []).filter(file => file.kind === 'staged');
function stagedKey(snapshot) {
  return (snapshot?.root ?? '') + '|' + stagedFilesOf(snapshot).map(file => [file.name, file.from ?? '', file.code ?? ''].join(':')).join('|');
}
async function refreshCommitSecrets() {
  const snapshot = commitState?.snapshot;
  const key = stagedKey(snapshot);
  if (!snapshot?.root || !stagedFilesOf(snapshot).length || !api.gitStagedDiff) { secretCheck = { key, findings: null, truncated: false, pending: null, at: 0 }; return; }
  // 같은 파일을 다시 스테이지하면 이름은 같아도 내용이 바뀐다: 30초가 지났으면 이전 결과를 보인 채로 다시 검사한다.
  if (secretCheck.key === key && (secretCheck.pending || Date.now() - secretCheck.at < 30000)) return;
  const pending = api.gitStagedDiff(snapshot.root).then(result => ({
    findings: window.hermitSecretScan?.scanSecretLines(result.diff, result.files) ?? [], truncated: !!result.truncated
  }), () => null);
  secretCheck = secretCheck.key === key ? { ...secretCheck, pending } : { key, findings: null, truncated: false, pending, at: 0 };
  const value = await pending;
  if (secretCheck.pending !== pending) return;
  secretCheck = { key, findings: value?.findings ?? null, truncated: !!value?.truncated, pending: null, at: Date.now() };
  renderCommitChecks();
}
async function refreshCommitSession() {
  const snapshot = commitState?.snapshot;
  const cwd = commitState?.cwd;
  const key = stagedKey(snapshot);
  if (!snapshot?.root || !stagedFilesOf(snapshot).length || !window.hermitChangesSession?.partitionFiles) { sessionCheck = { key, outside: 0, hasSession: false, pending: null }; return; }
  if (sessionCheck.key === key && (sessionCheck.pending || sessionCheck.done)) return;
  const pending = window.hermitChangesSession.partitionFiles(cwd, snapshot, key).catch(() => null);
  sessionCheck = { ...sessionCheck, key, pending };
  const value = await pending;
  if (sessionCheck.pending !== pending) return;
  sessionCheck = { key, done: true, hasSession: !!value?.hasSessionGroup, outside: value?.hasSessionGroup ? (value.otherFiles ?? []).filter(file => file.kind === 'staged').length : 0, pending: null };
  renderCommitChecks();
}
function checkItem(id, icon, text, warn, title) {
  const span = document.createElement('span');
  span.className = 'commit-check ' + (warn ? 'commit-check-warn' : 'commit-check-ok');
  span.dataset.check = id;
  if (warn) span.dataset.warn = 'true';
  const mark = document.createElement('span');
  setPanelIcon(mark, icon);
  span.append(mark, document.createTextNode(text));
  if (title) span.title = title;
  return span;
}
// 푸시 전 한 줄: 원격, 브랜치, ahead. 원격 없음이면 게시할 원격과 브랜치를 보인다.
function pushLine(snapshot) {
  if (!snapshot?.branch || snapshot.branch === '(detached)') return null;
  if (snapshot.upstream && !snapshot.ahead) return null;
  const remote = snapshot.upstream ? snapshot.upstream.split('/')[0] : (snapshot.remote || 'origin');
  const text = snapshot.upstream
    ? '푸시: ' + snapshot.branch + ' → ' + snapshot.upstream + ' · ahead ' + snapshot.ahead + (snapshot.behind ? ' · behind ' + snapshot.behind : '')
    : '게시: ' + snapshot.branch + ' → ' + remote + '/' + snapshot.branch + ' (새 원격 브랜치)';
  const item = checkItem('push', 'arrow-up', text, !!snapshot.behind, text + (snapshot.behind ? ' · 원격에 아직 가져오지 않은 커밋이 있습니다' : ''));
  item.classList.add('commit-check-push');
  return item;
}
function renderCommitChecks() {
  const snapshot = commitState?.snapshot;
  const value = identityCheck.root === snapshot?.root ? identityCheck.value : null;
  const items = [];
  const staged = stagedFilesOf(snapshot);
  const rule = value?.warnings?.find(item => item.id === 'email-rule');
  if (staged.length) {
    const key = stagedKey(snapshot);
    const secrets = secretCheck.key === key ? secretCheck : null;
    if (!secrets || (secrets.pending && !secrets.findings)) items.push(checkItem('secrets', 'loader', '비밀 값 검사 중', false));
    else if (!secrets.findings) items.push(checkItem('secrets', 'alert', '비밀 값 검사 못 함', true, '스테이지된 diff를 읽지 못했습니다.'));
    else if (secrets.findings.length) {
      const kinds = [...new Set(secrets.findings.map(item => item.kind))];
      const files = secrets.findings.filter(item => item.kind === '.env 파일').map(item => item.detail);
      items.push(checkItem('secrets', 'alert', '비밀 값 의심 ' + secrets.findings.length + '건', true,
        '종류: ' + kinds.join(', ') + (files.length ? '\n파일: ' + files.join(', ') : '') + '\n커밋은 막지 않습니다. 스테이지 내용을 확인하세요.'));
    } else items.push(checkItem('secrets', 'check', '비밀 값 없음' + (secrets.truncated ? '(앞부분만 검사)' : ''), false, '스테이지된 추가 줄에서 API 키·토큰·개인 키·.env를 찾지 못했습니다.'));
    if (rule) items.push(checkItem('identity', 'alert', '신원: ' + (value.commit?.email ?? '') + ' ≠ 기대 ' + value.expected, true,
      '이 저장소의 기대 이메일(설정 > 작업공간 > Git 계정과 신원)과 user.email(' + (value.commit?.emailScope ?? '?') + ')이 다릅니다. 커밋은 막지 않습니다.'));
    else if (value?.commit?.email) items.push(checkItem('identity', 'check', '신원 ' + value.commit.email, false, 'user.email(' + (value.commit.emailScope ?? '?') + ')' + (value.expected ? ' · 기대 이메일과 같음' : '')));
    else if (value) items.push(checkItem('identity', 'alert', '신원: user.email 없음', true, 'git config user.email이 없습니다.'));
    const session = sessionCheck.key === stagedKey(snapshot) && sessionCheck.done ? sessionCheck : null;
    const outside = session?.hasSession && session.outside > 0;
    items.push(checkItem('staged', outside ? 'alert' : 'check', '스테이지 ' + staged.length + '개' + (outside ? ' · 세션 밖 변경 포함(' + session.outside + ')' : ''), outside,
      outside ? '이 세션의 기준점 이후에 바뀌지 않은 파일이 스테이지에 들어 있습니다.' : session?.hasSession ? '모두 이 세션에서 바뀐 파일입니다.' : ''));
  } else if (rule) {
    items.push(checkItem('identity', 'alert', '신원: ' + (value.commit?.email ?? '') + ' ≠ 기대 ' + value.expected, true,
      '이 저장소의 기대 이메일(설정 > 작업공간 > Git 계정과 신원)과 user.email(' + (value.commit?.emailScope ?? '?') + ')이 다릅니다. 커밋은 막지 않습니다.'));
  }
  const push = pushLine(snapshot);
  if (push) items.push(push);
  commitChecks.replaceChildren(...items);
  commitChecks.hidden = !items.length;
}
document.addEventListener('hermit-git-identity-prefs', () => refreshCommitIdentity(true));

// renderer/workspace의 refreshGit·변경 목록 스테이지 버튼·리뷰 노트가 쓴다.
window.renderCommitBox = renderCommitBox;
window.runGitAction = runGitAction;
window.currentCommitState = () => commitState;
window.refreshCommitIdentity = refreshCommitIdentity;
// G2 워크트리 표의 'PR 만들기': 지금 커밋 상자가 보고 있지 않은 폴더도 같은 PR 대화상자로 연다.
window.openPullRequestFor = async cwd => {
  const draft = await api.githubPrDraft(cwd);
  if (draft.existing) { api.githubOpen(draft.repository, draft.existing.number).catch(report); return draft; }
  openPullRequestDialog(cwd, draft);
  return draft;
};
