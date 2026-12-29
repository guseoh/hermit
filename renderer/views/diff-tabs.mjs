// diff 탭: 변경 파일마다 메인 작업 영역에 따로 여는 읽기 전용 diff. Unified와 좌우(Side-by-Side)를 전환한다.
// 검토 패널의 diff(줄 선택·노트)와 별개로 여러 파일을 나란히 열어 둘 수 있고, 재시작하면 배치와 함께 복원된다.
const modeKey = 'workbench.diff-mode';
// kind 'base': 기준 커밋(entry.base) → 지금 작업 트리(검토 범위 '기준 브랜치 대비').
const kindLabels = { staged: '스테이징됨', unstaged: '작업 트리', new: '새 파일', conflict: '충돌', base: '기준 대비' };
const diffTabs = new Map(); // cwd|kind|name → tab
const foldLines = 1000; // G4a: 이보다 긴 파일 diff는 접어 두고 [펼치기]를 둔다.

function languageFor(name) {
  const ext = name.split('.').at(-1).toLowerCase();
  return { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'ts', tsx: 'ts', json: 'json', py: 'py', ps1: 'ps', sh: 'sh', go: 'go', rs: 'rust',
    java: 'java', kt: 'java', cs: 'java', css: 'css', html: 'html', sql: 'sql' }[ext] ?? 'text';
}

function codeCell(row, lang) {
  const cell = document.createElement('span');
  cell.className = 'diff-code';
  if (!row) return cell;
  const text = row.type === 'hunk' ? row.text : row.text.slice(1);
  // G4a: 단어 단위 강조는 구문 강조 토큰 안에 배경(<mark>)으로만 얹는다.
  let offset = 0;
  for (const token of markdown.highlightTokens(text, lang)) {
    const target = token.type === 'plain' ? cell : document.createElement('span');
    if (target !== cell) { target.className = 'tok-' + token.type; cell.append(target); }
    for (const part of row.words ? diffView.splitByRanges(token.text, offset, row.words) : [{ text: token.text, marked: false }]) {
      if (!part.marked) { target.append(part.text); continue; }
      const mark = document.createElement('mark');
      mark.className = 'diff-word';
      mark.textContent = part.text;
      target.append(mark);
    }
    offset += token.text.length;
  }
  return cell;
}

function numberCell(value) {
  const cell = document.createElement('span');
  cell.className = 'diff-number';
  cell.textContent = value ?? '';
  return cell;
}

