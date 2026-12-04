// 오른쪽 검토 패널 맨 위 머리줄(설계 §3.6): 지금 포커스한 터미널 한 줄(상태 기호 · 에이전트 · 프로젝트 · 브랜치)과 ⋯ 메뉴.
// 메뉴에 노트·작업 메모·검증·채팅·PR·이어받기·경로 복사를 모은다. 검증 결과가 있을 때만 둘째 줄에 보인다.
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

  // 노트: 작업에 연결한 노트를 열거나, 이 작업에 연결되는 새 노트를 만든다.
  function noteEntries(task) { return (task.noteRefs ?? []).filter(ref => ref?.file); }
  function openNoteRef(ref) {
    showNote({ id: crypto.randomUUID(), file: ref.file, name: ref.name, text: '' }, workAreaFor());
  }
  function newTaskNote(task) {
    const tab = newNote(workAreaFor());
    tab.taskId = task.id;
    return tab;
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

  // 머리줄이 보여 주는 터미널: 지금 포커스한 터미널(없으면 고른 작업의 터미널). 왼쪽 목록과 같은 모델 값을 쓴다.
  function shownItem() {
    const items = typeof terminalItems === 'function' ? terminalItems() : [];
    // 포커스한 패널의 터미널이 먼저다(전역 active는 스크래치·다른 패널을 가리킬 수 있다).
    const inScratch = document.getElementById('floating-terminal')?.contains(document.activeElement);
    const pane = (inScratch ? currentPane() : null) ?? focusedPanel?.terminalTab?.activePane ?? lastFocusedPanel?.terminalTab?.activePane ?? currentPane();
    const task = actionTask();
    return items.find(item => item.pane && item.pane === pane) ??
      (task ? items.find(item => item.task === task) : null) ?? null;
  }

  function menuEntries(item) {
    const task = item.task;
    const entries = [['이 터미널로 이동', () => goToTerminal(item)]];
    if (task) {
      const notes = noteEntries(task);
      entries.push(null,
        ...notes.slice(0, 6).map(ref => ['노트 · ' + ref.name, () => openNoteRef(ref)]),
        ['새 노트', () => newTaskNote(task)],
        ['작업 메모', () => { openReview('planner'); byId('planner-input').focus(); }],
        null,
        [verifying === task.id ? '검증 중…' : '검증 실행', () => verifyMenu(task, header.querySelector('.review-header-more')), verifying === task.id],
        [task.chatLinks?.length ? '채팅 열기' : '채팅 열기·보내기', () => window.hermitChat?.openTaskChat(task)]);
      const pr = runtime(task).pullRequest;
      if (pr) entries.push(['PR #' + pr.number + ' 열기', () => goPullRequest(task)]);
    } else {
      entries.push(null, ['새 노트', () => newNote(workAreaFor())]);
    }
    if (item.pane) entries.push(null, ['다른 에이전트로 이어받기…', () => openHandoff(task ?? item.pane)]);
    if (item.cwd) entries.push(['폴더 경로 복사', async () => { await api.copy(item.cwd); toast('경로를 복사했습니다.', { kind: 'info', timeout: 2000 }); }]);
    return entries;
  }

  function render() {
    const item = shownItem();
    const model = window.hermitTerminalModel;
    header.hidden = !item || !model;
    if (header.hidden) { header.replaceChildren(); return; }
    const task = item.task;
    const top = el('div', 'review-task-top');
    const glyph = el('span', 'terminal-glyph', { waiting: '?', failed: '✗', done: '✓', working: '◐', running: '●', idle: '·' }[item.state] ?? '·');
    glyph.dataset.state = item.state;
    glyph.title = model.stateLabels[item.state] ?? '';
    const name = el('strong', 'review-task-name', model.agentLabel(item.agent));
    name.title = [task?.name ?? item.name, item.cwd].filter(Boolean).join('\n');
    // 브랜치는 Git일 때만. 폴더 이름을 브랜치 자리에 되풀이하지 않는다.
    const where = el('span', 'review-task-branch', middle([item.project, item.branch].filter(Boolean).join(' · '), 40));
    where.title = [item.project, item.branch, item.cwd].filter(Boolean).join('\n');
    const more = el('button', 'icon-button review-header-more');
    more.type = 'button';
    more.title = more.ariaLabel = '노트·검증·채팅·이어받기';
    more.setAttribute('aria-haspopup', 'menu');
    setPanelIcon(more, 'more');
    more.onclick = () => {
      const rect = more.getBoundingClientRect();
      showContextMenu(menuEntries(item), rect.right - 200, rect.bottom + 2, model.agentLabel(item.agent) + ' 메뉴');
    };
    top.append(glyph, name, where, more);
    const parts = [top];
    const facts = el('p', 'review-task-facts');
    if (task?.verification) facts.append(el('span', 'review-task-verification', verificationLine(task.verification)));
    // 같은 worktree에서 여러 작업이 돌면 변경을 특정 에이전트 것으로 돌리지 않는다.
    const sharing = task ? tasks.filter(other => other !== task && !closedTasks.has(other.id) && sameFolder(other.cwd, task.cwd)).length : 0;
    if (sharing) facts.append(el('span', 'review-task-shared', '이 worktree의 변경 · 작업 ' + (sharing + 1) + '개'));
    if (facts.childElementCount) parts.push(facts);
    header.replaceChildren(...parts);
  }

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (!header.contains(document.activeElement)) render(); }); };
  document.addEventListener('focusin', schedule);
  api.onRunUpdate?.(schedule);
  setInterval(() => { if (!document.hidden && !header.contains(document.activeElement)) render(); }, 60 * 1000);

  window.hermitReviewHeader = {
    render,
    schedule,
    // 노트를 처음 저장하면 만든 작업에 연결한다.
    linkNote(taskId, file, name) {
      const task = tasks.find(item => item.id === taskId);
      if (!task || !file) return;
      task.noteRefs = addNoteRef(task.noteRefs, file, name);
      persist();
      render();
    }
  };
  render();
}
