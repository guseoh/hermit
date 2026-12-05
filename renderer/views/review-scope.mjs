// Phase 3: 변경 탭의 검토 범위와 파일별 검토 상태.
// - 범위: '미커밋'(HEAD → 작업 트리, 기존 스테이징·작업 트리 묶음 그대로) 또는 '기준 대비'(기준 브랜치와의 공통 조상 → 작업 트리).
// - 파일마다 "검토함"을 표시하면 그때의 변경 지문(기준 blob + 작업 트리 blob)을 저장한다. 표시한 뒤 파일이 다시 바뀌면
//   지문이 달라져 "다시 검토"로 바뀐다. 저장 키는 저장소(worktree) 경로·범위·기준·파일 이름이라 worktree마다 따로 센다.
// - 머리줄에 검토 진행(검토 n/m · 다시 k), 기준 커밋과 대상 폴더를 보여 준다. "남은 것만"을 켜면 검토한 파일을 숨긴다.
const marksKey = 'hermit-review-marks-v1';
const scopeKey = 'hermit-review-scope-v1';
const pendingKey = 'hermit-review-pending-only-v1';
const maxMarks = 4000;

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
  let scope = localStorage.getItem(scopeKey) === 'branch' ? 'branch' : 'uncommitted';
  let pendingOnly = localStorage.getItem(pendingKey) === 'true';
  let current; // { cwd, result }
  let epoch = 0;

  const toolbar = document.querySelector('#changes-view .changes-toolbar');
  const bar = document.createElement('div');
  bar.className = 'review-scope-bar';
  const modes = document.createElement('div');
  modes.className = 'segmented';
  modes.id = 'review-scope';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '검토 범위');
  for (const [value, label, title] of [['uncommitted', '미커밋', '커밋하지 않은 변경(HEAD → 작업 트리)'],
    ['branch', '기준 대비', '기준 브랜치와의 공통 조상 → 작업 트리(커밋한 변경 포함)']]) {
    const toggle = button(label, () => setScope(value));
    toggle.dataset.scope = value;
    toggle.title = title;
    modes.append(toggle);
  }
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
  toolbar.after(bar, info);

  function syncControls() {
    for (const toggle of modes.children) toggle.setAttribute('aria-pressed', String(toggle.dataset.scope === scope));
    pending.setAttribute('aria-pressed', String(pendingOnly));
    byId('changes-list').dataset.pendingOnly = String(pendingOnly);
    byId('changes-view').dataset.reviewScope = scope;
  }

  function setScope(value) {
    if (value === scope) return;
    scope = value;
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
    const parts = scope === 'branch'
      ? [result.baseRef + ' 기준', '공통 조상 ' + short(result.mergeBase), (result.branch || 'HEAD') + ' ' + short(result.head)]
      : ['HEAD ' + short(result.head) + ' 기준', result.branch || '분리된 HEAD'];
    for (const [index, text] of [...parts, folder].entries()) {
      const span = document.createElement('span');
      span.textContent = text;
      if (index === parts.length) span.className = 'review-scope-folder';
      info.append(span);
    }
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
    if (!result.files.length) { noteChanges((result.baseRef ?? '기준 브랜치') + ' 대비 바뀐 파일이 없습니다.'); return; }
    const fragment = document.createDocumentFragment();
    const heading = document.createElement('div');
    heading.className = 'change-group review-scope-heading';
    heading.textContent = (result.baseRef ?? '') + ' 대비 ' + result.files.length;
    fragment.append(heading);
    const opened = list.querySelector('.change-file[aria-current=true]')?.dataset.file;
    for (const file of result.files) {
      const row = button('', () => {
        for (const other of list.querySelectorAll('.change-file')) other.setAttribute('aria-current', String(other === row));
        openDiffTab(cwd, { name: file.name, kind: 'base', base: result.baseCommit }).catch(report);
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
      line.append(row);
      fragment.append(line);
    }
    list.replaceChildren(fragment);
  }

  // refreshGit이 목록을 그린 뒤(또는 바뀐 것이 없을 때) 부른다. 먼저 가진 결과로 바로 붙이고, 새 지문을 받아 다시 붙인다.
  // 조회(임시 인덱스에 add -A)는 수백 ms 걸린다. 진행 중에 또 불리면 새로 시작하지 않고 끝난 뒤 한 번만 다시 돈다
  // (파일 감시 이벤트가 몰릴 때 매번 앞 조회를 버리면 결과가 끝내 반영되지 않는다).
  let inflight = false;
  let again = false;
  async function refresh(cwd) {
    if (!cwd) return;
    // 목록이 비워졌으면(검토 폴더 다시 고르기 등) 받아 둔 결과로 먼저 그려 깜빡임을 줄인다.
    if (current?.cwd === cwd && scope === 'branch' && !byId('changes-list').querySelector('.change-row, .empty')) renderBranchList(cwd, current.result);
    if (current?.cwd === cwd) decorate();
    if (inflight) { again = true; return; }
    inflight = true;
    const mine = epoch;
    try {
      let result;
      try { result = await api.reviewScope(cwd, { scope }); }
      catch (error) { result = { root: null, scope, files: [], error: ipcMessage(error) }; }
      if (mine !== epoch || cwd !== reviewCwd()) { again = true; return; }
      if (!result.root) { info.textContent = ''; progress.textContent = ''; current = undefined; return; }
      const before = current?.cwd === cwd ? JSON.stringify(current.result) : '';
      current = { cwd, result };
      renderInfo(result);
      if (scope === 'branch' && (JSON.stringify(result) !== before || !byId('changes-list').querySelector('.change-row, .empty'))) renderBranchList(cwd, result);
      decorate();
    } finally {
      inflight = false;
      if (again) { again = false; refresh(reviewCwd()); }
    }
  }

  syncControls();
  window.hermitReviewScope = {
    scope: () => scope,
    setScope,
    refresh,
    decorate,
    summary: () => current ? summarize(marks, current.result) : null,
    result: () => current?.result ?? null
  };
}
