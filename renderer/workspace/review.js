// 검토 패널: GitHub·Git 변경 목록과 diff. (9/10)
// ── 검토 패널 ───────────────────────────────────────────────────────────
byId('show-changes').onclick = () => {
  const panel = byId('results-panel');
  if (panel.dataset.collapsed === 'false') toggleSidebar('results-panel', true);
  else openReview(panel.dataset.review || 'results');
};
byId('nav-new-terminal').onclick = () => window.hermitStart.open({ surface: 'task' });

byId('refresh-github').onclick = refreshGitHub;
byId('github-state').onchange = byId('github-scope').onchange = refreshGitHub;
byId('planner-input').oninput = () => {
  const task = actionTask();
  if (!task) return;
  task.planner = byId('planner-input').value;
  persist();
  markdown.renderMarkdown(byId('planner-preview'), task.planner);
};

function renderPlanner() {
  const input = byId('planner-input');
  const task = actionTask();
  input.disabled = !task;
  input.placeholder = task ? task.name + '의 계획과 확인할 항목을 적으세요' : '작업 세션을 열면 그 작업의 메모를 적을 수 있습니다';
  input.value = task?.planner ?? '';
  markdown.renderMarkdown(byId('planner-preview'), input.value);
}

function reviewCwd() {
  // 순서는 renderer/core/selection.mjs의 resolveWorkFolder가 정한다. 고정한 터미널이 있으면 그 폴더를 따른다.
  const pin = window.hermitReviewPin;
  return workFolder({ pinned: pin?.getPane?.() ?? null, closedPin: Boolean(pin?.hasClosedPin?.()) });
}

// 지금 일하는 폴더. 새 터미널처럼 오른쪽 패널의 고정과 상관없는 곳은 이것을 바로 쓴다.
function workFolder(pin = {}) {
  const last = window.hermitSelection?.get?.()?.lastTerminal;
  return window.hermitSelectionModel?.resolveWorkFolder({
    ...pin,
    tab: focusedPanel.workArea?.current ?? focusedPanel.terminalTab ?? null,
    lastPane: (last && panes.get(last)) || focusedPanel.terminalTab?.activePane || currentPane(),
    task: actionTask()
  }) ?? null;
}

let gitSwitchTimer;
let gitNotRepo = false;
function resetGit(switchOnly = false) {
  gitNotRepo = false;
  clearTimeout(gitSwitchTimer);
  gitReviewCwd = reviewCwd();
  gitEpoch++;
  window.hermitChangesSession?.renderSummary(null);
  chosenPatch = undefined;
  openedChange = undefined;
  lastSnapshot = undefined;
  byId('patch-review').hidden = true;
  byId('changes-list').replaceChildren();
  byId('git-branch').textContent = '';
  byId('review-changes-count').textContent = '';
  byId('commit-box').hidden = true;
  // 대상이 바뀌면 쓰기 대상과 이전 결과는 즉시 지우고, 연속 전환 중에는 마지막 탭만 읽는다.
  const read = () => {
    if (byId('results-panel').dataset.review === 'github') refreshGitHub();
    else refreshGit();
  };
  if (switchOnly === true) gitSwitchTimer = setTimeout(read, 150);
  else read();
}

async function refreshGitHub() {
  const epoch = ++githubEpoch;
  const list = byId('github-pulls');
  const link = byId('github-repository');
  const refresh = byId('refresh-github');
  link.hidden = true;
  const filters = byId('github-pr-filters');
  const issue = window.hermitIssues?.getView?.() === 'issue';
  filters.hidden = issue;
  refresh.hidden = false;
  refresh.disabled = true;
  const missing = () => {
    filters.hidden = refresh.hidden = true;
    byId('review-github-count').textContent = '';
    const choose = terminalItems().some(item => item.pane && !item.pane.exited);
    const next = button(choose ? '저장소 선택' : '프로젝트 폴더 추가', () => {
      const pick = document.querySelector('.review-target-pick');
      if (choose && pick) pick.click();
      else addProjectFolder();
    });
    next.className = 'nx-btn github-choose';
    list.replaceChildren('GitHub origin이 있는 작업 폴더를 선택하세요.', next);
  };
  if (window.hermitIssues?.getView?.() === 'issue') {
    list.textContent = 'GitHub Issue 확인 중…';
    try { await window.hermitIssues.render({ list, link, missing, cwd: reviewCwd(), isCurrent: () => epoch === githubEpoch }); }
    catch { if (epoch === githubEpoch) list.textContent = 'Issue 목록을 읽지 못했습니다.'; }
    finally { if (epoch === githubEpoch) refresh.disabled = false; }
    return;
  }
  list.textContent = 'GitHub PR 확인 중…';
  try {
    const cwd = reviewCwd();
    const state = byId('github-state').value;
    const scope = byId('github-scope').value;
    const result = window.hermitPrLinks?.fetchPulls ? await window.hermitPrLinks.fetchPulls(cwd, state, scope) : await api.githubPulls(cwd, state, scope);
    if (epoch !== githubEpoch) return;
    if (!result) {
      missing();
      return;
    }
    link.textContent = result.repository + ' ↗';
    link.title = result.repository;
    link.onclick = () => api.githubOpen(result.repository).catch(report);
    link.hidden = false;
    const prBadge = byId('review-github-count');
    if (prBadge) prBadge.textContent = result.pulls?.length ? String(result.pulls.length) : '';
    list.textContent = result.error ?? (result.pulls.length ? '' : '선택한 조건의 PR이 없습니다.');
    const links = window.hermitPrLinks?.linkRuns?.(result.pulls ?? []) ?? new Map();
    for (const pr of result.pulls ?? []) {
      const row = button('#' + pr.number + ' ' + pr.title, () => showPullDetails(cwd, result.repository, pr));
      row.className = 'github-pr';
      const detail = document.createElement('small');
      const prState = pr.isDraft && pr.state === 'OPEN' ? '초안' : ({ OPEN: '열림', CLOSED: '닫힘', MERGED: '병합' })[pr.state];
      const review = ({ APPROVED: '승인됨', CHANGES_REQUESTED: '수정 요청', REVIEW_REQUIRED: '검토 대기' })[pr.reviewDecision];
      detail.textContent = [prState, pr.author?.login, pr.headRefName, review, pr.updatedAt?.slice(0, 10)].filter(Boolean).join(' · ');
      row.dataset.state = pr.state;
      row.append(detail);
      list.append(window.hermitPrLinks?.wrapRow ? window.hermitPrLinks.wrapRow(row, { cwd, repository: result.repository, pr, link: links.get(pr.number) ?? null }) : row);
    }
  } catch {
    if (epoch === githubEpoch) list.textContent = '저장소 정보를 읽지 못했습니다.';
  } finally {
    if (epoch === githubEpoch) refresh.disabled = false;
  }
}
window.refreshGitHub = refreshGitHub;
window.reviewCwd = reviewCwd;

