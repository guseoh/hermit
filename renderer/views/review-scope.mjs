// Phase 3: 변경 탭의 검토 범위와 파일별 검토 상태.
// - 범위: '미커밋'(HEAD → 작업 트리, 기존 스테이징·작업 트리 묶음 그대로) 또는 '기준 대비'(기준 브랜치와의 공통 조상 → 작업 트리).
// - 파일마다 "검토함"을 표시하면 그때의 변경 지문(기준 blob + 작업 트리 blob)을 저장한다. 표시한 뒤 파일이 다시 바뀌면
//   지문이 달라져 "다시 검토"로 바뀐다. 저장 키는 저장소(worktree) 경로·범위·기준·파일 이름이라 worktree마다 따로 센다.
// - 머리줄에 검토 진행(검토 n/m · 다시 k), 기준 커밋과 대상 폴더를 보여 준다. "남은 것만"을 켜면 검토한 파일을 숨긴다.
const marksKey = 'hermit-review-marks-v1';
const scopeKey = 'hermit-review-scope-v1';
const pendingKey = 'hermit-review-pending-only-v1';
const compareKey = 'hermit-review-compare-v1';
// G4d: 비교 대상. 미커밋·기준 대비는 예전 그대로, 세션 기준점·커밋 비교를 더했다.
export const scopeOptions = [
  ['uncommitted', '미커밋', '커밋하지 않은 변경(HEAD → 작업 트리)'],
  ['branch', '기준 대비', '기준 브랜치와의 공통 조상 → 작업 트리(커밋한 변경 포함)'],
  ['session', '세션 기준점', '이 세션(에이전트 실행)을 시작할 때 남긴 체크포인트 → 작업 트리'],
  ['compare', '커밋 비교', '커밋·브랜치 A → B(또는 작업 트리)']
];
const scopeValues = scopeOptions.map(([value]) => value);

// 범위 목록 머리와 빈 목록 문구.
export function scopeHeading(result) {
  const count = result.files?.length ?? 0;
  if (result.scope === 'session') return (result.fallback ? '폴더 전체 변경 ' : '세션 기준점 이후 ') + count;
  if (result.scope === 'compare') return (result.baseRef ?? '') + ' ' + count;
  return (result.baseRef ?? '') + ' 대비 ' + count;
}

export function scopeEmpty(result) {
  if (result.scope === 'session') return result.fallback ? '바뀐 파일이 없습니다.' : '세션 기준점 이후 바뀐 파일이 없습니다.';
  if (result.scope === 'compare') return (result.baseRef ?? '') + ' 사이에 바뀐 파일이 없습니다.';
  return (result.baseRef ?? '기준 브랜치') + ' 대비 바뀐 파일이 없습니다.';
}
const maxMarks = 4000;
const emptyTreeId = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export function markKey(result, name) {
  return [result.root, result.scope, result.baseRef ?? '', name].join('|');
}

// todo: 아직 표시 안 함, reviewed: 표시한 뒤 그대로, stale: 표시한 뒤 다시 바뀜.
export function reviewState(marks, result, file) {
  const saved = marks[markKey(result, file.name)];
  return !saved ? 'todo' : saved === file.fingerprint ? 'reviewed' : 'stale';
}

export function summarize(marks, result) {
  const counts = { total: 0, reviewed: 0, stale: 0, todo: 0 };
  for (const file of result?.files ?? []) {
    counts.total++;
    counts[reviewState(marks, result, file)]++;
  }
  return counts;
}

export function progressText(counts) {
  if (!counts.total) return '';
  return '검토 ' + counts.reviewed + '/' + counts.total + (counts.stale ? ' · 다시 검토 ' + counts.stale : '');
}

// 오래된 표시부터 지워 maxMarks개만 남긴다(객체의 삽입 순서 = 표시한 순서).
export function pruneMarks(marks, limit = maxMarks) {
  const keys = Object.keys(marks);
  if (keys.length <= limit) return marks;
  const kept = {};
  for (const key of keys.slice(keys.length - limit)) kept[key] = marks[key];
  return kept;
}

