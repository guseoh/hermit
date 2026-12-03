// 오른쪽 검토 패널 맨 위의 작업 머리줄(계획 07.1): 고른 작업의 이름·브랜치와 터미널·노트·변경·검증·PR·채팅 이동,
// 최근 검증(프로필·결과·시각). 왼쪽 행 클릭은 기본 동작만 하고, 이 머리줄이 고른 작업을 따라 바뀐다.
// 전역 스크립트(workspace.js·workbench-tools.js)의 함수(actionTask, runtime, chooseTask, openReview, newNote 등)를 쓴다.

// 검증 결과 한 줄. 기록이 없으면 '검증 기록 없음'.
export function verificationLine(verification, now = Date.now()) {
  if (!verification) return '검증 기록 없음';
  const parts = [verification.profile, verification.result].filter(Boolean);
  if (Number.isFinite(verification.at)) {
    const minutes = Math.max(0, Math.round((now - verification.at) / 60000));
    parts.push(minutes < 1 ? '방금' : minutes < 60 ? minutes + '분 전' : minutes < 1440 ? Math.floor(minutes / 60) + '시간 전' : Math.floor(minutes / 1440) + '일 전');
  }
  return '검증 · ' + (parts.join(' · ') || '결과 없음');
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
  document.querySelector('#results-panel > .review-tabs')?.after(header);

  const sameFolder = (a, b) => String(a ?? '').replace(/[\\/]+$/, '').toLowerCase() === String(b ?? '').replace(/[\\/]+$/, '').toLowerCase();
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const middle = (text, max) => text.length <= max ? text : text.slice(0, Math.ceil((max - 1) / 2)) + '…' + text.slice(text.length - Math.floor((max - 1) / 2));

  function branchOf(task) {
    if (task.worktree?.branch) return task.worktree.branch;
    const git = window.hermitGitStatusbar?.current;
    return git?.root && sameFolder(reviewCwd(), task.cwd) ? git.current : '';
  }

  // 터미널: 작업 세션으로 가서 터미널에 포커스.
  async function goTerminal(task) {
    await chooseTask(task);
    sessionTabs.get(task.id)?.activePane?.terminal.focus();
  }

  // 노트: 연결한 노트가 있으면 가장 최근 것(여럿이면 메뉴), 없으면 이 작업에 연결되는 새 노트.
  function noteEntries(task) { return (task.noteRefs ?? []).filter(ref => ref?.file); }
  function openNoteRef(ref) {
    showNote({ id: crypto.randomUUID(), file: ref.file, name: ref.name, text: '' }, workAreaFor());
  }
  function newTaskNote(task) {
    const tab = newNote(workAreaFor());
    tab.taskId = task.id;
    return tab;
  }
  function notesMenu(task, anchor) {
    const refs = noteEntries(task);
    if (!refs.length) { newTaskNote(task); return; }
    if (refs.length === 1) { openNoteRef(refs[0]); return; }
    const rect = anchor.getBoundingClientRect();
    showContextMenu([...refs.slice(0, 8).map(ref => [ref.name, () => openNoteRef(ref)]), null, ['새 노트', () => newTaskNote(task)]],
      rect.left, rect.bottom + 2, task.name + ' 노트');
  }

  // 검증: 이 폴더의 실행 프로필로 돌리고 결과를 작업에 남긴다(프로필이 여럿이면 고른다).
  let verifying = null;
  async function runVerification(task, profile) {
    verifying = task.id;
    render();
    try {
      let result;
      try { result = await api.verifyProfile(task.cwd, profile.command); }
      catch (error) { result = { result: '판정 불가', output: ipcMessage(error) }; }
      task.verification = { ...result, profile: profile.name, command: profile.command, at: Date.now() };
      persist();
      toast(profile.name + ' · ' + result.result, { kind: result.result === '통과' ? 'info' : 'warn', timeout: 4000 });
    } finally {
      verifying = null;
      render();
    }
  }
  function verifyMenu(task, anchor) {
    const profiles = loadToolSettings(runProfilesKey)[terminalFolderKey(task.worktree?.root ?? task.cwd)] ?? [];
    if (!profiles.length) { toast('이 폴더의 실행 프로필이 없습니다. 실행 프로필에 테스트 명령을 추가하세요.', { kind: 'warn' }); return; }
    if (profiles.length === 1) { runVerification(task, profiles[0]); return; }
    const rect = anchor.getBoundingClientRect();
    showContextMenu(profiles.map(profile => [profile.name, () => runVerification(task, profile)]), rect.left, rect.bottom + 2, '검증 프로필');
  }

  function goPullRequest(task) {
    const pr = runtime(task).pullRequest;
    if (pr) api.githubOpen(pr.repository, pr.number).catch(report);
    else openReview('github');
  }

  function action(icon, label, run, title) {
    const item = el('button', 'review-task-action');
    item.type = 'button';
    const mark = el('span');
    mark.setAttribute('aria-hidden', 'true');
    setPanelIcon(mark, icon);
    item.append(mark, el('span', '', label));
    item.title = title ?? label;
    item.onclick = event => { Promise.resolve(run(event.currentTarget)).catch(report); };
    return item;
  }

  let shownTask = null;
  function render() {
    const task = actionTask();
    shownTask = task;
    header.hidden = !task;
    if (!task) { header.replaceChildren(); return; }
    const top = el('div', 'review-task-top');
    const name = el('strong', 'review-task-name', task.name);
    name.title = task.name + '\n' + task.cwd;
    const branch = branchOf(task);
    const place = el('span', 'review-task-branch', middle(branch || String(task.cwd).split(/[\\/]/).filter(Boolean).at(-1) || '', 30));
    place.title = (branch ? branch + ' · ' : '') + task.cwd;
    top.append(agentMark(task.provider), name, place);

    const pr = runtime(task).pullRequest;
    const notes = noteEntries(task);
    const actions = el('div', 'review-task-actions');
    actions.setAttribute('role', 'toolbar');
    actions.setAttribute('aria-label', task.name + ' 이동');
    actions.append(
      action('terminal', '터미널', () => goTerminal(task)),
      action('note', notes.length ? '노트' + (notes.length > 1 ? ' ' + notes.length : '') : '새 노트', anchor => notesMenu(task, anchor),
        notes.length ? '연결한 노트 열기' : '이 작업에 연결되는 새 노트'),
      action('branch', '변경', () => openReview('changes')),
      action('check', verifying === task.id ? '검증 중…' : '검증', anchor => verifyMenu(task, anchor), '실행 프로필로 검증'),
      action('pull-request', pr ? 'PR #' + pr.number : 'PR', () => goPullRequest(task), pr ? pr.title : 'Pull Request 보기'),
      action('external', '채팅', () => window.hermitChat?.openTaskChat(task), task.chatLinks?.length ? '연결한 채팅 열기' : '채팅 열기'));
    actions.querySelector('button:nth-child(4)').disabled = verifying === task.id;

    const facts = el('p', 'review-task-facts');
    facts.append(el('span', 'review-task-verification', verificationLine(task.verification)));
    // 같은 worktree에서 여러 작업이 돌면 변경을 특정 에이전트 것으로 돌리지 않는다.
    const sharing = tasks.filter(item => item !== task && !closedTasks.has(item.id) && sameFolder(item.cwd, task.cwd)).length;
    if (sharing) facts.append(el('span', 'review-task-shared', '이 worktree의 변경 · 작업 ' + (sharing + 1) + '개'));
    header.replaceChildren(top, actions, facts);
  }

  // 검토 패널 폭이 넉넉하면 보기 단추에 짧은 이름을 붙인다.
  const panel = document.getElementById('results-panel');
  if (panel && typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { panel.dataset.wide = String(panel.getBoundingClientRect().width >= 480); }).observe(panel);
  }

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (actionTask() !== shownTask || !header.contains(document.activeElement)) render(); }); };
  document.addEventListener('focusin', schedule);
  api.onRunUpdate?.(schedule);
  setInterval(() => { if (!document.hidden && !header.contains(document.activeElement)) render(); }, 60 * 1000);

  window.hermitReviewHeader = {
    render,
    // 노트를 처음 저장하면 만든 작업에 연결한다.
    linkNote(taskId, file, name) {
      const task = tasks.find(item => item.id === taskId);
      if (!task || !file) return;
      task.noteRefs = addNoteRef(task.noteRefs, file, name);
      persist();
      if (task === shownTask) render();
    }
  };
  render();
}