function renderDiff(tab) { drawDiff(tab); tab.syncPosition?.(); }
function drawDiff(tab) {
  const body = tab.host.querySelector('.diff-tab-body');
  const mode = localStorage.getItem(modeKey) === 'split' ? 'split' : 'unified';
  tab.host.dataset.mode = mode;
  for (const toggle of tab.host.querySelectorAll('[data-diff-mode]')) toggle.setAttribute('aria-pressed', String(toggle.dataset.diffMode === mode));
  // F9: 바이너리(또는 SVG를 이미지로 비교)이면 binary-diff.mjs가 그린다. PDF [텍스트 비교]는 binaryText를 텍스트 diff로 그린다.
  const binary = Boolean(tab.diffBinary) && tab.binaryText === undefined;
  tab.host.dataset.binary = String(binary);
  const badge = tab.host.querySelector('.diff-status-badge');
  if (badge) {
    badge.hidden = !tab.diffBinary;
    badge.textContent = tab.diffBinary ? window.hermitBinaryDiff?.statusLabels[tab.diffBinary.status] ?? '' : '';
    if (tab.diffBinary) badge.dataset.status = tab.diffBinary.status;
  }
  if (binary) {
    delete body.dataset.loaded;
    if (window.hermitBinaryDiff) window.hermitBinaryDiff.render(tab, body).catch(report);
    return;
  }
  const content = tab.binaryText ?? tab.diffContent ?? '';
  const whitespace = tab.host.querySelector('.diff-whitespace');
  whitespace?.setAttribute('aria-pressed', String(Boolean(tab.diffEntry.ignoreWhitespace)));
  const back = () => {
    if (tab.binaryText === undefined) return [];
    const bar = document.createElement('div');
    bar.className = 'bdiff-text-bar';
    const label = document.createElement('span');
    label.textContent = 'PDF 텍스트 비교';
    const toBinary = button('PDF로 보기', () => { tab.binaryText = undefined; renderDiff(tab); });
    toBinary.className = 'bdiff-back';
    bar.append(label, toBinary);
    return [bar];
  };
  if (!/^@@ /m.test(content)) {
    const note = document.createElement('p');
    note.className = 'diff-empty';
    note.textContent = tab.binaryText !== undefined ? '뽑은 텍스트가 같습니다.' : content.trim() || (tab.diffEntry.ignoreWhitespace ? '공백 말고는 바뀐 것이 없습니다.' : '표시할 텍스트 변경이 없습니다.');
    body.replaceChildren(...back(), note);
    return;
  }
  const { rows, truncated } = diffView.parsePatch(content);
  const lines = rows.filter(row => row.type !== 'hunk').length;
  if (lines > foldLines && !tab.diffExpanded) {
    const note = document.createElement('div');
    note.className = 'diff-folded';
    const text = document.createElement('p');
    text.className = 'diff-empty';
    text.textContent = '큰 diff라 접어 두었습니다 · ' + (truncated ? '2,500줄 넘게' : lines.toLocaleString('ko-KR') + '줄') + ' 바뀜';
    const expand = button('펼치기', () => { tab.diffExpanded = true; renderDiff(tab); });
    expand.className = 'diff-expand';
    note.append(text, expand);
    body.replaceChildren(note);
    tab.host.dataset.folded = 'true';
    return;
  }
  delete tab.host.dataset.folded;
  diffView.annotateWords(rows);
  const lang = tab.binaryText !== undefined ? 'text' : languageFor(tab.diffEntry.name);
  const fragment = document.createDocumentFragment();
  fragment.append(...back());
  if (mode === 'unified') {
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'diff-line ' + row.type;
      line.dataset.position = row.newNumber ? 'n' + row.newNumber : row.oldNumber ? 'o' + row.oldNumber : '';
      if (row.type === 'hunk') {
        const header = document.createElement('span');
        header.className = 'diff-hunk';
        header.textContent = '@@ ' + row.header;
        line.append(header);
      } else line.append(numberCell(row.oldNumber), numberCell(row.newNumber), codeCell(row, lang));
      fragment.append(line);
    }
  } else {
    for (const pair of diffView.sideBySide(rows)) {
      const line = document.createElement('div');
      if (pair.hunk) {
        line.className = 'diff-line hunk';
        const header = document.createElement('span');
        header.className = 'diff-hunk';
        header.textContent = '@@ ' + pair.hunk.header;
        line.append(header);
      } else {
        line.className = 'diff-pair';
        line.dataset.position = pair.right?.newNumber ? 'n' + pair.right.newNumber : pair.left?.oldNumber ? 'o' + pair.left.oldNumber : '';
        const side = (row, which) => {
          const half = document.createElement('span');
          half.className = 'diff-half ' + (row ? (row.type === 'context' ? 'context' : row.type) : 'blank');
          half.append(numberCell(row ? (which === 'left' ? row.oldNumber : row.newNumber) : ''), codeCell(row, lang));
          return half;
        };
        line.append(side(pair.left, 'left'), side(pair.right, 'right'));
      }
      fragment.append(line);
    }
  }
  if (truncated) {
    const note = document.createElement('p');
    note.className = 'diff-empty';
    note.textContent = '처음 2,500줄을 표시합니다.';
    fragment.append(note);
  }
  body.replaceChildren(fragment);
}