// kind(3차 분석 C1): no-folder·not-repo·clean·error. 보이는 도구줄을 상태에 맞게 줄인다(renderer/styles/dock.css).
function noteChanges(message, kind = 'error', hint = '') {
  const note = document.createElement('p');
  note.className = 'empty';
  note.textContent = message;
  if (hint) {
    const small = document.createElement('small');
    small.className = 'empty-hint';
    small.textContent = hint;
    note.append(small);
  }
  const choose = () => {
    const pick = document.querySelector('.review-target-pick');
    if (pick && !pick.disabled) pick.click();
    else addProjectFolder();
  };
  const next = kind === 'error' ? button('다시 확인', () => refreshGit(true)) :
    kind === 'clean' && byId('review-scope') ? button('비교 기준 확인', () => byId('review-scope').focus()) : button('작업 폴더 선택', choose);
  next.className = 'nx-btn';
  note.append(next);
  if (kind === 'not-repo') {
    const retry = button('다시 확인', () => refreshGit(true));
    retry.className = 'nx-btn quiet';
    note.append(retry);
  }
  byId('changes-view').dataset.empty = kind;
  byId('changes-list').replaceChildren(note);
}

// 변경 패널은 파일 감시(git-watch)로 갱신한다. 감시할 수 없을 때(저장소가 아님, 감시 실패)만 짧은 주기로 확인한다.
// 패널이 접혀 있으면 하단 Git 표시(git-statusbar.mjs)가 같은 감시를 이어 쓴다.
let gitWatchedCwd;
let gitWatching = false;
let gitRefreshAgain = false;
const pendingGitReads = new Map();
function ensureGitWatch(cwd) {
  if (cwd === gitWatchedCwd) return;
  gitWatchedCwd = cwd;
  gitWatching = false;
  api.gitWatch(cwd ?? null).then(result => { if (gitWatchedCwd === cwd) gitWatching = !!result?.watching; }, () => {});
}
// 창이 숨은 동안에는 읽지 않는다. 에이전트가 파일을 고칠 때마다 보이지 않는 화면이 Git을 띄우게 된다. 보이면 아래 visibilitychange가 한 번 읽는다.
api.onGitChanged(() => {
  if (document.hidden) return;
  if (gitBusyFor) gitRefreshAgain = true;
  else refreshGit();
});

