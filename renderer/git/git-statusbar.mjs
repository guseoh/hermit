// 상태바 Git 칩 + 브랜치 메뉴(G1) + 동기화 메뉴(G2).
// renderer/workspace를 키우지 않고 독립 ES 모듈로 둔다.
import { agoText } from '../core/time-format.mjs';
import { branchPollMs, changesPollMs, quietMs as QUIET_MS } from '../core/git-poll.mjs';
const AUTO_FETCH_MS = 10 * 60 * 1000;

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = window.workbench;
  const bar = document.getElementById('agent-usage');
  const chip = document.createElement('div');
  chip.id = 'git-status-chip';
  chip.className = 'git-status-chip';
  chip.hidden = true;

  const branchBtn = document.createElement('button');
  branchBtn.type = 'button';
  branchBtn.className = 'git-chip-btn git-chip-branch';
  branchBtn.setAttribute('aria-haspopup', 'dialog');
  const branchIcon = document.createElement('span');
  branchIcon.className = 'git-chip-icon';
  if (typeof window.setPanelIcon === 'function') window.setPanelIcon(branchIcon, 'branch');
  const branchLabel = document.createElement('span');
  branchLabel.className = 'git-chip-label';
  branchBtn.append(branchIcon, branchLabel);

  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'git-chip-btn git-chip-sync';
  syncBtn.setAttribute('aria-haspopup', 'dialog');
  syncBtn.title = '원격 동기화 (가져오기 · 푸시 · 원격 확인)';

  const dirtyBtn = document.createElement('button');
  dirtyBtn.type = 'button';
  dirtyBtn.className = 'git-chip-btn git-chip-dirty';
  dirtyBtn.title = '변경사항 패널 열기';
  dirtyBtn.onclick = () => window.openReview?.('changes');

  chip.append(branchBtn, syncBtn, dirtyBtn);
  bar?.prepend(chip);

  const branchPopover = document.createElement('div');
  branchPopover.id = 'git-branch-popover';
  branchPopover.className = 'git-popover';
  branchPopover.popover = 'auto';
  branchPopover.setAttribute('role', 'dialog');
  branchPopover.setAttribute('aria-label', 'Git 브랜치');
  document.body.append(branchPopover);

  const syncPopover = document.createElement('div');
  syncPopover.id = 'git-sync-popover';
  syncPopover.className = 'git-popover git-sync-popover';
  syncPopover.popover = 'auto';
  syncPopover.setAttribute('role', 'dialog');
  syncPopover.setAttribute('aria-label', 'Git 동기화');
  document.body.append(syncPopover);

  let currentCwd = null;
  let info = null;
  let lastFetchAt = 0;
  let busy = false;
  let pendingDirtyTarget = null;
  // G3: 메뉴 맨 위 계정 줄. git-identity는 main에서 5분 캐시한다.
  let identity = null;
  let identityRoot = null;
  async function loadIdentity(force = false) {
    const root = info?.root;
    if (!root || !api.gitIdentity) { identity = null; identityRoot = null; return null; }
    if (!force && identity && identityRoot === root) return identity;
    try {
      const expected = window.hermitGitIdentityPrefs?.expectedFor(root) ?? '';
      const next = await api.gitIdentity(root, { expected });
      if (info?.root !== root) return identity;
      identity = next;
      identityRoot = root;
    } catch { identity = null; identityRoot = root; }
    return identity;
  }

  function accountRow() {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'git-pop-item git-pop-account';
    const name = document.createElement('span');
    name.className = 'git-pop-name';
    name.textContent = identity?.summary || '계정 확인 중…';
    const meta = document.createElement('span');
    meta.className = 'git-pop-meta';
    const count = identity?.warnings?.length ?? 0;
    meta.textContent = count ? '⚠ ' + count : '';
    if (count) row.dataset.severity = 'warn';
    row.append(name, meta);
    row.title = identity ? [identity.summary, ...(identity.warnings ?? []).map(item => '⚠ ' + item.text), 'Git 개요에서 자세히 보기'].join('\n') : '';
    row.disabled = typeof window.openGitOverview !== 'function';
    row.onclick = () => { branchPopover.hidePopover(); window.openGitOverview?.({ cwd: currentCwd }); };
    return row;
  }

  function activeCwd() {
    return window.reviewCwd?.() ?? null;
  }

  const formatAgo = at => agoText(at);

  // 긴 브랜치 이름은 앞(종류)과 끝(주제)을 남기고 가운데를 줄인다. 전체 이름은 title과 브랜치 메뉴에서 읽는다.
  function middle(text, max = 34) {
    const value = String(text ?? '');
    if (value.length <= max) return value;
    const head = Math.ceil((max - 1) / 2);
    return value.slice(0, head) + '…' + value.slice(value.length - (max - 1 - head));
  }

  function renderChip() {
    if (!info?.root) {
      chip.hidden = true;
      return;
    }
    chip.hidden = false;
    if (info.inProgress) {
      branchBtn.dataset.severity = 'critical';
      branchLabel.textContent = `${info.inProgress} 중${info.conflictCount ? ` · 충돌 ${info.conflictCount}` : ''}`;
      branchBtn.title = `${info.inProgress} 진행 중 — 클릭해 변경 패널에서 확인`;
    } else if (info.detached) {
      branchBtn.dataset.severity = 'warn';
      branchLabel.textContent = `${middle(info.current, 24)} (분리됨)`;
      branchBtn.title = '분리된 HEAD · 브랜치 메뉴 (Ctrl+Shift+B)';
    } else {
      delete branchBtn.dataset.severity;
      branchLabel.textContent = middle(info.current || 'HEAD');
      branchBtn.title = `브랜치: ${info.current} · 전환/생성 (Ctrl+Shift+B)` + (lastFetchAt ? ` · 원격 확인 ${formatAgo(lastFetchAt)}` : '');
    }

    const syncParts = [];
    if (info.ahead) syncParts.push(`↑${info.ahead}`);
    if (info.behind) syncParts.push(`↓${info.behind}`);
    if (syncParts.length) {
      syncBtn.textContent = syncParts.join(' ');
    } else if (info.hasUpstream) {
      syncBtn.textContent = '';
      if (typeof window.setPanelIcon === 'function') window.setPanelIcon(syncBtn, 'arrow-up-down');
      else syncBtn.textContent = '⇅';
    } else {
      syncBtn.textContent = '게시 안 됨';
    }
    syncBtn.hidden = !!info.inProgress;

    dirtyBtn.hidden = !info.dirtyCount;
    dirtyBtn.textContent = info.conflictCount ? `⚠${info.conflictCount}` : `●${info.dirtyCount}`;
    if (info.conflictCount) dirtyBtn.dataset.severity = 'critical';
    else delete dirtyBtn.dataset.severity;
  }

  function placePopover(pop, anchor) {
    pop.style.left = '0px';
    pop.style.top = '0px';
    pop.showPopover();
    const rect = anchor.getBoundingClientRect();
    const size = pop.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(rect.left, innerWidth - size.width - 8)) + 'px';
    pop.style.top = Math.max(8, rect.top - size.height - 6) + 'px';
  }

  async function doCheckout(options) {
    if (!currentCwd || busy) return;
    if (info?.dirtyCount > 0 && !options.forceDirty) {
      pendingDirtyTarget = options;
      renderBranchPopover();
      return;
    }
    busy = true;
    try {
      if (options.stashFirst) {
        await api.gitStashPush(currentCwd, { message: `브랜치 전환 전 자동 보관 (${info.current})`, includeUntracked: true });
      }
      await api.gitCheckout(currentCwd, options);
      pendingDirtyTarget = null;
      branchPopover.hidePopover();
      await refresh(true);
      window.refreshGit?.(true);
      const label = options.create ? `새 브랜치 ${options.branch}로 전환했습니다` : `${options.branch ?? options.trackRemote}로 전환했습니다`;
      window.toast?.(label, { kind: 'info', timeout: 3000 });
    } catch (error) {
      window.report?.(error);
    } finally {
      busy = false;
    }
  }

  async function doFetch(quiet = false) {
    if (!currentCwd || busy) return;
    busy = true;
    try {
      await api.gitFetch(currentCwd);
      lastFetchAt = Date.now();
      await refresh(true);
      if (!quiet) window.toast?.('원격 확인을 완료했습니다', { kind: 'info', timeout: 2500 });
    } catch (error) {
      if (!quiet) window.report?.(error);
    } finally {
      busy = false;
      if (branchPopover.matches(':popover-open')) renderBranchPopover();
      if (syncPopover.matches(':popover-open')) renderSyncPopover();
    }
  }

  function renderBranchPopover(query = '') {
    branchPopover.replaceChildren();
    if (!info?.root) return;

    const account = accountRow();
    branchPopover.append(account);
    if (!identity || identityRoot !== info.root) loadIdentity().then(() => {
      if (branchPopover.matches(':popover-open') && account.isConnected) account.replaceWith(accountRow());
    });

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'git-pop-search';
    input.placeholder = '브랜치 찾기 또는 새 이름';
    input.setAttribute('aria-label', '브랜치 찾기 또는 새 이름');
    input.value = query;
    branchPopover.append(input);

    if (pendingDirtyTarget) {
      const warn = document.createElement('div');
      warn.className = 'git-pop-inline-confirm';
      const p = document.createElement('p');
      p.textContent = `변경 ${info.dirtyCount}개가 있습니다.`;
      const btns = document.createElement('div');
      btns.className = 'git-pop-inline-actions';
      const stashGo = document.createElement('button');
      stashGo.type = 'button';
      stashGo.className = 'primary';
      stashGo.textContent = '잠시 보관하고 전환';
      stashGo.onclick = () => doCheckout({ ...pendingDirtyTarget, forceDirty: true, stashFirst: true });
      const bringGo = document.createElement('button');
      bringGo.type = 'button';
      bringGo.textContent = '가져가서 전환';
      bringGo.onclick = () => doCheckout({ ...pendingDirtyTarget, forceDirty: true });
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'ghost';
      cancel.textContent = '취소';
      cancel.onclick = () => { pendingDirtyTarget = null; renderBranchPopover(input.value); };
      btns.append(stashGo, bringGo, cancel);
      warn.append(p, btns);
      branchPopover.append(warn);
    }

    const list = document.createElement('div');
    list.className = 'git-pop-list';
    branchPopover.append(list);

    const fill = needle => {
      list.replaceChildren();
      const q = needle.trim().toLowerCase();
      const locals = (info.local ?? []).filter(b => !q || b.name.toLowerCase().includes(q));
      const remotes = (info.remote ?? []).filter(b => !q || b.name.toLowerCase().includes(q));

      for (const b of locals.slice(0, 18)) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'git-pop-item';
        const otherWt = b.worktreePath && !b.current;
        if (otherWt) row.classList.add('is-muted');
        const mark = document.createElement('span');
        mark.className = 'git-pop-check';
        mark.textContent = b.current ? '✓' : '';
        const name = document.createElement('span');
        name.className = 'git-pop-name';
        name.textContent = b.name;
        const meta = document.createElement('span');
        meta.className = 'git-pop-meta';
        meta.textContent = b.current
          ? [info.ahead && `↑${info.ahead}`, info.behind && `↓${info.behind}`].filter(Boolean).join(' ')
          : otherWt ? 'worktree' : (b.name === info.baseBranch ? '기준' : '');
        row.append(mark, name, meta);
        row.disabled = b.current || otherWt;
        row.onclick = () => doCheckout({ branch: b.name });
        list.append(row);
      }

      if (remotes.length && (q || locals.length < 8)) {
        const sep = document.createElement('div');
        sep.className = 'git-pop-heading';
        sep.textContent = `원격 브랜치 (${remotes.length})`;
        list.append(sep);
        for (const r of remotes.slice(0, 12)) {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'git-pop-item';
          row.innerHTML = `<span class="git-pop-check"></span><span class="git-pop-name"></span><span class="git-pop-meta">원격</span>`;
          row.querySelector('.git-pop-name').textContent = r.name;
          row.onclick = () => doCheckout({ trackRemote: r.name });
          list.append(row);
        }
      }

      const trimmed = needle.trim();
      const exact = (info.local ?? []).some(b => b.name === trimmed);
      if (trimmed && !exact) {
        const createRow = document.createElement('button');
        createRow.type = 'button';
        createRow.className = 'git-pop-item git-pop-create';
        createRow.textContent = `＋ "${trimmed}" 새 브랜치 만들기 (${info.baseBranch}에서)`;
        createRow.onclick = () => doCheckout({ branch: trimmed, create: true, startPoint: info.baseBranch });
        list.append(createRow);
      }

      const foot = document.createElement('div');
      foot.className = 'git-pop-footer';
      const fetchRow = document.createElement('button');
      fetchRow.type = 'button';
      fetchRow.className = 'git-pop-item';
      fetchRow.textContent = '원격 확인' + (lastFetchAt ? ` · ${formatAgo(lastFetchAt)}` : '');
      fetchRow.onclick = () => doFetch(false);
      foot.append(fetchRow);
      // 고도화 §6.2: Git 개요 탭(계정·잔디·워크트리·그래프)
      if (typeof window.openGitOverview === 'function') {
        const overviewRow = document.createElement('button');
        overviewRow.type = 'button';
        overviewRow.className = 'git-pop-item git-pop-overview';
        overviewRow.textContent = 'Git 개요';
        overviewRow.onclick = () => { branchPopover.hidePopover(); window.openGitOverview({ cwd: currentCwd }); };
        foot.append(overviewRow);
      }
      list.append(foot);
    };

    input.oninput = () => fill(input.value);
    input.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        list.querySelector('button:not(:disabled)')?.click();
      }
    };
    fill(query);
    requestAnimationFrame(() => input.focus());
  }

  function renderSyncPopover() {
    syncPopover.replaceChildren();
    if (!info?.root) return;

    const addAction = (label, meta, run, disabled = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'git-pop-item';
      btn.disabled = disabled || busy;
      const a = document.createElement('span');
      a.className = 'git-pop-name';
      a.textContent = label;
      const b = document.createElement('span');
      b.className = 'git-pop-meta';
      b.textContent = meta;
      btn.append(a, b);
      btn.onclick = run;
      syncPopover.append(btn);
    };

    addAction('가져오기 (fast-forward)', info.behind ? `↓${info.behind}` : '', async () => {
      syncPopover.hidePopover();
      const res = await api.gitPullFf(currentCwd).catch(error => { window.report?.(error); return null; });
      if (!res) return;
      if (res.diverged) {
        window.toast?.(res.error, { kind: 'warn', timeout: 6000 });
      } else {
        await refresh(true);
        window.refreshGit?.(true);
        window.toast?.('원격 변경을 가져왔습니다', { kind: 'info', timeout: 3000 });
      }
    }, !info.hasUpstream);

    addAction('푸시', info.ahead ? `↑${info.ahead}` : (info.hasUpstream ? '' : '게시'), async () => {
      syncPopover.hidePopover();
      const ok = await window.confirmAction?.({
        title: `${info.current} 브랜치를 푸시할까요?`,
        target: `${info.current} → origin/${info.current}`,
        result: info.ahead ? `로컬 커밋 ${info.ahead}개를 원격 저장소에 올립니다.` : '원격 저장소에 브랜치를 게시합니다.',
        confirmLabel: '푸시'
      });
      if (!ok) return;
      try {
        await api.gitPush(currentCwd);
        await refresh(true);
        window.refreshGit?.(true);
        window.toast?.('원격 저장소에 푸시했습니다', { kind: 'info', timeout: 3000 });
      } catch (error) { window.report?.(error); }
    });

    addAction('원격 확인', lastFetchAt ? formatAgo(lastFetchAt) : '', () => {
      syncPopover.hidePopover();
      return doFetch(false);
    });
  }

  branchBtn.onclick = () => {
    if (info?.inProgress) { window.openReview?.('changes'); return; }
    if (branchPopover.matches(':popover-open')) { branchPopover.hidePopover(); return; }
    pendingDirtyTarget = null;
    renderBranchPopover();
    placePopover(branchPopover, branchBtn);
  };

  syncBtn.onclick = () => {
    if (syncPopover.matches(':popover-open')) { syncPopover.hidePopover(); return; }
    renderSyncPopover();
    placePopover(syncPopover, syncBtn);
  };

  let askedAt = 0, generation = 0, loading = false;
  const changesShown = () => {
    const panel = document.getElementById('results-panel');
    return panel?.dataset.review === 'changes' && panel.dataset.collapsed !== 'true';
  };
  async function refresh(force = false) {
    const cwd = activeCwd();
    if (!cwd) { generation++; info = null; currentCwd = null; if (!chip.hidden) renderChip(); return; }
    if (!force && cwd === currentCwd && (info || loading)) return;
    const request = ++generation;
    // 다른 폴더로 옮겼으면 조회가 끝날 때까지 이전 작업의 브랜치를 지금 값처럼 보이지 않는다.
    if (cwd !== currentCwd) { info = null; renderChip(); }
    currentCwd = cwd;
    askedAt = Date.now();
    loading = true;
    if (!changesShown()) ensureGitWatch(cwd); // 변경 패널이 보이면 그쪽이 감시를 정한다
    try {
      const next = await api.gitBranches(cwd);
      if (request !== generation || cwd !== activeCwd()) return;
      info = next;
      if (next?.root || !chip.hidden) renderChip();
    } catch {
      if (request !== generation || cwd !== activeCwd()) return;
      info = null;
      renderChip();
    } finally { if (request === generation) loading = false; }
  }

  // 창이 숨은 동안에는 읽지 않는다(보이면 아래에서 한 번 읽는다). 변경 패널이 접혀 있으면 파일이 계속 바뀌어도 QUIET_MS에 한 번만 읽는다.
  let changeTimer = 0;
  api.onGitChanged?.(() => {
    if (document.hidden || changeTimer) return;
    const wait = changesShown() ? 0 : askedAt + QUIET_MS - Date.now();
    if (wait <= 0) refresh(true);
    else changeTimer = setTimeout(() => { changeTimer = 0; if (!document.hidden) refresh(true); }, wait);
  });
  // 기대 이메일을 바꾸면 경고를 다시 계산한다.
  document.addEventListener('hermit-git-identity-prefs', () => { identity = null; });
  // 포커스한 터미널이 다른 폴더면 그 폴더의 Git 정보로 바꾼다(같은 폴더면 조회하지 않는다).
  let focusTimer = 0;
  document.addEventListener('focusin', () => { clearTimeout(focusTimer); focusTimer = setTimeout(() => refresh(), 150); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  // 같은 폴더를 감시 중이면 바뀔 때 알림이 온다. 놓친 변경만 30초마다 확인한다(그때마다 Git을 띄운다).
  const watched = () => gitWatching && gitWatchedCwd === currentCwd;
  setInterval(() => {
    if (!document.hidden && (currentCwd || activeCwd()) && Date.now() - askedAt >= branchPollMs(info, watched(), changesShown()) - 500) refresh(true);
  }, QUIET_MS);
  // 10분마다 자동 원격 확인(창이 보일 때, 현재 저장소 하나만)
  setInterval(() => {
    if (!document.hidden && currentCwd && info?.root && Date.now() - lastFetchAt >= AUTO_FETCH_MS) {
      doFetch(true);
    }
  }, 60 * 1000);

  setTimeout(() => refresh(), 1200); // 그사이 읽었으면 다시 읽지 않는다

  window.hermitGitStatusbar = {
    changesPollMs,
    refresh,
    openBranchMenu: () => branchBtn.click(),
    openSyncMenu: () => syncBtn.click(),
    get current() { return info; },
    get identity() { return identity; },
    loadIdentity
  };
}
