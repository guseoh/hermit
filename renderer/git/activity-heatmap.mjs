// G1 잔디(활동 히트맵): 53주 × 7일 격자, 칸 10px·간격 2px, 단색 4단계(전경색 투명도 15·35·60·90%, 원칙 2).
// 위쪽 순수 함수(날짜 칸·단계·연속 기록)는 test/git-activity.test.cjs가 본다. 아래 renderHeatmap은 화면만 그린다.
// 커밋 제목·저장소 이름 같은 외부 문자열은 textContent로만 넣는다.

const pad = value => String(value).padStart(2, '0');
export const dayKey = value => {
  const date = value instanceof Date ? value : new Date(value);
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
};
const addDays = (date, days) => { const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days); return next; };

// 격자: 마지막 열에 오늘이 있는 53열(주, 일요일 시작). 각 칸 { key, future, dow }
export function buildWeeks(today = new Date(), weeks = 53) {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const start = addDays(end, -end.getDay() - (weeks - 1) * 7);
  const out = [];
  for (let week = 0; week < weeks; week++) {
    const column = [];
    for (let dow = 0; dow < 7; dow++) {
      const date = addDays(start, week * 7 + dow);
      column.push({ key: dayKey(date), future: date > end, dow, month: date.getMonth(), date: date.getDate() });
    }
    out.push(column);
  }
  return out;
}

// 로컬 커밋 목록 → 날짜별 개수와 날짜별 저장소 개수
export function countsFromCommits(commits) {
  const counts = {};
  const byRepo = {};
  for (const commit of commits ?? []) {
    const key = dayKey(commit.time);
    counts[key] = (counts[key] ?? 0) + 1;
    const repo = commit.repo ?? '';
    byRepo[key] ??= {};
    byRepo[key][repo] = (byRepo[key][repo] ?? 0) + 1;
  }
  return { counts, byRepo };
}

// 단계 0–4: 0은 칸만, 나머지는 격자 안 최댓값 대비 사분위
export function levelFor(count, max) {
  if (!count || count <= 0) return 0;
  if (!max || max <= 0) return 1;
  const ratio = count / max;
  return ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
}
export const LEVEL_OPACITY = [0, 0.15, 0.35, 0.6, 0.9];