async function renderFleetChangesOverview() {
  const view = byId('changes-view');
  if (!view) return;
  let host = byId('fleet-changes-overview');
  const isFleet = Boolean(window.hermitReviewPin?.isFleetMode?.());
  if (!isFleet) {
    if (host) host.hidden = true;
    return;
  }
  if (!host) {
    host = document.createElement('section');
    host.id = 'fleet-changes-overview';
    host.className = 'fleet-changes-overview';
    host.setAttribute('aria-label', '에이전트별 변경 요약');
    view.prepend(host);
  }
  const live = typeof terminalItems === 'function' ? terminalItems().filter(it => it.pane && !it.pane.exited && it.cwd) : [];
  const byFolder = new Map();
  for (const it of live) {
    const k = terminalFolderKey(it.cwd);
    if (!byFolder.has(k)) byFolder.set(k, { cwd: it.cwd, items: [] });
    byFolder.get(k).items.push(it);
  }
  if (!byFolder.size) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  const entries = [...byFolder.values()].slice(0, 6);
  const snapshots = await Promise.all(entries.map(e => api.gitStatus(e.cwd).catch(() => null)));
  if (!window.hermitReviewPin?.isFleetMode?.()) return;
  const frag = document.createDocumentFragment();
  const title = document.createElement('div');
  title.className = 'fleet-changes-head';
  title.textContent = `워크트리별 변경 (${entries.length})`;
  frag.append(title);
  entries.forEach((entry, idx) => {
    const snap = snapshots[idx];
    const files = snap?.files ?? [];
    const { fileCount, added: add, removed: del } = window.hermitReviewRules.summarizeDiffTotals(files);
    const primary = entry.items[0];
    const row = button('', () => window.hermitReviewPin?.selectPaneScope?.(primary.pane));
    row.className = 'fleet-change-row';
    const tile = window.hermitGlyphs?.agentTile?.(primary.agent, { size: 16, tile: false });
    if (tile) row.append(tile);
    const meta = document.createElement('span');
    meta.className = 'fleet-change-meta';
    meta.textContent = [primary.project || primary.name, primary.branch].filter(Boolean).join(' · ');
    const stat = document.createElement('span');
    stat.className = 'change-stat';
    if (!snap?.root) {
      stat.textContent = 'Git 아님';
    } else if (!fileCount) {
      stat.textContent = '변경 없음';
    } else {
      const ins = document.createElement('ins');
      ins.textContent = '+' + add;
      const d = document.createElement('del');
      d.textContent = '−' + del;
      stat.append(document.createTextNode(fileCount + '파일 '), ins, d);
    }
    row.append(meta, stat);
    frag.append(row);
  });
  host.replaceChildren(frag);
}

