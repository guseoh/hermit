// G4b: 변경 패널의 폴더 트리·상태 필터·경로 검색과, diff 탭에서 다음·이전 파일로 옮겨 가기(Alt+Shift+↓/↑).
// 목록은 renderer/workspace(미커밋)와 review-scope.mjs(기준 대비)가 그린다. 이 모듈은 그려진 행(.change-row)을 고치지 않고
// 그 사이에 폴더 머리 행을 끼우고, 필터에 맞지 않는 행을 숨기기만 한다. 그래서 두 목록 모두에 같은 방식으로 붙는다.
const modeKey = 'hermit-changes-tree-v1';
const statusKey = 'hermit-changes-status-v1';

// 행의 상태 글자(M, A, D, R, ??, U …)를 필터 묶음으로: 새 파일(??)은 추가로, 복사(C)는 추가로 본다.
export function statusGroup(code) {
  const first = String(code ?? '').trim().toUpperCase()[0] ?? '';
  if (first === '?' || first === 'A' || first === 'C') return 'A';
  if (first === 'U') return 'U';
  return ['M', 'D', 'R', 'T'].includes(first) ? (first === 'T' ? 'M' : first) : 'M';
}

export function matchesFilter(file, code, status, query) {
  if (status && status !== 'all' && statusGroup(code) !== status) return false;
  const words = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const name = String(file ?? '').toLowerCase();
  return words.every(word => name.includes(word));
}

// 정렬된 경로 목록에서 트리 행 순서를 만든다: [{ type: 'folder', path, name, depth } | { type: 'file', file, depth }].
// 한 갈래로만 이어지는 폴더(자식 폴더 하나, 파일 없음)는 'a/b/c'처럼 한 행으로 합친다.
export function treeRows(files) {
  const root = { folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.split('/');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), files: [] });
      node = node.folders.get(part);
    }
    node.files.push(file);
  }
  const rows = [];
  const walk = (node, prefix, depth) => {
    for (const [name, child] of [...node.folders].sort(([a], [b]) => a.localeCompare(b))) {
      let label = name;
      let path = prefix ? prefix + '/' + name : name;
      let current = child;
      while (current.files.length === 0 && current.folders.size === 1) {
        const [[nextName, next]] = current.folders;
        label += '/' + nextName;
        path += '/' + nextName;
        current = next;
      }
      rows.push({ type: 'folder', path, name: label, depth });
      walk(current, path, depth + 1);
    }
    for (const file of [...node.files].sort((a, b) => a.localeCompare(b))) rows.push({ type: 'file', file, depth });
  };
  walk(root, '', 0);
  return rows;
}

if (typeof document !== 'undefined') setup();