// 연간 합계(격자 범위), 최장 연속, 현재 연속(오늘이 0이면 어제까지)
export function streaks(counts, today = new Date(), weeks = 53) {
  const grid = buildWeeks(today, weeks).flat().filter(cell => !cell.future);
  let total = 0;
  let longest = 0;
  let run = 0;
  for (const cell of grid) {
    const count = counts[cell.key] ?? 0;
    total += count;
    run = count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let current = 0;
  let index = grid.length - 1;
  if (index >= 0 && !(counts[grid[index].key] > 0)) index--;
  while (index >= 0 && counts[grid[index].key] > 0) { current++; index--; }
  return { total, longest, current };
}

const repoName = repo => String(repo ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

// 화면. data: { counts, byRepo, commits(로컬만) }, options.onCommit(commit)
export function renderHeatmap(container, data, { today = new Date(), onCommit, source = 'local' } = {}) {
  const doc = container.ownerDocument;
  const el = (tag, className, text) => { const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const weeks = buildWeeks(today);
  const counts = data?.counts ?? {};
  const max = Math.max(0, ...weeks.flat().filter(cell => !cell.future).map(cell => counts[cell.key] ?? 0));
  const stats = streaks(counts, today);
  const summary = el('div', 'heatmap-stats');
  summary.append(el('span', '', '1년 ' + stats.total.toLocaleString('ko-KR') + '개'), el('span', '', '최장 연속 ' + stats.longest + '일'), el('span', '', '현재 연속 ' + stats.current + '일'));
  const months = el('div', 'heatmap-months');
  months.setAttribute('aria-hidden', 'true');
  let lastMonth = -1;
  weeks.forEach((column, index) => {
    const first = column[0];
    const label = el('span', '', first.month !== lastMonth && first.date <= 7 ? (first.month + 1) + '월' : '');
    if (label.textContent) lastMonth = first.month;
    label.style.gridColumn = String(index + 1);
    months.append(label);
  });
  const grid = el('div', 'heatmap-grid');
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-label', '커밋 활동 ' + stats.total + '개, 최근 53주');
  const dayList = el('div', 'heatmap-day');
  dayList.hidden = true;
  let selected = null;
  const showDay = (cell, button) => {
    selected?.removeAttribute('aria-pressed');
    if (selected === button) { selected = null; dayList.hidden = true; return; }
    selected = button;
    button.setAttribute('aria-pressed', 'true');
    dayList.replaceChildren();
    dayList.hidden = false;
    const count = counts[cell.key] ?? 0;
    dayList.append(el('div', 'heatmap-day-head', cell.key + ' · ' + count + '개'));
    if (source !== 'local') {
      dayList.append(el('p', 'heatmap-note', 'GitHub 기여 수입니다. 커밋 목록은 로컬 출처에서 볼 수 있습니다.'));
      return;
    }
    const list = (data?.commits ?? []).filter(commit => dayKey(commit.time) === cell.key).sort((first, second) => first.time - second.time);
    if (!list.length) { dayList.append(el('p', 'heatmap-note', '이날의 커밋이 없습니다.')); return; }
    for (const commit of list) {
      const row = el('button', 'heatmap-commit');
      row.type = 'button';
      const time = new Date(commit.time);
      row.append(el('span', 'heatmap-commit-repo', repoName(commit.repo)), el('span', 'heatmap-commit-time', pad(time.getHours()) + ':' + pad(time.getMinutes())),
        el('span', 'heatmap-commit-subject', commit.subject || commit.sha.slice(0, 8)));
      row.title = commit.repo + '\n' + commit.sha;
      row.onclick = () => onCommit?.(commit);
      dayList.append(row);
    }
  };
  for (let dow = 0; dow < 7; dow++) {
    const line = el('div', 'heatmap-row');
    line.setAttribute('role', 'row');
    for (const column of weeks) {
      const cell = column[dow];
      const count = counts[cell.key] ?? 0;
      const box = el('button', 'heatmap-cell');
      box.type = 'button';
      box.setAttribute('role', 'gridcell');
      box.tabIndex = -1;
      if (cell.future) { box.disabled = true; box.dataset.future = ''; line.append(box); continue; }
      const level = levelFor(count, max);
      box.dataset.level = String(level);
      box.dataset.day = cell.key;
      const repos = Object.entries(data?.byRepo?.[cell.key] ?? {}).sort((first, second) => second[1] - first[1]);
      const label = cell.key + ' · ' + count + '개' + (repos.length ? '\n' + repos.map(([repo, n]) => repoName(repo) + ' ' + n).join('\n') : '');
      box.title = label;
      box.setAttribute('aria-label', label.replace(/\n/g, ', '));
      box.onclick = () => showDay(cell, box);
      line.append(box);
    }
    grid.append(line);
  }
  // 키보드: 격자 안에서 화살표로 칸을 옮긴다(탭 정지는 하나).
  const cells = () => [...grid.querySelectorAll('.heatmap-cell:not(:disabled)')];
  const todayCell = grid.querySelector(`[data-day="${dayKey(today)}"]`) ?? cells().at(-1);
  if (todayCell) todayCell.tabIndex = 0;
  grid.addEventListener('keydown', event => {
    const current = event.target.closest?.('.heatmap-cell');
    if (!current) return;
    const row = current.parentElement;
    const col = [...row.children].indexOf(current);
    const rowIndex = [...grid.children].indexOf(row);
    const moves = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    const move = moves[event.key];
    if (!move) return;
    const target = grid.children[rowIndex + move[0]]?.children[col + move[1]];
    if (!target || target.disabled) return;
    event.preventDefault();
    current.tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
  });
  const legend = el('div', 'heatmap-legend');
  legend.append(el('span', '', '적음'));
  for (let level = 0; level <= 4; level++) { const swatch = el('span', 'heatmap-cell'); swatch.dataset.level = String(level); legend.append(swatch); }
  legend.append(el('span', '', '많음'));
  const body = el('div', 'heatmap-body');
  body.append(months, grid);
  container.replaceChildren(summary, body, legend, dayList);
  // 좁은 패널에서는 가로로 넘치므로 최근 주(오른쪽 끝)가 보이게 한다.
  container.ownerDocument.defaultView?.requestAnimationFrame?.(() => { body.scrollLeft = body.scrollWidth; });
  return { stats, max };
}