async function refreshGit(force = false) {
  if (byId('results-panel').dataset.review !== 'changes' ||
      byId('results-panel').dataset.collapsed === 'true') {
    const host = byId('fleet-changes-overview');
    if (host && !window.hermitReviewPin?.isFleetMode?.()) host.hidden = true;
    return;
  }
  renderFleetChangesOverview().catch(() => {});
  const cwd = reviewCwd();
  if (!cwd) {
    byId('git-branch').textContent = '폴더 없음';
    byId('review-changes-count').textContent = '';
    noteChanges('연결된 폴더가 없습니다.', 'no-folder', '프로젝트 폴더에서 연 터미널을 고르면 그 폴더의 변경이 여기에 보입니다.');
    return;
  }
  // 기록한 검토 폴더가 지금 그릴 폴더와 다르면(예: 노트 탭을 닫는 순간 선택 정보가 늦어 null로 기록됨) 먼저 맞춘다.
  // 그대로 두면 다음 포커스 확인에서 폴더가 바뀐 것으로 보아 검토 상태를 지웠다(9d 뒤 9e: 방금 연 파일의 선택 표시가 사라짐).
  if (cwd !== gitReviewCwd) { resetGit(); return; }
  ensureGitWatch(cwd);
  if (gitBusyFor === cwd) {
    if (!force) { gitRefreshAgain = true; return; }
    // 스테이지 직전 시작한 감시 읽기는 새 diff의 근거가 되지 않는다.
    return new Promise(resolve => {
      if (!pendingGitReads.has(cwd)) pendingGitReads.set(cwd, []);
      pendingGitReads.get(cwd).push(resolve);
    });
  }
  const epoch = gitEpoch;
  gitBusyFor = cwd;
  try {
    const visible = chosenPatch;
    const target = visible?.content !== undefined && visible.kind !== 'base' ? { name: visible.name, kind: visible.kind } : undefined;
    const { patch: content, ...snapshot } = await api.gitStatus(cwd, target);
    if (epoch !== gitEpoch || cwd !== reviewCwd()) return;
    gitNotRepo = snapshot.root === null;
    gitPollAt = Date.now();
    const key = JSON.stringify(snapshot);
    let preserve = !!chosenPatch && (!!chosenPatch.selected.size || reviewNoteEditorOpen());
    if (target && chosenPatch === visible) {
      const entry = snapshot.files.find(file => file.name === visible.name && file.kind === visible.kind);
      if (content !== visible.content && preserve) byId('reload-patch').hidden = false;
      else if (entry && content !== visible.content && !force) await openPatch(cwd, entry, byId('changes-list').querySelector('[aria-current=true]'), content);
    }
    // 검토 범위(review-scope.mjs): 바뀐 것이 없어도 파일 내용이 다시 바뀌었을 수 있어 지문은 늘 다시 받는다.
    if (!force && key === lastSnapshot) { window.hermitReviewScope?.refresh(cwd); return; }
    lastSnapshot = key;
    document.dispatchEvent(new CustomEvent('hermit-git-status', { detail: { cwd, snapshot } }));
    const fileCount = new Set(snapshot.files.map(file => file.name)).size;
    // 브랜치는 머리줄에 있으므로 여기는 개수만. 탭에도 파일 수를 붙인다.
    byId('git-branch').textContent = snapshot.root ? '파일 ' + fileCount +
      (snapshot.files.length > fileCount ? ' · 변경 ' + snapshot.files.length + '건' : '') : 'Git 저장소가 아님';
    if (snapshot.root && fileCount) {
      const { added, removed } = window.hermitReviewRules.summarizeDiffTotals(snapshot.files, snapshot.totals);
      const plus = document.createElement('b'), minus = document.createElement('i');
      plus.textContent = '+' + added;
      minus.textContent = '−' + removed;
      byId('git-branch').append(plus, minus);
    }
    byId('review-changes-count').textContent = snapshot.root && fileCount ? String(fileCount) : '';
    if (!window.hermitReviewScope) window.hermitChangesSession?.renderSummary?.(snapshot);
    renderCommitBox(cwd, snapshot);
    renderReviewNotes();
    if (!snapshot.root) { noteChanges('Git 저장소가 아닙니다.', 'not-repo'); return; }
    delete byId('changes-view').dataset.empty;
    // '기준 대비' 범위는 review-scope.mjs가 목록을 그린다(커밋한 변경도 포함하므로 git status와 다르다).
    if (window.hermitReviewScope && window.hermitReviewScope.scope() !== 'uncommitted') { window.hermitReviewScope.refresh(cwd); return; }
    if (!snapshot.files.length) noteChanges('변경된 파일이 없습니다.', 'clean');
    else {
      const list = byId('changes-list');
      const scroll = list.dataset.folder === cwd ? list.scrollTop : 0;
      list.dataset.folder = cwd;
      list.replaceChildren();
      const appendEntryRow = (entry, kind) => {
        const row = button('', () => {
          openedChange = { name: entry.name, kind: entry.kind };
          for (const file of byId('changes-list').querySelectorAll('.change-file')) file.setAttribute('aria-current', String(file === row));
          openDiffTab(cwd, entry).catch(report);
        });
        row.className = 'change-file';
        row.dataset.kind = kind;
        row.dataset.file = entry.name;
        row.title = (entry.from ? entry.from + ' → ' : '') + entry.name;
        const slash = entry.name.lastIndexOf('/');
        const name = document.createElement('span');
        name.className = 'change-name';
        const baseName = entry.name.slice(slash + 1);
        name.textContent = baseName.length > 44 ? baseName.slice(0,19)+'…'+baseName.slice(-22) : baseName;
        name.title = baseName;
        const folder = document.createElement('span');
        folder.className = 'change-folder';
        // T09: 긴 폴더 경로는 가운데를 줄인다(앞 폴더와 바로 위 폴더가 함께 보이게). 전체는 행 툴팁.
        const folderPath = slash > 0 ? entry.name.slice(0, slash) : '';
        folder.textContent = folderPath.length > 40 ? folderPath.slice(0, 14) + '…' + folderPath.slice(-24) : folderPath;
        const code = document.createElement('span');
        code.className = 'change-code';
        code.textContent = kind === 'new' ? '??' : kind === 'conflict' ? 'U' : entry.code ?? 'M';
        code.setAttribute('aria-hidden', 'true');
        const stat = document.createElement('span');
        stat.className = 'change-stat';
        if (Number.isFinite(entry.added)) {
          const added = document.createElement('ins');
          added.textContent = '+' + entry.added;
          const removed = document.createElement('del');
          removed.textContent = '−' + entry.removed;
          stat.append(added, removed);
          if (window.hermitDiffMeter) stat.append(window.hermitDiffMeter(entry.added, entry.removed));
        } else if (entry.added === null) stat.textContent = '바이너리';
        row.append(code, name, folder, stat);
        const current = chosenPatch ?? openedChange;
        row.setAttribute('aria-current', String(current?.name === entry.name && current?.kind === entry.kind));
        const staged = kind === 'staged';
        const toggle = button(staged ? '−' : '+', () => runGitAction(cwd,
          () => staged ? api.gitUnstage(cwd, [entry.name]) : api.gitStage(cwd, [entry.name])));
        toggle.className = 'stage-toggle';
        setPanelIcon(toggle, staged ? 'minus' : 'plus');
        toggle.title = toggle.ariaLabel = entry.name + (staged ? ' 스테이지 취소' : ' 스테이지');
        const previewButton = button('', () => openPatch(cwd, entry, row));
        previewButton.className = 'stage-toggle diff-preview';
        setPanelIcon(previewButton, 'panel-right');
        previewButton.title = previewButton.ariaLabel = entry.name + ' 줄 선택·리뷰 노트 (오른쪽 미리보기)';
        const line = document.createElement('div');
        line.className = 'change-row';
        line.append(row, previewButton, toggle);
        list.append(line);
      };

      const partitioned = window.hermitChangesSession
        ? await window.hermitChangesSession.partitionFiles(cwd, snapshot, key)
        : { hasSessionGroup: false, sessionFiles: [], otherFiles: snapshot.files };
      if (epoch !== gitEpoch || cwd !== reviewCwd()) return;

      if (partitioned.hasSessionGroup) {
        const collapsed = collapsedChangeGroups.has('session');
        const heading = button('세션 기준점 이후 ' + partitioned.sessionFiles.length, () => {
          if (collapsedChangeGroups.has('session')) collapsedChangeGroups.delete('session'); else collapsedChangeGroups.add('session');
          lastSnapshot = undefined;
          refreshGit(true);
        });
        heading.className = 'change-group';
        heading.dataset.kind = 'session';
        heading.setAttribute('aria-expanded', String(!collapsed));
        list.append(heading);
        if (!collapsed) {
          for (const entry of partitioned.sessionFiles) appendEntryRow(entry, entry.kind);
        }
      }

      const restFiles = partitioned.hasSessionGroup ? partitioned.otherFiles : snapshot.files;
      if (partitioned.hasSessionGroup && restFiles.length) {
        const otherHead = document.createElement('div');
        otherHead.className = 'change-group change-group-divider';
        otherHead.textContent = '그 밖의 작업 트리 ' + restFiles.length;
        list.append(otherHead);
      }

      for (const [kind, title] of [['conflict', '충돌'], ['staged', '스테이징됨'], ['unstaged', '작업 트리 변경'], ['new', '새 파일']]) {
        const entries = restFiles.filter(entry => entry.kind === kind);
        if (!entries.length) continue;
        const collapsed = collapsedChangeGroups.has(kind);
        const heading = button(title + ' ' + entries.length, () => {
          if (collapsedChangeGroups.has(kind)) collapsedChangeGroups.delete(kind); else collapsedChangeGroups.add(kind);
          lastSnapshot = undefined;
          refreshGit(true);
        });
        heading.className = 'change-group';
        heading.dataset.kind = kind;
        heading.setAttribute('aria-expanded', String(!collapsed));
        list.append(heading);
        if (collapsed) continue;
        for (const entry of entries) appendEntryRow(entry, kind);
      }
      // T09: 경로 검색·상태 필터를 먼저 적용한 뒤 스크롤을 되돌린다(필터가 나중에 위쪽 행을 숨기면 스크롤 고정이 위치를 당긴다).
      window.hermitChangesTree?.apply?.();
      list.scrollTop = scroll;
    }
    if (openedChange && !snapshot.files.some(f=>f.name===openedChange.name && f.kind===openedChange.kind)) openedChange = undefined;
    if (chosenPatch && chosenPatch.kind !== 'base' && !snapshot.files.some(file => file.name === chosenPatch.name && file.kind === chosenPatch.kind)) {
      chosenPatch = undefined;
      byId('patch-review').hidden = true;
    }
    if (force && chosenPatch && !preserve && chosenPatch === visible) await openPatch(cwd, chosenPatch, byId('changes-list').querySelector('[aria-current=true]'), content);
    window.hermitReviewScope?.refresh(cwd);
  } catch (error) {
    if (epoch === gitEpoch && cwd === reviewCwd()) { gitNotRepo = false; noteChanges(error.message); }
  } finally {
    if (gitBusyFor === cwd) gitBusyFor = undefined;
    const waiters = pendingGitReads.get(cwd);
    pendingGitReads.delete(cwd);
    if (waiters) {
      gitRefreshAgain = false;
      const next = cwd === reviewCwd() ? refreshGit(true) : undefined;
      for (const resume of waiters) resume(next);
    } else if (gitRefreshAgain) { gitRefreshAgain = false; setTimeout(() => refreshGit(), 0); }
  }
}