function setup() {
  const list = document.getElementById('changes-list');
  if (!list) return;
  let tree = localStorage.getItem(modeKey) === 'tree';
  let status = localStorage.getItem(statusKey) ?? 'all';
  let query = '';
  const collapsed = new Set(); // 묶음 머리 종류 + '|' + 폴더 경로

  const bar = document.createElement('div');
  bar.className = 'changes-filter-bar';
  const modes = document.createElement('div');
  modes.className = 'segmented';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '변경 목록 보기');
  for (const [value, label] of [['list', '목록'], ['tree', '트리']]) {
    const toggle = button(label, () => { tree = value === 'tree'; localStorage.setItem(modeKey, tree ? 'tree' : 'list'); apply(); });
    toggle.dataset.changesMode = value;
    modes.append(toggle);
  }
  const select = document.createElement('select');
  select.className = 'changes-status-filter';
  select.setAttribute('aria-label', '상태 필터');
  for (const [value, label] of [['all', '전체'], ['M', '수정 M'], ['A', '추가 A'], ['D', '삭제 D'], ['R', '이름 변경 R'], ['U', '충돌 U']]) select.add(new Option(label, value));
  select.value = [...select.options].some(option => option.value === status) ? status : 'all';
  status = select.value;
  select.onchange = () => { status = select.value; localStorage.setItem(statusKey, status); apply(); };
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'changes-search';
  search.placeholder = '경로 검색';
  search.setAttribute('aria-label', '변경 파일 경로 검색');
  search.oninput = () => { query = search.value; apply(); };
  search.onkeydown = event => { if (event.key === 'Escape' && search.value) { event.stopPropagation(); search.value = ''; query = ''; apply(); } };
  const count = document.createElement('small');
  count.className = 'changes-filter-count';
  count.setAttribute('aria-live', 'polite');
  bar.append(modes, select, search, count);
  list.before(bar);

  const fileOf = row => row.querySelector('.change-file')?.dataset.file;
  const codeOf = row => row.querySelector('.change-code')?.textContent ?? '';

  let applying = false;
  function apply() {
    applying = true;
    try {
      for (const toggle of modes.children) toggle.setAttribute('aria-pressed', String((toggle.dataset.changesMode === 'tree') === tree));
      list.dataset.tree = String(tree);
      for (const node of list.querySelectorAll(':scope > .change-tree-folder, :scope > .changes-filter-empty')) node.remove();
      // 머리 행(.change-group)으로 나뉜 묶음마다 처리한다.
      const groups = [];
      let group = { kind: '', rows: [] };
      let order = 0;
      // 처음 보는 행(목록을 새로 그린 것)에 원래 순서를 적어 두어, 트리를 끄면 그 순서로 되돌린다.
      for (const node of list.querySelectorAll(':scope > .change-row')) if (node.dataset.order) order = Math.max(order, Number(node.dataset.order) + 1);
      for (const node of [...list.children]) {
        if (node.classList.contains('change-row') && !node.dataset.order) node.dataset.order = String(order++);
        if (node.classList.contains('change-row')) group.rows.push(node);
        else if (node.classList.contains('change-group')) { groups.push(group); group = { kind: node.dataset.kind ?? node.textContent, rows: [], heading: node }; }
      }
      groups.push(group);
      let shown = 0;
      let total = 0;
      for (const { kind, rows } of groups) {
        if (!rows.length) continue;
        const visible = new Set();
        for (const row of rows) {
          total++;
          const match = matchesFilter(fileOf(row), codeOf(row), status, query);
          row.classList.toggle('filtered-out', !match);
          if (match) { visible.add(row); shown++; }
          row.style.removeProperty('--depth');
          delete row.dataset.treeHidden;
        }
        const anchor = rows[0].previousSibling;
        const parent = rows[0].parentNode;
        const fragment = document.createDocumentFragment();
        if (!tree) {
          const sorted = [...rows].sort((a, b) => Number(a.dataset.order) - Number(b.dataset.order));
          if (sorted.some((row, index) => row !== rows[index])) {
            fragment.append(...sorted);
            parent.insertBefore(fragment, anchor ? anchor.nextSibling : parent.firstChild);
          }
          continue;
        }
        const byFile = new Map(rows.map(row => [fileOf(row), row]));
        const hiddenUnder = [];
        for (const item of treeRows(rows.filter(row => visible.has(row)).map(fileOf))) {
          const hidden = hiddenUnder.some(prefix => (item.type === 'folder' ? item.path : item.file).startsWith(prefix + '/'));
          if (item.type === 'folder') {
            const key = kind + '|' + item.path;
            const folder = button(item.name, () => {
              if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
              apply();
            });
            folder.className = 'change-tree-folder';
            folder.dataset.path = item.path;
            folder.style.setProperty('--depth', String(item.depth));
            folder.setAttribute('aria-expanded', String(!collapsed.has(key)));
            folder.title = item.path;
            if (hidden) folder.hidden = true;
            if (collapsed.has(key)) hiddenUnder.push(item.path);
            fragment.append(folder);
          } else {
            const row = byFile.get(item.file);
            row.style.setProperty('--depth', String(item.depth));
            if (hidden) row.dataset.treeHidden = 'true';
            fragment.append(row);
          }
        }
        // 필터로 숨은 행도 목록에 남겨 둔다(다시 보이면 제자리).
        for (const row of rows) if (!visible.has(row)) fragment.append(row);
        parent.insertBefore(fragment, anchor ? anchor.nextSibling : parent.firstChild);
      }
      const filtering = status !== 'all' || query.trim();
      count.textContent = filtering && total ? shown + '/' + total : '';
      if (filtering && total && !shown) {
        const empty = document.createElement('p');
        empty.className = 'empty changes-filter-empty';
        empty.textContent = '필터에 맞는 파일이 없습니다.';
        list.append(empty);
      }
    } finally {
      observer.takeRecords();
      applying = false;
    }
  }

  // 목록을 다시 그리면(새 행이 들어오면) 다시 적용한다.
  const observer = new MutationObserver(() => { if (!applying) apply(); });
  observer.observe(list, { childList: true });

  // diff 탭의 다음·이전 파일: 지금 목록에서 보이는 파일 행 순서대로 옮겨 가 그 행을 누른다(그 diff 탭이 열린다).
  function step(entry, direction) {
    // 패널이 닫혀 있어도(목록이 화면에 없어도) 옮겨 갈 수 있게, 보이는지는 필터·접힘·'남은 것만'으로만 정한다.
    const pendingOnly = list.dataset.pendingOnly === 'true';
    const rows = [...list.querySelectorAll('.change-row')].filter(row => !row.classList.contains('filtered-out') && row.dataset.treeHidden !== 'true' &&
      !(pendingOnly && row.dataset.review === 'reviewed'));
    const files = rows.map(row => row.querySelector('.change-file'));
    if (!files.length) return false;
    const same = files.filter(file => file.dataset.file === entry?.name);
    const current = same.find(file => file.dataset.kind === entry?.kind) ?? same[0];
    const index = files.indexOf(current);
    const next = index < 0 ? files[direction > 0 ? 0 : files.length - 1] : files[index + direction];
    if (!next) return false;
    next.click();
    return next;
  }

  apply();
  window.hermitChangesTree = { apply, step, state: () => ({ tree, status, query }), setQuery: value => { search.value = value; query = value; apply(); } };
}