function alignDiff(from, to) {
  if (!from || !to || !to.clientHeight) return;
  const top = from.getBoundingClientRect().top;
  const row = [...from.querySelectorAll('[data-position]')].find(node => node.dataset.position && node.getBoundingClientRect().bottom > top);
  const target = row && to.querySelector('[data-position="' + row.dataset.position + '"]');
  if (target) to.scrollTop += target.getBoundingClientRect().top - to.getBoundingClientRect().top;
}
function linkPreview(tab) {
  if (typeof chosenPatch === 'undefined' || !chosenPatch || !tab.workArea || tab.diffEntry.ignoreWhitespace) return;
  const patch = chosenPatch;
  if (!['cwd', 'kind', 'name', 'base', 'target'].every(key => (patch[key] ?? null) === (tab.diffEntry[key] ?? null))) return;
  const source = document.getElementById('patch-lines');
  const body = tab.host.querySelector('.diff-tab-body');
  if (patch.content === tab.diffContent) alignDiff(source, body);
  body.onscrollend = () => {
    if (patch === chosenPatch && patch.content === tab.diffContent && !tab.diffEntry.ignoreWhitespace) alignDiff(body, source);
  };
}
async function loadDiff(tab) {
  const request = tab.diffRequest = (tab.diffRequest || 0) + 1;
  const { cwd, name, kind, base, ignoreWhitespace } = tab.diffEntry;
  // F9: binary true = 바이너리면 정보 객체로, 'always' = SVG를 이미지로 비교할 때(텍스트여도 정보 객체로).
  const options = { ignoreWhitespace: Boolean(ignoreWhitespace), binary: tab.diffEntry.svgImage ? 'always' : true,
    ...(kind === 'base' && tab.diffEntry.target ? { target: tab.diffEntry.target } : {}) };
  let result;
  try { result = kind === 'base' ? await api.reviewDiff(cwd, base, name, options) : await api.gitDiff(cwd, name, kind, options); }
  catch (error) { result = ipcMessage(error); }
  if (request !== tab.diffRequest) return;
  tab.binaryText = undefined;
  if (result && typeof result === 'object' && result.binary === true) { tab.diffBinary = result; tab.diffContent = ''; }
  else { tab.diffBinary = null; tab.diffContent = String(result ?? ''); }
  if (tab.workArea) renderDiff(tab);
}