byId('reload-patch').onclick = () => {
  closeReviewNoteEditor();
  chosenPatch?.selected.clear();
  refreshGit(true);
};

async function openPatch(cwd, entry, row, currentContent) {
  closeReviewNoteEditor();
  byId('reload-patch').hidden = true;
  const patch = { ...entry, cwd, selected: new Map(), rows: new Map(), order: [] };
  chosenPatch = patch;
  const area = byId('patch-lines');
  if (area.nextElementSibling?.classList.contains('discard-state')) area.nextElementSibling.remove();
  area.replaceChildren();
  byId('patch-float').hidden = true;
  byId('patch-title').textContent = entry.name;
  byId('patch-review').hidden = false;
  byId('file-history').open = false;
  byId('file-commits').replaceChildren();
  byId('line-attribution').textContent = '';
  byId('attach-chat').disabled = byId('attach-diff').disabled = true;
  byId('add-review-note').disabled = true;
  for (const file of byId('changes-list').querySelectorAll('.change-file')) file.setAttribute('aria-current', String(file === row));
  byId('patch-title').textContent = entry.name + ' · ' + ({ staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌' }[entry.kind] ?? '');
  let content;
  try { content = currentContent ?? await readReviewPatch(cwd,entry); patch.content = content; }
  catch (error) { if (chosenPatch === patch) area.textContent = error.message; return; }
  if (chosenPatch !== patch || cwd !== reviewCwd()) return;
  if (!/^@@ /m.test(content)) {
    area.textContent = content.trim() || '표시할 텍스트 변경이 없습니다.';
    return;
  }
  let oldLine, newLine;
  const fragment = document.createDocumentFragment();
  const wordRows = []; // G4a: 단어 단위 강조할 줄(짝지은 삭제·추가)
  const lines = content.split(/\r?\n/);
  for (const [index, text] of lines.slice(0, 2500).entries()) {
    if (text === '') continue; // only the split after the final newline; diff context lines start with a space
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
    const code = text[0];
    let number, oldNumber = '', newNumber = '';
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
    } else if (oldLine === undefined) {
      continue; // "diff --git", "index", "---", "+++" headers repeat what the title already says.
    } else {
      if (code === '-') { number = '−' + oldLine; oldNumber = oldLine++; }
      if (code === '+') { number = '+' + newLine; newNumber = newLine++; }
      if (code === ' ') { number = String(newLine); oldNumber = oldLine++; newNumber = newLine++; }
    }
    const line = document.createElement(number ? 'button' : 'div');
    line.className = 'patch-row' + (hunk ? ' hunk' : number && code === '+' ? ' add' : number && code === '-' ? ' remove' : '');
    line.dataset.position = newNumber ? 'n' + newNumber : oldNumber ? 'o' + oldNumber : '';
    line.dataset.index = String(index); // G4c: 헝크·줄 스테이징이 diff 안 위치로 patch를 만든다
    const before = document.createElement('span');
    before.className = 'patch-number';
    before.textContent = oldNumber;
    const after = document.createElement('span');
    after.className = 'patch-number';
    after.textContent = newNumber;
    const body = document.createElement('span');
    body.className = 'patch-code';
    body.textContent = hunk ? '@@ ' + (hunk[3].trim() || '변경 구간 ' + hunk[2] + '행부터') : text;
    wordRows.push({ type: hunk ? 'hunk' : code === '-' ? 'remove' : code === '+' ? 'add' : 'context', text, cell: body });
    line.append(before, after, body);
    if (number) {
      line.type = 'button';
      line.setAttribute('aria-pressed', 'false');
      const side = code === '-' ? 'old' : 'new';
      const lineNumber = side === 'old' ? oldNumber : newNumber;
      line.dataset.noteKey = side + ':' + lineNumber;
      patch.rows.set(line.dataset.noteKey, line);
      const choice = { index, label: number + '  ' + text, side, line: lineNumber, text, row: line };
      patch.order.push(choice);
      // 클릭은 한 줄을 켜고 끄고, Shift+클릭은 마지막으로 누른 줄부터 이 줄까지를 모두 고른다.
      line.onclick = event => {
        const anchor = patch.order.findIndex(item => item.index === patch.anchor);
        const here = patch.order.indexOf(choice);
        if (event.shiftKey && anchor >= 0) {
          getSelection()?.removeAllRanges();
          for (const item of patch.order.slice(Math.min(anchor, here), Math.max(anchor, here) + 1)) patch.selected.set(item.index, item);
        } else if (patch.selected.has(index)) patch.selected.delete(index);
        else patch.selected.set(index, choice);
        patch.anchor = index;
        for (const item of patch.order) item.row.setAttribute('aria-pressed', String(patch.selected.has(item.index)));
        byId('attach-chat').disabled = byId('attach-diff').disabled = !patch.selected.size;
        byId('add-review-note').disabled = !patch.selected.size;
        placePatchActions(patch, line);
        inspectPatchLine(patch, number, code);
      };
    }
    fragment.append(line);
  }
  if (lines.length > 2500) {
    const note = document.createElement('p');
    note.textContent = '처음 2,500줄을 표시합니다.';
    fragment.append(note);
  }
  window.diffView?.annotateWords(wordRows);
  for (const item of wordRows) {
    if (!item.words) continue;
    item.cell.replaceChildren(item.text[0]);
    for (const part of diffView.splitByRanges(item.text.slice(1), 0, item.words)) {
      if (!part.marked) { item.cell.append(part.text); continue; }
      const mark = document.createElement('mark');
      mark.className = 'diff-word';
      mark.textContent = part.text;
      item.cell.append(mark);
    }
  }
  area.append(fragment);
  renderInlineNotes(patch);
}

// 선택한 줄 옆에 뜨는 액션: 첨부·노트·선택 해제. 아래쪽 버튼과 같은 일을 하되 손이 덜 간다.
function placePatchActions(patch, row) {
  const bar = byId('patch-float');
  bar.hidden = !patch.selected.size;
  byId('patch-float-count').textContent = patch.selected.size + '줄';
  const discard = byId('patch-float').querySelector('[data-stage-action="discard"]');
  if (discard) {
    discard.textContent = patch.selected.size ? patch.selected.size + '줄 버리기…' : '버리기…';
    discard.ariaLabel = discard.title = patch.name + ' · 선택한 변경 ' + patch.selected.size + '줄 버리기…';
  }
  if (!patch.selected.size || !row) return;
  const area = byId('patch-lines');
  bar.style.top = Math.max(0, row.offsetTop - area.scrollTop + row.offsetHeight + 4) + 'px';
}
byId('patch-float-attach').onclick = () => { byId('attach-diff').click(); requestAnimationFrame(() => chosenPatch && placePatchActions(chosenPatch)); };
byId('patch-float-note').onclick = () => { byId('add-review-note').click(); requestAnimationFrame(() => chosenPatch && placePatchActions(chosenPatch)); };
byId('patch-float-clear').onclick = () => {
  const patch = chosenPatch;
  if (!patch) return;
  patch.selected.clear();
  for (const item of patch.order) item.row.setAttribute('aria-pressed', 'false');
  byId('attach-chat').disabled = byId('attach-diff').disabled = byId('add-review-note').disabled = true;
  placePatchActions(patch);
};
byId('patch-lines').addEventListener('scroll', () => { if (chosenPatch) placePatchActions(chosenPatch, chosenPatch.order.find(item => item.index === chosenPatch.anchor)?.row); });

async function inspectPatchLine(patch, number, code) {
  const output = byId('line-attribution');
  const request = Symbol();
  patch.blameRequest = request;
  if (patch.kind !== 'unstaged' || code === '-') {
    output.textContent = '이 줄은 파일 커밋 이력에서 확인할 수 있습니다.';
    return;
  }
  output.textContent = '줄 이력 확인 중…';
  try {
    const entry = await api.gitLineBlame(patch.cwd, patch.name, Number(number));
    if (chosenPatch !== patch || patch.blameRequest !== request) return;
    output.textContent = '아직 커밋되지 않은 줄입니다.';
    if (entry) {
      const summary = [entry.hash, entry.author, new Date(entry.time * 1000).toLocaleDateString('ko-KR'), entry.subject].join(' · ');
      output.replaceChildren(button(summary, () => showCommitDetails(patch.cwd, entry.hash)));
    }
  } catch {
    if (chosenPatch === patch && patch.blameRequest === request) output.textContent = '이 줄의 커밋 정보가 없습니다.';
  }
}

byId('file-history').ontoggle = async () => {
  const patch = chosenPatch;
  if (!byId('file-history').open || !patch || patch.loadingHistory) return;
  const output = byId('file-commits');
  patch.loadingHistory = true;
  output.textContent = '파일 이력 확인 중…';
  try {
    const entries = await api.gitFileHistory(patch.cwd, patch.name);
    if (chosenPatch !== patch) return;
    output.textContent = entries.length ? '' : '이 파일의 커밋 이력이 없습니다.';
    for (const entry of entries) {
      const row = button('', () => showCommitDetails(patch.cwd, entry.hash));
      row.className = 'file-commit';
      const summary = document.createElement('strong');
      summary.textContent = entry.subject;
      const detail = document.createElement('small');
      detail.textContent = [entry.hash, entry.author, entry.date].join(' · ');
      row.append(summary, detail);
      output.append(row);
    }
  } catch {
    if (chosenPatch === patch) output.textContent = '파일 이력을 읽지 못했습니다.';
  } finally { patch.loadingHistory = false; }
};

// 선택한 명령 결과·diff 줄을 활성 터미널(에이전트 TUI 포함)에 붙여 넣는다. Enter는 보내지 않는다.
byId('attach-terminal-results').onclick = () => {
  const text = selectedText();
  if (!text) return;
  window.ptyBridge.pasteToActiveTerminal('터미널 명령 결과\n\n' + text + '\n\n요청: ', { label: '명령 결과' }).catch(report);
};

// diff에서 고른 줄의 범위(path:L10-L20)와 내용을 넣는다. 에이전트가 파일을 직접 열어 볼 수 있게 경로를 앞에 둔다.
function selectedDiffReference(patch) {
  const lines = [...patch.selected].sort((a, b) => a[0] - b[0]).map(([, line]) => line);
  const numbers = lines.filter(line => line.side === 'new').map(line => Number(line.line)).filter(Number.isFinite);
  const range = numbers.length ? ':L' + Math.min(...numbers) + (numbers.length > 1 ? '-L' + Math.max(...numbers) : '') : '';
  return { range: patch.name + range, excerpt: lines.map(line => line.label).join('\n') };
}

function readWorkspaceChanges(cwd) {
  return api.gitStatus(cwd);
}

function readReviewPatch(cwd, entry) {
  if (entry.kind === 'base') return window.readBaseDiff(cwd,entry);
  return api.gitDiff(cwd,entry.name ?? entry.file,entry.kind);
}

async function freshSelection(patch) {
  if (!patch?.selected.size || patch !== chosenPatch) return false;
  const version = gitEpoch;
  const selection = [...patch.selected.keys()].join(',');
  const text = await readReviewPatch(patch.cwd,patch);
  if (patch !== chosenPatch || version !== gitEpoch || patch.cwd !== reviewCwd() ||
      selection !== [...patch.selected.keys()].join(',')) return false;
  if (text === patch.content) return true;
  byId('reload-patch').hidden = false;
  toast('선택한 변경이 달라졌습니다. 최신 변경을 다시 보세요.', {kind:'warn'});
  return false;
}

byId('attach-chat').onclick = event => {
  const patch = chosenPatch;
  if (!patch?.selected.size) return;
  const {left,top} = event.currentTarget.getBoundingClientRect();
  const chats = window.hermitAgentChat.activeChats;
  const matches = chat => terminalFolderKey(chat.getState().cwd) === terminalFolderKey(patch.cwd) && !chat.getState().worktree;
  const entries = [...chats.values()].filter(matches).map(chat => [
    (chat.tab.name || chat.getState().provider) + ' · ' + patch.cwd, async () => {
      try {
        if (!await freshSelection(patch) || chats.get(chat.chatId) !== chat || !matches(chat)) return;
        const {range,excerpt} = selectedDiffReference(patch);
        const bar = chat.composerBar;
        const before = bar.getValue();
        bar.setValue((before ? before + '\n\n' : '') + range + '\n\x60\x60\x60diff\n' + excerpt + '\n\x60\x60\x60');
        bar.textarea.dispatchEvent(new Event('input', {bubbles:true}));
        activateWorkAreaTab(chat.tab);
        bar.focus();
      } catch (error) { report(error); }
    }
  ]);
  if (!entries.length) return toast('같은 작업 폴더의 채팅을 먼저 여세요. · ' + patch.cwd, {kind:'info'});
  showContextMenu(entries,left,top,'첨부할 대화');
};

byId('attach-diff').onclick = async () => {
  if (!await freshSelection(chosenPatch).catch(report)) return;
  const { range, excerpt } = selectedDiffReference(chosenPatch);
  const kind = { staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌' }[chosenPatch.kind];
  window.ptyBridge.pasteToActiveTerminal('검토 대상: ' + range + (kind ? ' (' + kind + ')' : '') + '\n```diff\n' + excerpt + '\n```\n\n검토 메모: ',
    { label: 'diff 줄 ' + chosenPatch.selected.size + '개' }).catch(report);
};

// diff 크게 보기: 선택한 파일의 diff를 편집 영역의 diff 탭(한 줄·좌우, hunk 이동)으로 연다. 검토 패널은 그대로 둔다.
byId('expand-diff').onclick = () => {
  if (chosenPatch) window.openDiffTab(chosenPatch.cwd, chosenPatch).catch(report);
};
byId('refresh-git').onclick = () => refreshGit(true);
// 접힌 목록은 쉬고, 감시 중이거나 일반 폴더로 확인했으면 30초마다 보완한다.
let gitPollAt = 0, gitPollTimer = 0;
function pollGitChanges() {
  const interval = window.hermitGitStatusbar?.changesPollMs(true, gitWatching && gitWatchedCwd === gitReviewCwd, gitNotRepo);
  const now = Date.now();
  if (now - gitPollAt < (interval ?? 5000)) return;
  gitPollAt = now;
  refreshGit();
}
function syncGitPoll() {
  const panel = byId('results-panel');
  const visible = !document.hidden && panel.dataset.review === 'changes' && panel.dataset.collapsed !== 'true';
  if (visible && !gitPollTimer) gitPollTimer = setInterval(pollGitChanges, 5000);
  if (!visible && gitPollTimer) { clearInterval(gitPollTimer); gitPollTimer = 0; }
}
new MutationObserver(syncGitPoll).observe(byId('results-panel'), { attributes: true, attributeFilter: ['data-review', 'data-collapsed'] });
document.addEventListener('visibilitychange', () => { syncGitPoll(); if (!document.hidden) refreshGit(); });
syncGitPoll();
let panelRefreshTimer, reviewOwner;
// 탭 객체의 동일성은 유지하되 닫힌 탭의 터미널 버퍼를 붙잡지 않는다.
const reviewTabKeys = new WeakMap();
function reviewTabKey(tab) {
  if (!tab) return null;
  if (!reviewTabKeys.has(tab)) reviewTabKeys.set(tab, Symbol());
  return reviewTabKeys.get(tab);
}
onWorkspacePanelFocus = (switchOnly = false) => {
  const task = focusedPanel.workArea?.current?.task;
  if (task) {
    scheduleMarkTaskSeen(task);
    if (task !== selectedTask) {
      selectTaskFocus(task);
    }
  }
  // 변경 목록에서 연 diff 탭이 앞에 오면 터미널 탭이 아니어서 주인이 그 diff 탭으로 바뀌었고, 검토 상태를 지워(resetGit)
  // 방금 연 파일의 선택 표시와 목록이 사라졌다(9e-review-views). diff 탭은 주인을 바꾸지 않는다(폴더가 바뀌면 아래에서 여전히 지운다).
  const currentTab = focusedPanel.workArea?.current;
  const owner = window.hermitReviewPin?.pinnedId() ?? focusedPanel.terminalTab?.activePane?.id ?? (currentTab?.diffEntry && reviewOwner ? reviewOwner : reviewTabKey(currentTab));
  if (reviewOwner !== owner || reviewCwd() !== gitReviewCwd) {
    reviewOwner = owner;
    resetGit(switchOnly);
  }
  clearTimeout(panelRefreshTimer);
  const refresh = () => {
    tasksSidebar();
    renderPlanner();
    updateExportButtons();
    window.filesRootMaybeChanged?.();
    window.hermitGitStatusbar?.refresh();
    window.hermitReviewHeader?.render();
  };
  if (switchOnly === true) panelRefreshTimer = setTimeout(refresh,130);
  else refresh();
};