export function toggleMark(marks, result, file) {
  const key = markKey(result, file.name);
  const next = { ...marks };
  if (reviewState(marks, result, file) === 'reviewed') delete next[key];
  else { delete next[key]; next[key] = file.fingerprint; }
  return pruneMarks(next);
}

if (typeof document !== 'undefined') setup();

function setup() {
  const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  let marks = readJson(marksKey, {});
  const savedScope = localStorage.getItem(scopeKey);
  let scope = scopeValues.includes(savedScope) ? savedScope : 'uncommitted';
  let compare = readJson(compareKey, { from: '', to: 'worktree' });
  if (typeof compare?.from !== 'string' || typeof compare?.to !== 'string') compare = { from: '', to: 'worktree' };
  let runTarget = null; // D3: '이 실행의 변경 보기'로 고른 패인 { paneId, checkpoint, label }
  let pendingOnly = localStorage.getItem(pendingKey) === 'true';
  let current; // { cwd, result }
  let epoch = 0;

  const toolbar = document.querySelector('#changes-view .changes-toolbar');
  const bar = document.createElement('div');
  bar.className = 'review-scope-bar';
  const modes = document.createElement('select');
  modes.className = 'review-scope-select';
  modes.id = 'review-scope';
  modes.setAttribute('aria-label', '비교 대상');
  for (const [value, label, title] of scopeOptions) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    option.title = title;
    modes.append(option);
  }
  modes.onchange = () => setScope(modes.value);
  // 커밋 비교: 시작(커밋·브랜치) → 끝(커밋·브랜치, 비우면 작업 트리).
  const compareBar = document.createElement('form');
  compareBar.className = 'review-compare';
  const fromInput = document.createElement('input');
  fromInput.className = 'review-compare-from';
  fromInput.placeholder = '시작 커밋·브랜치';
  fromInput.setAttribute('aria-label', '비교 시작 커밋 또는 브랜치');
  const arrow = document.createElement('span');
  arrow.textContent = '→';
  arrow.setAttribute('aria-hidden', 'true');
  const toInput = document.createElement('input');
  toInput.className = 'review-compare-to';
  toInput.placeholder = '작업 트리';
  toInput.setAttribute('aria-label', '비교 끝 커밋 또는 브랜치(비우면 작업 트리)');
  for (const input of [fromInput, toInput]) { input.spellcheck = false; input.autocomplete = 'off'; input.maxLength = 200; }
  const compareGo = document.createElement('button');
  compareGo.type = 'submit';
  compareGo.textContent = '비교';
  compareBar.append(fromInput, arrow, toInput, compareGo);
  compareBar.onsubmit = event => {
    event.preventDefault();
    setCompare({ from: fromInput.value.trim(), to: toInput.value.trim() || 'worktree' });
  };
  const progress = document.createElement('small');
  progress.id = 'review-progress';
  progress.setAttribute('aria-live', 'polite');
  const pending = button('남은 것만', () => {
    pendingOnly = !pendingOnly;
    localStorage.setItem(pendingKey, String(pendingOnly));
    syncControls();
  });
  pending.id = 'review-pending-only';
  pending.className = 'review-pending-only';
  pending.title = '검토함으로 표시하고 그 뒤 바뀌지 않은 파일을 숨깁니다';
  const info = document.createElement('div');
  info.id = 'review-scope-info';
  info.className = 'review-scope-info';
  bar.append(modes, progress, pending);
  toolbar.after(bar, compareBar, info);
  // 새 화면: 범위·검토 수·줄 수를 한 줄로 합친다(설계 H-4). 이전 화면이면 두 줄로 돌려놓는다.
  function placeControls() {
    const next = window.hermitUi?.isNext();
    if (next) { toolbar.prepend(modes); toolbar.querySelector('#git-branch').after(progress); toolbar.querySelector('#refresh-git').before(pending); }
    else bar.append(modes, progress, pending);
    bar.hidden = Boolean(next);
  }
  placeControls();
  document.addEventListener('hermit-ui-change', placeControls);

  function syncControls() {
    modes.value = scope;
    compareBar.hidden = scope !== 'compare';
    fromInput.value = compare.from;
    toInput.value = compare.to === 'worktree' ? '' : compare.to;
    pending.setAttribute('aria-pressed', String(pendingOnly));
    byId('changes-list').dataset.pendingOnly = String(pendingOnly);
    byId('changes-view').dataset.reviewScope = scope;
  }

  function setCompare(next) {
    compare = { from: String(next.from ?? '').slice(0, 200), to: String(next.to || 'worktree').slice(0, 200) };
    try { localStorage.setItem(compareKey, JSON.stringify(compare)); } catch { /* 저장 공간 부족 */ }
    setScope('compare', true);
  }

  // 세션 기준점: '이 실행의 변경 보기'로 고른 패인이 지금 검토 대상이면 그 기준점, 아니면 변경 탭의 기준점 찾기(U4-D)를 따른다.
  function sessionCheckpoint() {
    const pinned = window.hermitReviewPin?.getPane?.();
    if (runTarget && runTarget.paneId !== (pinned ?? currentPane())?.id) runTarget = null;
    if (runTarget && panes.has(runTarget.paneId)) return runTarget.checkpoint;
    const found = window.hermitChangesSession?.findBaselineCheckpoint?.();
    return found?.ref && found.taskId ? { taskId: found.taskId, ref: found.ref } : null;
  }

  function requestOptions() {
    if (scope === 'session') { const checkpoint = sessionCheckpoint(); return { scope, ...(checkpoint ? { checkpoint } : {}) }; }
    if (scope === 'compare') return { scope, from: compare.from, to: compare.to };
    return { scope };
  }

  function setScope(value, force = false) {
    if (!scopeValues.includes(value)) value = 'uncommitted';
    if (value === scope && !force) return;
    chosenPatch = openedChange = undefined;
    byId('patch-review').hidden = true;
    scope = value;
    window.hermitChangesSession?.renderSummary(null);
    byId('review-changes-count').textContent = '';
    byId('git-branch').textContent = '변경 확인 중…';
    localStorage.setItem(scopeKey, scope);
    current = undefined;
    epoch++;
    syncControls();
    info.textContent = '';
    progress.textContent = '';
    byId('changes-list').replaceChildren();
    lastSnapshot = undefined;
    refreshGit(true);
  }

  function saveMarks() {
    try { localStorage.setItem(marksKey, JSON.stringify(marks)); } catch { /* 저장 공간이 차면 이번 표시만 잃는다 */ }
  }

  function renderInfo(result) {
    info.replaceChildren();
    info.title = result.root ?? '';
    if (result.error) { info.textContent = result.error; info.dataset.error = 'true'; return; }
    delete info.dataset.error;
    const short = value => value ? value.slice(0, 8) : '없음';
    const folder = (result.root ?? '').split(/[\\/]/).at(-1);
    let parts;
    if (scope === 'branch') parts = [result.baseRef + ' 기준', '공통 조상 ' + short(result.mergeBase), (result.branch || 'HEAD') + ' ' + short(result.head)];
    else if (scope === 'session') parts = result.fallback ? ['기준점 없음 · 폴더 전체 변경', 'HEAD ' + short(result.head)]
      : ['세션 기준점 ' + short(result.baseCommit), (runTarget?.label ? runTarget.label + ' · ' : '') + (result.branch || 'HEAD')];
    else if (scope === 'compare') parts = [result.baseRef, short(result.baseCommit) + ' → ' + (result.targetCommit ? short(result.targetCommit) : '작업 트리')];
    else parts = ['HEAD ' + short(result.head) + ' 기준', result.branch || '분리된 HEAD'];
    for (const [index, text] of [...parts, folder].entries()) {
      const span = document.createElement('span');
      span.textContent = text;
      if (index === parts.length) span.className = 'review-scope-folder';
      info.append(span);
    }
    // D3: 같은 폴더(공유 checkout)에서 다른 에이전트 실행이 돌고 있으면 그 변경이 섞일 수 있다.
    if (scope === 'session' && sharedRuns(result.root)) {
      const warn = document.createElement('span');
      warn.className = 'review-scope-warn';
      warn.textContent = '다른 실행의 변경이 섞일 수 있음';
      info.prepend(warn);
    }
  }

  function sharedRuns(root) {
    if (!root || typeof panes === 'undefined') return false;
    const norm = value => String(value ?? '').replaceAll(String.fromCharCode(92), '/').replace(/[/]+$/, '').toLowerCase();
    const base = norm(root);
    const own = runTarget?.paneId ?? window.hermitReviewPin?.getPane?.()?.id ?? (typeof currentPane === 'function' ? currentPane()?.id : null);
    let count = 0;
    for (const pane of panes.values()) {
      if (pane.id === own || !(pane.agentName || pane.tab?.task)) continue;
      const folder = norm(pane.promptDirectory || pane.cwd);
      if (folder === base || folder.startsWith(base + '/')) count++;
    }
    return count > 0;
  }

  function markButton(file, result) {
    const mark = button('', () => {
      marks = toggleMark(marks, result, file);
      saveMarks();
      decorate();
    });
    mark.className = 'stage-toggle review-mark';
    setPanelIcon(mark, 'check');
    return mark;
  }

  function applyState(line, file, result) {
    const state = file ? reviewState(marks, result, file) : 'todo';
    line.dataset.review = state;
    let mark = line.querySelector('.review-mark');
    if (!file) { mark?.remove(); return; }
    if (!mark) {
      mark = markButton(file, result);
      line.querySelector('.change-file').after(mark);
    } else mark.onclick = () => { marks = toggleMark(marks, result, file); saveMarks(); decorate(); };
    mark.setAttribute('aria-pressed', String(state === 'reviewed'));
    const label = state === 'reviewed' ? '검토함 (누르면 표시 해제)' : state === 'stale' ? '검토한 뒤 다시 바뀜 — 다시 검토' : '검토함으로 표시';
    mark.title = mark.ariaLabel = file.name + ' ' + label;
  }

  // 지금 목록의 행마다 검토 상태를 붙이고 진행 표시를 고친다.
  function decorate() {
    const result = current?.result;
    if (!result || current.cwd !== reviewCwd()) return;
    const byName = new Map(result.files.map(file => [file.name, file]));
    for (const line of byId('changes-list').querySelectorAll('.change-row')) {
      const name = line.querySelector('.change-file')?.dataset.file;
      if (name !== undefined) applyState(line, byName.get(name), result);
    }
    progress.textContent = progressText(summarize(marks, result));
  }

  function renderBranchList(cwd, result) {
    const list = byId('changes-list');
    if (result.error) { noteChanges(result.error); return; }
    if (!result.files.length) { noteChanges(scopeEmpty(result)); return; }
    const fragment = document.createDocumentFragment();
    const heading = document.createElement('div');
    heading.className = 'change-group review-scope-heading';
    heading.textContent = scopeHeading(result);
    fragment.append(heading);
    const opened = list.querySelector('.change-file[aria-current=true]')?.dataset.file;
    for (const file of result.files) {
      const row = button('', () => {
        for (const other of list.querySelectorAll('.change-file')) other.setAttribute('aria-current', String(other === row));
        // G4d: diff 탭도 같은 비교 대상(base → target 또는 작업 트리)을 받아 탭에 저장한다. F9 바이너리 보기도 이 쌍을 따른다.
        openDiffTab(cwd, { name: file.name, kind: 'base', base: result.baseCommit ?? emptyTreeId, ...(result.targetCommit ? { target: result.targetCommit } : {}),
          scopeLabel: scopeLabel(result) }).catch(report);
      });
      row.className = 'change-file';
      row.dataset.kind = file.status === 'A' ? 'new' : 'base';
      row.dataset.file = file.name;
      row.title = file.name;
      row.setAttribute('aria-current', String(file.name === opened));
      const slash = file.name.lastIndexOf('/');
      const code = document.createElement('span');
      code.className = 'change-code';
      code.textContent = file.status;
      code.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'change-name';
      name.textContent = file.name.slice(slash + 1);
      const folder = document.createElement('span');
      folder.className = 'change-folder';
      folder.textContent = slash > 0 ? file.name.slice(0, slash) : '';
      const stat = document.createElement('span');
      stat.className = 'change-stat';
      if (Number.isFinite(file.added)) {
        const added = document.createElement('ins');
        added.textContent = '+' + file.added;
        const removed = document.createElement('del');
        removed.textContent = '−' + file.removed;
        stat.append(added, removed);
      } else if (file.added === null) stat.textContent = '바이너리';
      row.append(code, name, folder, stat);
      const line = document.createElement('div');
      line.className = 'change-row';
      const preview = button('', () => openPatch(cwd, {
        name:file.name, kind:'base', base:result.baseCommit ?? emptyTreeId, target:result.targetCommit,
        scopeLabel:scopeLabel(result)
      }, row));
      preview.className = 'diff-preview';
      setPanelIcon(preview, 'search');
      preview.title = preview.ariaLabel = file.name + ' 변경 미리보기';
      line.append(row,preview);
      fragment.append(line);
    }
    list.replaceChildren(fragment);
  }

  function scopeLabel(result) {
    if (result.scope === 'session') return result.fallback ? 'HEAD' : '세션 기준점';
    if (result.scope === 'compare') return result.baseRef;
    return '기준 대비';
  }

  // refreshGit이 목록을 그린 뒤(또는 바뀐 것이 없을 때) 부른다. 먼저 가진 결과로 바로 붙이고, 새 지문을 받아 다시 붙인다.
  // 조회(임시 인덱스에 add -A)는 수백 ms 걸린다. 진행 중에 또 불리면 새로 시작하지 않고 끝난 뒤 한 번만 다시 돈다
  // (파일 감시 이벤트가 몰릴 때 매번 앞 조회를 버리면 결과가 끝내 반영되지 않는다).
  let inflight = false;
  let again = false;
  async function refresh(cwd) {
    if (!cwd) return;
    // 목록이 비워졌으면(검토 폴더 다시 고르기 등) 받아 둔 결과로 먼저 그려 깜빡임을 줄인다.
    if (current?.cwd === cwd && scope !== 'uncommitted' && !byId('changes-list').querySelector('.change-row, .empty')) renderBranchList(cwd, current.result);
    if (current?.cwd === cwd) decorate();
    if (inflight) { again = true; return; }
    inflight = true;
    const mine = epoch;
    const owner = window.hermitReviewPin?.pinnedId() ?? currentPane()?.id ?? workAreaFor().current;
    try {
      let result;
      try { result = await api.reviewScope(cwd, requestOptions()); }
      catch (error) { result = { root: null, scope, files: [], error: ipcMessage(error) }; }
      if (mine !== epoch || cwd !== reviewCwd() || owner !== (window.hermitReviewPin?.pinnedId() ?? currentPane()?.id ?? workAreaFor().current)) { again = true; return; }
      if (!result.root || result.error) {
        info.textContent = result.error || 'Git 저장소가 아닙니다.';
        info.dataset.error = 'true';  // 거부된 참조·저장소 아님도 오류로 표시한다(renderInfo의 오류 줄과 같게).
        progress.textContent = '';
        current = undefined;
        if (scope !== 'uncommitted') {
          byId('git-branch').textContent = info.textContent;
          byId('review-changes-count').textContent = '';
          window.hermitChangesSession?.renderSummary(null);
          noteChanges(info.textContent);
        }
        return;
      }
      window.hermitChangesSession?.renderSummary(result);
      if (scope !== 'uncommitted') {
        byId('git-branch').textContent = scopeHeading(result);
        byId('review-changes-count').textContent = String(result.files.length);
        if (chosenPatch?.kind === 'base' && (chosenPatch.base !== (result.baseCommit ?? emptyTreeId)
            || chosenPatch.target !== result.targetCommit || !result.files.some(f => f.name === chosenPatch.name))) {
          chosenPatch = undefined;
          byId('patch-review').hidden = true;
        }
      }
      const before = current?.cwd === cwd ? JSON.stringify(current.result) : '';
      current = { cwd, result };
      renderInfo(result);
      if (scope !== 'uncommitted' && (JSON.stringify(result) !== before || !byId('changes-list').querySelector('.change-row, .empty'))) renderBranchList(cwd, result);
      decorate();
    } finally {
      inflight = false;
      if (again) { again = false; refresh(reviewCwd()); }
    }
  }

  // D3: 에이전트 줄 메뉴의 '이 실행의 변경 보기'. 그 패인을 검토 대상으로 고정하고 세션 기준점 비교로 연다.
  async function allowTarget(pane) {
    const pinned = window.hermitReviewPin?.pinnedId();
    if (!pinned || pinned === pane.id) return true;
    const ok = await window.confirmAction({
      title: '고정 대상을 바꿀까요?', target: pane.tab?.name + ' · ' + pane.cwd,
      result: '현재 고정이 해제됩니다.', confirmLabel: '고정 대상을 바꾸고 열기', danger: true
    });
    return ok && window.hermitReviewPin.pinnedId() === pinned && panes.get(pane.id) === pane;
  }

  async function showRun(pane, task) {
    if (!pane?.id || !await allowTarget(pane)) return false;
    const turns = task?.id ? window.hermitAgentTurns?.getTurns?.(task.id) ?? [] : [];
    const checkpoint = turns[0]?.ref ? { taskId: task.id, ref: turns[0].ref }
      : pane.baselineCheckpoint?.ref && pane.baselineCheckpoint.taskId ? { taskId: pane.baselineCheckpoint.taskId, ref: pane.baselineCheckpoint.ref } : null;
    const label = task?.name || pane.agentName || pane.tab?.name || '';
    runTarget = { paneId: pane.id, checkpoint, label: String(label).slice(0, 60) };
    if (window.hermitReviewPin && window.hermitReviewPin.pinnedId() !== pane.id) window.hermitReviewPin.toggle(pane);
    setScope('session', true);
    if (typeof openReview === 'function') openReview('changes');
    return true;
  }

  // G5(레인 B)의 '이 커밋과 비교' 진입점: { kind: 'commit', from, to: 'worktree' | 커밋·브랜치, cwd }.
  // cwd가 지금 검토 폴더(저장소) 밖이면 그 저장소에 열린 패인을 검토 대상으로 고정한다. 그런 패인이 없으면 false(부른 쪽이 대신 보여 준다).
  async function compareWith(request) {
    if (!request || typeof request.from !== 'string' || !request.from.trim()) return false;
    if (request.kind !== undefined && request.kind !== 'commit') return false;
    if (typeof request.cwd === 'string' && request.cwd) {
      const norm = value => String(value ?? '').replaceAll(String.fromCharCode(92), '/').replace(/[/]+$/, '').toLowerCase();
      const root = norm(request.cwd);
      const within = value => { const folder = norm(value); return !!folder && (folder === root || folder.startsWith(root + '/')); };
      if (!within(reviewCwd())) {
        const pane = typeof panes === 'undefined' ? null : [...panes.values()].find(item => within(item.cwd));
        if (!pane || !window.hermitReviewPin) return false;
        if (!await allowTarget(pane)) return true;
        if (window.hermitReviewPin.pinnedId() !== pane.id) window.hermitReviewPin.toggle(pane);
        if (!within(reviewCwd())) return false;
      }
    }
    setCompare({ from: request.from.trim(), to: typeof request.to === 'string' && request.to.trim() ? request.to.trim() : 'worktree' });
    if (typeof openReview === 'function') openReview('changes');
    return true;
  }

  syncControls();
  window.hermitReviewScope = {
    scope: () => scope,
    setScope,
    compareWith,
    showRun,
    compare: () => ({ ...compare }),
    run: () => runTarget ? { ...runTarget } : null,
    refresh,
    decorate,
    summary: () => current ? summarize(marks, current.result) : null,
    result: () => current?.result ?? null
  };
}