async function openDiffTab(cwd, entry, area = workAreaFor(), saved) {
  if (entry.kind === 'base' && typeof entry.base !== 'string') throw new Error('기준 커밋이 없습니다.');
  // G4d: 비교 끝 커밋(target, 없으면 작업 트리)과 범위 이름(scopeLabel)도 탭에 저장한다.
  const rawTarget = entry.target ?? saved?.target;
  const target = entry.kind === 'base' && typeof rawTarget === 'string' && /^[0-9a-f]{40,64}$/.test(rawTarget) ? rawTarget : null;
  const rawLabel = entry.scopeLabel ?? saved?.scopeLabel;
  const scopeLabel = entry.kind === 'base' && typeof rawLabel === 'string' && rawLabel ? rawLabel.slice(0, 120) : null;
  const key = cwd + '|' + entry.kind + (entry.kind === 'base' ? ':' + entry.base + (target ? '..' + target : '') : '') + '|' + entry.name;
  const existing = diffTabs.get(key);
  if (existing?.workArea) {
    if (!saved) activateWorkAreaTab(existing);
    await loadDiff(existing);
    if (!saved) linkPreview(existing);
    return existing;
  }
  const host = document.createElement('section');
  host.className = 'work-document diff-tab';
  const header = document.createElement('header');
  header.className = 'source-header';
  const title = document.createElement('span');
  title.textContent = entry.name;
  title.title = cwd + ' · ' + entry.name;
  const kind = document.createElement('small');
  kind.textContent = (entry.kind === 'base' && scopeLabel ? scopeLabel : kindLabels[entry.kind] ?? '') +
    (entry.kind === 'base' ? ' ' + entry.base.slice(0, 8) + (target ? '..' + target.slice(0, 8) : '') : '');
  kind.className = 'diff-kind';
  // F9: 바이너리 diff의 상태(새 파일·삭제됨·수정)는 줄바꿈 없는 배지로 보인다.
  const statusBadge = document.createElement('span');
  statusBadge.className = 'diff-status-badge';
  statusBadge.hidden = true;
  const modes = document.createElement('div');
  modes.className = 'segmented';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'diff 보기 방식');
  for (const [value, label] of [['unified', '한 줄'], ['split', '좌우']]) {
    const toggle = button(label, () => {
      localStorage.setItem(modeKey, value);
      for (const open of diffTabs.values()) if (open.workArea) renderDiff(open);
    });
    toggle.dataset.diffMode = value;
    modes.append(toggle);
  }
  // 이전·다음 hunk: 지금 보이는 위치를 기준으로 위·아래 hunk 머리줄로 스크롤한다.
  const jump = direction => {
    const hunks = [...body.querySelectorAll('.diff-line.hunk')];
    if (!hunks.length) return;
    const top = body.scrollTop + 4;
    const target = direction > 0 ? hunks.find(node => node.offsetTop > top) : hunks.findLast(node => node.offsetTop < top - 8);
    (target ?? (direction > 0 ? hunks.at(-1) : hunks[0])).scrollIntoView({ block: 'start' });
    const index = hunks.indexOf(target ?? (direction > 0 ? hunks.at(-1) : hunks[0]));
    position.textContent = (index + 1) + ' / ' + hunks.length;
  };
  const previous = button('', () => jump(-1));
  previous.className = 'icon-button';
  previous.title = previous.ariaLabel = '이전 변경 묶음 (Shift+F7)';
  setPanelIcon(previous, 'chevron-up');
  const next = button('', () => jump(1));
  next.className = 'icon-button';
  next.title = next.ariaLabel = '다음 변경 묶음 (F7)';
  setPanelIcon(next, 'chevron-down');
  previous.dataset.hunkNav = next.dataset.hunkNav = 'true';
  const position = document.createElement('small');
  position.className = 'diff-hunk-position';
  // 그리자마자 몇 묶음인지 보인다. 옮긴 뒤에만 채우면 빈칸으로 남는다.
  const syncPosition = () => {
    const hunks = [...body.querySelectorAll('.diff-line.hunk')], at = hunks.findLastIndex(node => node.offsetTop <= body.scrollTop + 8);
    position.textContent = hunks.length ? (Math.max(0, at) + 1) + ' / ' + hunks.length : '';
  };
  position.setAttribute('aria-live', 'polite');
  // G4a: 공백 무시(git diff -w). 탭 상태(diffEntry)에 두어 배치와 함께 저장된다.
  const whitespace = button('공백 무시', () => {
    tab.diffEntry.ignoreWhitespace = !tab.diffEntry.ignoreWhitespace;
    if (!tab.diffEntry.ignoreWhitespace) delete tab.diffEntry.ignoreWhitespace;
    whitespace.setAttribute('aria-pressed', String(Boolean(tab.diffEntry.ignoreWhitespace)));
    saveWorkbenchLayout?.();
    loadDiff(tab);
  });
  whitespace.className = 'diff-whitespace';
  whitespace.title = '공백만 바뀐 줄을 무시합니다 (git diff -w)';
  whitespace.setAttribute('aria-pressed', String(Boolean(saved?.ignoreWhitespace)));
  const refresh = button('', () => loadDiff(tab));
  refresh.className = 'icon-button';
  refresh.title = refresh.ariaLabel = 'diff 새로고침';
  setPanelIcon(refresh, 'refresh');
  const body = document.createElement('div');
  body.className = 'diff-tab-body';
  body.tabIndex = 0;
  // F9: SVG는 원본 텍스트 diff와 이미지 비교를 오간다.
  const svgToggle = button('', () => {
    tab.diffEntry.svgImage = !tab.diffEntry.svgImage;
    if (!tab.diffEntry.svgImage) delete tab.diffEntry.svgImage;
    syncSvgToggle();
    saveWorkbenchLayout();
    loadDiff(tab);
  });
  svgToggle.className = 'diff-svg-toggle';
  const syncSvgToggle = () => {
    svgToggle.textContent = tab.diffEntry?.svgImage ? '텍스트 diff' : '이미지로 비교';
    svgToggle.setAttribute('aria-pressed', String(Boolean(tab.diffEntry?.svgImage)));
  };
  svgToggle.hidden = !/\.svg$/i.test(entry.name);
  // 좁은 칸에서는 이름·위치 이동·새로고침만 남기고 나머지는 ⋯로 옮긴다(styles.css의 diff-tools).
  const editor = editorButton(() => ({ root: cwd, path: entry.name, gitRoot: true }));
  const more = button('', () => {
    const box = more.getBoundingClientRect();
    const binary = host.dataset.binary === 'true';
    showContextMenu([
      ...(binary ? [] : [...modes.children, whitespace]).map(node => [node.textContent + (node.parentElement === modes ? ' 보기' : ''), () => node.click(), { checked: node.getAttribute('aria-pressed') === 'true' }]),
      ...(svgToggle.hidden ? [] : [[svgToggle.textContent, () => svgToggle.click()]]),
      ['편집기에서 열기', () => editor.querySelector('button').click()]
    ], box.right - 200, box.bottom + 3, 'diff 도구');
  });
  more.className = 'icon-button diff-more';
  more.title = more.ariaLabel = 'diff 도구 더 보기';
  more.setAttribute('aria-haspopup', 'menu');
  setPanelIcon(more, 'more');
  header.append(title, kind, statusBadge, modes, whitespace, svgToggle, previous, position, next, editor, refresh, more);
  host.addEventListener('keydown', event => {
    if (event.key === 'F7') { event.preventDefault(); jump(event.shiftKey ? -1 : 1); }
    // G4b: Alt+Shift+↓/↑ = 변경 목록의 다음·이전 파일 diff로
    else if (event.altKey && event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const moved = window.hermitChangesTree?.step(tab.diffEntry, event.key === 'ArrowDown' ? 1 : -1);
      if (!moved) { toast(event.key === 'ArrowDown' ? '마지막 파일입니다.' : '첫 파일입니다.'); return; }
      // 행을 누르면 그 파일의 diff 탭이 곧바로(동기로) 열린다. 키보드로 계속 옮겨 가도록 그 탭 본문에 포커스를 둔다.
      // 목록 행의 cwd는 검토 폴더 표기라 이 탭의 cwd 문자열과 다를 수 있다. 이름이 같고 지금 보이는 diff 탭을 고른다.
      const focusBody = () => {
        const candidates = [...diffTabs.values()].filter(other => other.diffEntry.name === moved.dataset.file && other.workArea);
        const opened = candidates.find(other => other.host.offsetParent !== null) ?? candidates[0];
        if (opened && !opened.host.contains(document.activeElement)) opened.host.querySelector('.diff-tab-body')?.focus({ preventScroll: true });
      };
      focusBody();
      // 탭을 보이게 하는 일과 변경 목록 새로고침이 다음 프레임에 포커스를 옮길 수 있어 한 번 더 둔다.
      requestAnimationFrame(() => requestAnimationFrame(focusBody));
    }
    else if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); jump(event.key === 'ArrowDown' ? 1 : -1); }
  });
  host.append(header, body);
  const tab = { name: 'diff · ' + entry.name.split('/').at(-1), icon: 'branch', host, cwd, diffEntry: { cwd, name: entry.name, kind: entry.kind, ...(entry.kind === 'base' ? { base: entry.base, ...(target ? { target } : {}), ...(scopeLabel ? { scopeLabel } : {}) } : {}), ...(saved?.ignoreWhitespace === true ? { ignoreWhitespace: true } : {}),
    ...(saved?.svgImage === true ? { svgImage: true } : {}), ...(['side', 'swipe', 'onion', 'pixels'].includes(saved?.binaryMode) ? { binaryMode: saved.binaryMode } : {}) } };
  tab.syncPosition = syncPosition;
  syncSvgToggle();
  tab.onClose = () => { diffTabs.delete(key); window.hermitBinaryDiff?.dispose(tab); };
  diffTabs.set(key, tab);
  attachWorkAreaTab(tab, area, !saved);
  if (!saved) activateWorkAreaTab(tab);
  await loadDiff(tab);
  if (!saved) linkPreview(tab);
  return tab;
}

window.openDiffTab = openDiffTab;
window.readBaseDiff = (cwd,entry) => api.reviewDiff(cwd,entry.base,entry.name ?? entry.file,
  entry.target ? { target:entry.target } : {});
window.hermitDiffTabs = { render: renderDiff };
