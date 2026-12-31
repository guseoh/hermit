// 파일 탐색·내용 검색(검토 패널의 "파일"·"검색" 탭)과 소스 탭.
// 트리는 폴더를 펼칠 때 한 단계씩 불러오고, 검색은 rg(없으면 git grep)로 작업 폴더 안만 찾는다.
// 파일을 누르면 메인 작업 영역에 소스 탭으로 열고, 선택한 줄을 대화에 첨부할 수 있다. Markdown만 그 자리에서 고칠 수 있다.
import { createMarkdownEdit } from './markdown-edit.mjs';
const tree = byId('files-tree');
const rootLabel = byId('files-root');
function selectFolder() {
  const choose = document.querySelector('.review-target-pick');
  if (choose && !choose.disabled) choose.click();
  else addProjectFolder();
}
const expanded = new Map(); // root → Set(펼친 폴더 경로)
const listings = new Map(); // root|path → 항목 목록(새로 고칠 때까지 캐시)
let currentRoot = null;
let renderToken = 0;

function filesRoot() {
  return reviewCwd() ?? null;
}

async function listing(root, path) {
  const key = root + '|' + path;
  if (!listings.has(key)) listings.set(key, api.filesList(root, path).catch(error => { listings.delete(key); throw error; }));
  return listings.get(key);
}

function rowFor(root, entry, depth) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'files-row';
  row.dataset.path = entry.path;
  row.dataset.ignored = String(!!entry.ignored);
  row.style.setProperty('--depth', depth);
  row.setAttribute('role', 'treeitem');
  const open = entry.dir && expanded.get(root)?.has(entry.path);
  if (entry.dir) row.setAttribute('aria-expanded', String(!!open));
  const icon = document.createElement('span');
  if (window.hermitIconPack) window.hermitIconPack.renderFileIcon(icon, entry.name, entry.dir, open);
  else setPanelIcon(icon, entry.dir ? (open ? 'folder-open' : 'folder') : 'files');
  const name = document.createElement('span');
  name.className = 'files-name';
  name.textContent = entry.name;
  row.append(icon, name);
  row.title = entry.path;
  row.onclick = () => {
    if (!entry.dir) return openFileTab(root, entry.path).catch(report);
    const set = expanded.get(root) ?? new Set();
    expanded.set(root, set);
    if (!set.delete(entry.path)) set.add(entry.path);
    renderTree().catch(report);
  };
  row.oncontextmenu = async event => {
    event.preventDefault();
    const absPath = root.replace(/[\\/]+$/, '') + '\\' + entry.path.replace(/\//g, '\\');
    const dirPath = entry.dir ? absPath : absPath.replace(/[\\/][^\\/]+$/, '');
    const editors = !entry.dir ? await api.editorsList?.().catch(() => []) : [];
    const primaryEditor = Array.isArray(editors) ? editors.find(ed => ed.available !== false) : null;
    showContextMenu([
      ['@경로 활성 터미널에 넣기', () => window.ptyBridge?.pasteToActiveTerminal?.('@' + entry.path + ' ', { label: entry.name })],
      null,
      ['상대 경로 복사', async () => { await api.copy(entry.path); toast('상대 경로를 복사했습니다.', { kind: 'info', timeout: 1800 }); }],
      ['전체 경로 복사', async () => { await api.copy(absPath); toast('전체 경로를 복사했습니다.', { kind: 'info', timeout: 1800 }); }],
      null,
      ['이 폴더에서 새 터미널', () => newShellTab(dirPath, workAreaFor())],
      ['탐색기에서 열기', () => api.openInExplorer(dirPath)],
      primaryEditor ? [primaryEditor.name + '(으)로 열기', () => api.editorOpen(primaryEditor.id, root, entry.path, 1)] : null
    ], event.clientX, event.clientY, entry.name);
  };
  return row;
}

tree.addEventListener('keydown', event => {
  const rows = [...tree.querySelectorAll('.files-row')];
  const current = document.activeElement?.closest?.('.files-row');
  const index = rows.indexOf(current);
  if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const expandedState = current.getAttribute('aria-expanded');
  const focusPath = path => tree.querySelector('.files-row[data-path="' + CSS.escape(path) + '"]')?.focus();
  let target;
  if (event.key === 'ArrowDown') target = rows[index + 1];
  else if (event.key === 'ArrowUp') target = rows[index - 1];
  else if (event.key === 'Home') target = rows[0];
  else if (event.key === 'End') target = rows.at(-1);
  else if (event.key === 'ArrowRight') {
    if (expandedState === 'false') { event.preventDefault(); current.click(); return; }
    if (expandedState === 'true') target = rows[index + 1];
  } else if (event.key === 'ArrowLeft') {
    if (expandedState === 'true') { event.preventDefault(); current.click(); return; }
    const parent = current.dataset.path.split('/').slice(0, -1).join('/');
    if (parent) { event.preventDefault(); focusPath(parent); return; }
  } else return;
  event.preventDefault();
  target?.focus();
});

async function renderTree() {
  const token = ++renderToken;
  const root = filesRoot();
  if (root !== currentRoot) currentRoot = root;
  rootLabel.textContent = root ? root.split(/[\\/]/).filter(Boolean).at(-1) ?? root : '작업 폴더 없음';
  rootLabel.title = root ?? '';
  if (!root) {
    const note = document.createElement('p');
    note.className = 'files-note empty';
    note.dataset.emptyKind = 'disconnected';
    note.textContent = '연결된 작업 폴더가 없습니다.';
    note.append(button('폴더 선택', selectFolder));
    tree.replaceChildren(note);
    return;
  }
  const rows = [];
  async function walk(path, depth) {
    let result;
    try {
      result = await listing(root, path);
    } catch (err) {
      // R05.1: 접근 불가 하위 폴더는 해당 폴더 위치에만 오류·재시도를 표시하고 형제 폴더 탐색을 막지 않는다.
      if (depth > 0) {
        const errRow = document.createElement('div');
        errRow.className = 'files-note files-folder-error';
        errRow.style.setProperty('--depth', depth);
        const msg = document.createElement('span');
        msg.textContent = '접근 불가: ' + ipcMessage(err);
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'ghost';
        retry.textContent = '다시 시도';
        retry.onclick = () => { listings.delete(root + '|' + path); renderTree().catch(report); };
        errRow.append(msg, retry);
        rows.push(errRow);
        return;
      }
      throw err;
    }
    for (const entry of result.entries) {
      rows.push(rowFor(root, entry, depth));
      if (entry.dir && expanded.get(root)?.has(entry.path)) await walk(entry.path, depth + 1);
    }
    if (result.truncated) {
      const more = document.createElement('p');
      more.className = 'files-note';
      more.style.setProperty('--depth', depth);
      more.textContent = '항목이 많아 처음 2000개만 보여 줍니다.';
      rows.push(more);
    }
  }
  try { await walk('', 0); }
  catch (error) {
    if (token !== renderToken) return;
    const note = document.createElement('p');
    note.className = 'files-note';
    note.textContent = ipcMessage(error);
    tree.replaceChildren(note);
    return;
  }
  if (token !== renderToken) return;
  if (!rows.length) {
    const note = document.createElement('p');
    note.className = 'files-note empty';
    note.dataset.emptyKind = 'empty';
    note.textContent = '이 폴더에 표시할 파일이 없습니다.';
    note.append(button('폴더 선택', selectFolder));
    tree.replaceChildren(note);
    return;
  }
  const prevScroll = tree.scrollTop;
  const focused = document.activeElement?.closest?.('.files-row')?.dataset.path;
  tree.replaceChildren(...rows);
  tree.scrollTop = prevScroll;
  if (focused) tree.querySelector('.files-row[data-path="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
}

function refreshFilesView(force = false) {
  if (force) for (const key of [...listings.keys()]) if (key.startsWith(filesRoot() + '|')) listings.delete(key);
  return renderTree().catch(report);
}

byId('refresh-files').onclick = () => refreshFilesView(true);
// R05: 전체 접기 버튼(30px 도구 줄)
(() => {
  const toolbar = byId('refresh-files')?.parentElement;
  if (!toolbar || byId('collapse-all-files')) return;
  const collapseBtn = document.createElement('button');
  collapseBtn.id = 'collapse-all-files';
  collapseBtn.type = 'button';
  collapseBtn.className = 'icon-button';
  collapseBtn.title = collapseBtn.ariaLabel = '모든 폴더 접기';
  setPanelIcon(collapseBtn, 'minus');
  collapseBtn.onclick = () => {
    const root = filesRoot();
    if (root) expanded.get(root)?.clear();
    renderTree().catch(report);
  };
  toolbar.append(collapseBtn);
})();
window.refreshFilesView = refreshFilesView;

// 작업·패널을 바꾸면(검토 대상 폴더가 바뀌면) 그 폴더의 트리를 보여 준다.
let searchRoot;
function filesRootMaybeChanged() {
  if (byId('results-panel').dataset.review === 'search' && filesRoot() !== searchRoot) {
    clearTimeout(searchTimer);
    ++searchSerial;
    searchResults.replaceChildren();
    searchSummary.textContent = '';
    searchRoot = filesRoot();
    if (!searchComposing) runSearch();
  }
  if (byId('results-panel').dataset.review === 'files' && filesRoot() !== currentRoot) refreshFilesView();
}

// ── 내용 검색 ─────────────────────────────────────────────────────────────────
const searchInput = byId('search-query');
const searchSummary = byId('search-summary');
const searchResults = byId('search-results');
let searchTimer = 0;
let searchSerial = 0;
let shownSearch = '';

function highlightMatch(text, query, options) {
  const fragment = document.createDocumentFragment();
  let pattern;
  try {
    pattern = new RegExp(options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), options.caseSensitive ? 'g' : 'gi');
  } catch { fragment.append(text); return fragment; }
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (!match[0]) break;
    fragment.append(text.slice(last, match.index));
    const mark = document.createElement('mark');
    mark.textContent = match[0];
    fragment.append(mark);
    last = match.index + match[0].length;
  }
  fragment.append(text.slice(last));
  return fragment;
}

let searchComposing = false;
async function runSearch() {
  const root = filesRoot();
  searchRoot = root;
  const query = searchInput.value;
  const wordOpt = byId('search-word')?.checked === true;
  const options = { caseSensitive: byId('search-case').checked, regex: byId('search-regex').checked, wholeWord: wordOpt };
  const serial = ++searchSerial;
  const searchKey = JSON.stringify([root, query, options]);
  if (searchKey !== shownSearch) {
    searchResults.replaceChildren();
    searchSummary.title = '';
  }
  if (!root || !query.trim()) {
    searchSummary.dataset.state = 'idle';
    searchSummary.textContent = root ? '검색어를 입력하세요.' : '작업을 열면 그 폴더에서 찾습니다.';
    searchSummary.append(root ? button('검색어 입력', () => searchInput.focus()) : button('폴더 선택', selectFolder));
    searchResults.replaceChildren();
    return;
  }
  // R06.2: 잘못된 정규식을 검색 전에 명시적으로 구분한다.
  if (options.regex) {
    try { new RegExp(query); }
    catch (err) {
      searchSummary.dataset.state = 'error';
      searchSummary.textContent = '정규식 오류: ' + (err?.message || '구문이 올바르지 않습니다.');
      searchSummary.append(button('검색어 수정', () => searchInput.select()));
      searchResults.replaceChildren();
      return;
    }
  }
  const effectiveQuery = (!options.regex && options.wholeWord)
    ? '\\b' + query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b'
    : query;
  const effectiveOptions = (!options.regex && options.wholeWord)
    ? { ...options, regex: true }
    : options;
  searchSummary.dataset.state = 'loading';
  searchSummary.textContent = '찾는 중…';
  let result;
  try { result = await api.filesSearch(root, effectiveQuery, effectiveOptions); }
  catch (error) {
    if (serial !== searchSerial || filesRoot() !== root || searchInput.value !== query) return;
    searchSummary.dataset.state = 'error';
    searchSummary.textContent = ipcMessage(error);
    searchSummary.append(button('다시 검색', runSearch));
    searchResults.replaceChildren();
    return;
  }
  // R06.1: 루트·검색어·옵션·요청 세대가 모두 일치할 때만 반영하고 늦은 이전 응답은 폐기한다.
  if (serial !== searchSerial || filesRoot() !== root || searchInput.value !== query) return;
  const groups = new Map();
  for (const match of result.matches) {
    if (!groups.has(match.path)) groups.set(match.path, []);
    groups.get(match.path).push(match);
  }
  searchSummary.dataset.state = result.matches.length ? 'ok' : 'empty';
  searchSummary.textContent = result.matches.length
    ? '파일 ' + groups.size + '개 · ' + result.matches.length + '곳' + (result.truncated ? ' (처음 ' + result.matches.length + '곳만)' : '') + (result.engine === 'git' ? ' · git grep' : '')
    : '일치하는 내용이 없습니다.';
  if (!result.matches.length) searchSummary.append(button('검색어 바꾸기', () => searchInput.select()));
  if (result.warning) {
    searchSummary.textContent += ' · 일부 파일은 읽지 못했습니다';
    searchSummary.title = result.warning;
  } else searchSummary.title = '';
  const same = shownSearch === searchKey;
  const previousScroll = same ? searchResults.scrollTop : 0;
  const folded = new Set(same ? [...searchResults.querySelectorAll('details:not([open])')].map(group => group.dataset.path) : []);
  shownSearch = searchKey;
  searchResults.replaceChildren(...[...groups].map(([path, matches]) => {
    const group = document.createElement('details');
    group.dataset.path = path;
    group.open = !folded.has(path);
    group.className = 'search-group';
    const summary = document.createElement('summary');
    const name = document.createElement('span');
    name.textContent = path.split('/').at(-1);
    const folder = document.createElement('small');
    folder.textContent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const count = document.createElement('span');
    count.className = 'search-count';
    count.textContent = matches.length;
    summary.append(name, folder, count);
    summary.title = path;
    group.append(summary, ...matches.map(match => {
      const row = button('', () => {
        if (filesRoot() !== root || searchInput.value !== query) return runSearch();
        return openFileTab(root, path, { line: match.line }).catch(report);
      });
      row.className = 'search-match';
      const line = document.createElement('span');
      line.className = 'search-line';
      line.textContent = match.line;
      const text = document.createElement('span');
      text.className = 'search-text';
      text.append(highlightMatch(match.text.trimStart(), effectiveQuery, effectiveOptions));
      row.append(line, text);
      row.title = path + ':' + match.line;
      return row;
    }));
    return group;
  }));
  searchResults.scrollTop = previousScroll;
}

// R06.1: IME 조합 중에는 검색을 시작하지 않고, 확정 후 200ms 입력 정지 시 요청한다.
searchInput.addEventListener('compositionstart', () => { ++searchSerial; searchComposing = true; clearTimeout(searchTimer); });
searchInput.addEventListener('compositionend', () => { searchComposing = false; clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 200); });
byId('search-form').onsubmit = event => { event.preventDefault(); if (searchComposing) return; clearTimeout(searchTimer); runSearch(); };
searchInput.addEventListener('input', () => { if (searchComposing) return; clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 200); });
for (const id of ['search-case', 'search-regex', 'search-word']) byId(id)?.addEventListener('change', runSearch);

// ── 소스 탭: 줄 번호와 구문 강조가 있는 읽기 전용 보기 ──────────────────────────────
const sourceTabs = new Map(); // root|path → tab
const languageOf = path => {
  const ext = path.split('.').at(-1).toLowerCase();
  return { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'ts', tsx: 'ts', json: 'json', py: 'py', ps1: 'ps', psm1: 'ps', sh: 'sh', go: 'go', rs: 'rust',
    java: 'java', kt: 'java', cs: 'java', c: 'java', h: 'java', cpp: 'java', css: 'css', scss: 'css', html: 'html', xml: 'html', vue: 'html', sql: 'sql',
    yml: 'yaml', yaml: 'yaml', toml: 'toml', md: 'text' }[ext] ?? 'text';
};

function lineOf(code, node, offset) {
  const range = document.createRange();
  range.setStart(code, 0);
  range.setEnd(node, offset);
  return range.toString().split('\n').length;
}

function revealLine(tab, line) {
  const view = tab.host.querySelector('.source-scroll');
  const marker = tab.host.querySelector('.source-current');
  const height = Number.parseFloat(getComputedStyle(tab.host.querySelector('.source-code')).lineHeight) || 18;
  marker.hidden = !line;
  if (!line) return;
  marker.style.top = (line - 1) * height + 'px';
  marker.style.height = height + 'px';
  view.scrollTop = Math.max(0, (line - 1) * height - view.clientHeight / 3);
  tab.sourceLine = line;
}

// C9: Markdown은 [미리보기 | 원본 | 편집]을 두고 기본은 미리보기. 경로:줄로 들어오면 원본의 그 줄로 연다.
const isMarkdownPath = path => /\.(md|markdown)$/i.test(path);

// 제목으로 가는 링크(#제목): 제목 글자를 GitHub 방식에 가깝게 줄인 값끼리 맞춘다.
const headingSlug = text => String(text ?? '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');

async function openSourceTab(root, path, line, area = workAreaFor(), saved, { strict = false } = {}) {
  const checked = strict ? await api.filesRead(root,path) : null;
  if (strict && (!Number.isSafeInteger(line) || line < 1 || line > checked.text.split('\n').length)) {
    throw new Error('파일의 줄 범위를 벗어났습니다.');
  }
  const key = root + '|' + path;
  const existing = sourceTabs.get(key);
  if (existing?.workArea) {
    if (!saved) activateWorkAreaTab(existing);
    if (line) existing.setSourceMode?.('raw');
    // 바로 이동한다. 탭을 막 앞에 띄운 직후라도 크기 계산은 동기적으로 되고, 가려진 창에서는 rAF가 멈추기 때문이다.
    revealLine(existing, line);
    return existing;
  }
  const file = checked ?? await api.filesRead(root, path);
  const host = document.createElement('section');
  host.className = 'work-document source-document';
  const header = document.createElement('header');
  header.className = 'source-header';
  const title = document.createElement('span');
  title.textContent = file.path;
  title.title = root + '\\' + file.path.replace(/\//g, '\\');
  let lines = [];
  const kind = isMarkdownPath(file.path) ? '' : '읽기 전용 · ';
  const info = document.createElement('small');
  header.setAttribute('aria-label', kind + file.path);
  // 고른 줄을 "path:L10-L20" 참조와 코드 블록으로 활성 터미널에 붙여 넣는다(선택이 없으면 참조만 복사).
  const selectedRange = () => {
    const selection = getSelection();
    const code = host.querySelector('.source-code');
    if (!selection.rangeCount || !code.contains(selection.anchorNode)) return null;
    const range = selection.getRangeAt(0);
    const first = lineOf(code, range.startContainer, range.startOffset);
    const last = Math.max(first, lineOf(code, range.endContainer, range.endOffset) - (range.toString().endsWith('\n') ? 1 : 0));
    return { first, last, reference: file.path + ':L' + first + (last > first ? '-L' + last : '') };
  };
  const attach = button('터미널로…', () => {
    const picked = selectedRange();
    if (!picked) return status('붙여 넣을 줄을 먼저 선택하세요.');
    const fence = '```' + (languageOf(file.path) === 'text' ? '' : languageOf(file.path));
    const snippet = picked.reference + '\n' + fence + '\n' + lines.slice(picked.first - 1, picked.last).join('\n') + '\n```';
    window.ptyBridge.openTargetMenu(attach, snippet, { label: picked.reference });
  });
  attach.title = '선택한 줄을 경로와 함께 붙여 넣을 터미널 선택';
  attach.setAttribute('aria-haspopup', 'menu');
  attach.onmousedown = event => event.preventDefault();
  const copyReference = button('', async () => {
    const picked = selectedRange();
    const reference = picked?.reference ?? file.path + ':L' + (tab.sourceLine ?? topLine());
    await api.copy(reference);
    toast('복사했습니다 · ' + reference, { kind: 'info', timeout: 2000 });
  });
  copyReference.className = 'icon-button';
  copyReference.title = copyReference.ariaLabel = '경로:줄 복사';
  setPanelIcon(copyReference, 'copy');
  attach.className = 'ghost';
  header.append(title, info, editorButton(() => ({ root, path: file.path, line: tab.sourceLine ?? topLine() })), copyReference, attach);
  const scroll = document.createElement('div');
  scroll.className = 'source-scroll';
  // 표시 중인 맨 윗줄: 검색으로 간 줄이 없을 때 편집기에서 여기서부터 연다.
  const topLine = () => Math.max(1, Math.floor(scroll.scrollTop / 18) + 1);
  const gutter = document.createElement('pre');
  gutter.className = 'source-gutter';
  gutter.setAttribute('aria-hidden', 'true');
  const body = document.createElement('div');
  body.className = 'source-body';
  const current = document.createElement('div');
  current.className = 'source-current';
  current.hidden = true;
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  code.className = 'source-code';
  const drawText = () => {
    lines = file.text.split('\n');
    info.textContent = kind + lines.length + '줄';
    gutter.textContent = lines.map((_, index) => index + 1).join('\n');
    // 큰 파일은 강조 없이 보여 준다(렌더링 비용을 줄이려고).
    const tokens = file.text.length <= 300000 ? markdown.highlightTokens(file.text, languageOf(file.path)) : [{ type: 'plain', text: file.text }];
    code.replaceChildren(...tokens.map(token => {
      if (token.type === 'plain') return token.text;
      const span = document.createElement('span');
      span.className = 'tok-' + token.type;
      span.textContent = token.text;
      return span;
    }));
  };
  drawText();
  pre.append(code);
  body.append(current, pre);
  scroll.append(gutter, body);
  host.append(header, scroll);
  // 아이콘 'note'는 Markdown 노트 탭이 쓰므로 소스 탭은 'files'를 쓴다.
  const tab = { name: file.path.split('/').at(-1), icon: 'files', host, cwd: root, sourceFile: { root, path: file.path } };
  const blobUrls = [];
  const freeImages = () => { for (const url of blobUrls.splice(0)) URL.revokeObjectURL(url); };
  tab.onClose = () => { sourceTabs.delete(key); freeImages(); };
  if (isMarkdownPath(file.path)) {
    const docDir = file.path.split('/').slice(0, -1).join('/');
    let preview = null;
    // 이미지: 작업 폴더 안의 것만 바이트로 읽어 blob URL로 띄운다(탭을 닫으면 해제). 밖이나 주소는 자리 글자로 남긴다.
    const loadImages = article => {
      for (const slot of article.querySelectorAll('.md-image')) {
        const ref = markdown.resolveLocalRef(docDir, slot.dataset.src);
        if (!ref?.path) { slot.dataset.blocked = 'true'; slot.title = '작업 폴더 밖이나 주소의 이미지는 열지 않습니다 · ' + slot.dataset.src; continue; }
        api.filesReadBytes(root, ref.path, 'image').then(read => {
          if (!sourceTabs.has(key) || !preview?.contains(article)) return; // 닫았거나 고친 글로 다시 그렸다
          const url = URL.createObjectURL(new Blob([read.bytes], { type: read.mime }));
          blobUrls.push(url);
          const image = document.createElement('img');
          image.className = 'md-image-img';
          image.alt = slot.textContent.replace(/^\[이미지(?:: )?|\]$/g, '');
          image.title = read.path;
          image.src = url;
          slot.replaceWith(image);
        }, error => { slot.dataset.failed = 'true'; slot.title = (error?.message ?? String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); });
      }
    };
    const openLocal = link => {
      const ref = markdown.resolveLocalRef(docDir, link.dataset.path);
      if (!ref) { toast('작업 폴더 밖의 링크는 열지 않습니다 · ' + link.dataset.path, { kind: 'info', timeout: 3000 }); return; }
      if (!ref.path) {
        const wanted = headingSlug(decodeURIComponent(ref.anchor));
        const heading = [...preview.querySelectorAll('h1, h2, h3, h4, h5, h6')].find(node => headingSlug(node.textContent) === wanted);
        heading?.scrollIntoView({ block: 'start' });
        return;
      }
      openFileTab(root, ref.path, { area: tab.workArea ?? area }).catch(report);
    };
    const buildPreview = () => {
      preview = document.createElement('div');
      preview.className = 'source-preview';
      const article = document.createElement('article');
      article.className = 'source-preview-body chat-message';
      markdown.renderMarkdown(article, file.text, { local: true });
      let cursor = 0;
      for (const block of article.children) {
        const sample = block.textContent.trim().split('\n')[0].slice(0, 28);
        if (!sample) continue;
        for (let i = cursor; i < Math.min(lines.length, cursor + 100); i++) {
          if (!lines[i].includes(sample)) continue;
          block.dataset.sourceLine = String(i + 1);
          cursor = i + 1;
          break;
        }
      }
      preview.append(article);
      preview.addEventListener('click', event => {
        const link = event.target.closest?.('a.md-local-link');
        if (!link) return;
        event.preventDefault();
        openLocal(link);
      });
      loadImages(article);
      host.append(preview);
    };
    const modes = document.createElement('div');
    modes.className = 'segmented source-mode';
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'Markdown 보기');
    const previewButton = button('미리보기', () => setSourceMode('preview'));
    const rawButton = button('원본', () => setSourceMode('raw'));
    const editButton = button('편집', async () => { if (await edit.load() && tab.workArea) { setSourceMode('edit'); edit.editor.focus(); } });
    modes.append(previewButton, rawButton, editButton);
    title.after(modes);
    const saveButton = button('저장', () => edit.save());
    saveButton.className = 'source-save';
    saveButton.title = '저장 (Ctrl+S)';
    info.after(saveButton);
    const edit = createMarkdownEdit({ root, path: file.path, tab,
      reveal: () => { if (tab.workArea) activateWorkAreaTab(tab); setSourceMode('edit'); },
      onChange: () => { showSaved(); window.refreshTabGlyphs?.(); } });
    const showSaved = () => {
      saveButton.hidden = !tab.dirty && tab.sourceMode !== 'edit';
      saveButton.disabled = !tab.dirty;
      info.textContent = tab.dirty ? '저장 안 됨' : (tab.sourceMode === 'edit' ? edit.editor.value.split('\n').length : lines.length) + '줄';
    };
    host.append(edit.editor);
    // 편집칸의 글을 원본·미리보기에 옮긴다. 저장하지 않은 글도 미리 볼 수 있다.
    const takeEdited = () => {
      if (edit.editor.value === file.text.replace(/\r\n/g, '\n')) return;
      file.text = edit.editor.value;
      drawText();
      preview?.remove();
      preview = null;
      freeImages();
    };
    const viewOf = mode => mode === 'raw' ? scroll : mode === 'edit' ? edit.editor : preview;
    const setSourceMode = mode => {
      const old = tab.sourceMode ? viewOf(tab.sourceMode) : null;
      const fraction = old ? old.scrollTop / Math.max(1, old.scrollHeight - old.clientHeight) : 0;
      const blocks = () => [...(preview?.querySelector('.source-preview-body')?.children || [])];
      const block = old === preview && preview ? blocks().find(node => node.getBoundingClientRect().bottom > preview.getBoundingClientRect().top) : null;
      const readingLine = old === scroll ? topLine() : Number(block?.dataset.sourceLine);
      if (tab.sourceMode === 'edit' && mode !== 'edit') takeEdited();
      tab.sourceMode = mode === 'raw' || mode === 'edit' ? mode : 'preview';
      if (tab.sourceMode === 'preview' && !preview) buildPreview();
      scroll.hidden = tab.sourceMode !== 'raw';
      edit.editor.hidden = tab.sourceMode !== 'edit';
      if (preview) preview.hidden = tab.sourceMode !== 'preview';
      for (const [name, node] of [['preview', previewButton], ['raw', rawButton], ['edit', editButton]]) node.setAttribute('aria-pressed', String(tab.sourceMode === name));
      // 원본에서만 쓰는 단추(선택한 줄 붙여넣기)는 다른 보기에서 숨긴다.
      attach.hidden = tab.sourceMode !== 'raw';
      showSaved();
      host.dataset.sourceMode = tab.sourceMode;
      const next = viewOf(tab.sourceMode);
      if (old && next && next !== old) {
        next.scrollTop = fraction * Math.max(0, next.scrollHeight - next.clientHeight);
        if (readingLine && next === scroll) scroll.scrollTop = 18 * (readingLine - 1);
        else if (readingLine) {
          const anchor = blocks().filter(node => Number(node.dataset.sourceLine) <= readingLine).at(-1);
          if (anchor) preview.scrollTop += anchor.getBoundingClientRect().top - preview.getBoundingClientRect().top;
        }
      }
    };
    tab.setSourceMode = setSourceMode;
    setSourceMode(saved?.mode === 'raw' || saved?.mode === 'preview' ? saved.mode : line ? 'raw' : 'preview');
  }
  sourceTabs.set(key, tab);
  attachWorkAreaTab(tab, area, !saved);
  if (!saved) activateWorkAreaTab(tab);
  revealLine(tab, line);
  return tab;
}

// ── F1 라우터: 모든 진입점(트리·빠른 열기·검색·터미널 링크·변경 패널·diff·Markdown 링크)이 여기를 거친다 ──
// 종류는 확장자로 먼저 정하고(file-kinds.mjs), 보기 안에서 main이 바이트로 다시 판정한다.
// text·markdown은 소스 탭. 소스 탭이 바이너리나 너무 큰 파일이라 거절하면 파일 보기(메타 카드)로 연다.
// options: { line, ref, area, saved }. ref(커밋·체크포인트)의 파일은 늘 파일 보기로 연다(git-blob).
async function openFileTab(root, path, options = {}) {
  const { line, ref, saved } = options;
  const area = options.area ?? workAreaFor();
  const fk = window.hermitFileKinds;
  const kind = (fk && fk.KINDS.includes(saved?.kind) ? saved.kind : fk?.kindFromPath(path)) ?? 'text';
  const media = window.hermitMediaView;
  if (!media || (!ref && (fk?.isTextKind(kind) ?? true))) {
    try {
      return await openSourceTab(root, path, line, area, saved?.type === 'source' ? saved : undefined);
    } catch (error) {
      if (!media || !/바이너리 파일|2MB 이하/.test(String(error?.message ?? error))) throw error;
      return media.open({ root, path, kind: /바이너리/.test(String(error?.message)) ? 'binary' : kind, area, saved });
    }
  }
  return media.open({ root, path, kind, ref, area, saved });
}

// ── 외부 편집기: 설치된 VS Code·Cursor·Antigravity 중 고른 것(기본은 처음 찾은 것)으로 파일을 그 줄에 연다 ──
const editorKey = 'workbench.editor';
let editorList;
function installedEditors() {
  editorList ??= api.editorsList().catch(() => []);
  return editorList;
}
// target(): { root, path, line, gitRoot } — 누르는 순간의 위치(소스 탭은 표시 중인 줄).
function editorButton(target) {
  const wrap = document.createElement('span');
  wrap.className = 'editor-open';
  const open = button('편집기에서 열기', async () => {
    const { root, path, line, gitRoot } = target();
    try {
      if (picker.dataset.empty) {
        await api.copy(root.replace(/[\\/]+$/, '') + '/' + path);
        toast('파일 경로를 복사했습니다.');
        return;
      }
      const result = await api.editorOpen(picker.value || null, root, path, line, gitRoot === true);
      status(result.editor ? result.editor + '에서 ' + path + (line ? ':' + line : '') + '을 열었습니다.' : '기본 앱으로 ' + path + '을 열었습니다.');
    } catch (error) { report(error); }
  });
  open.className = 'ghost';
  const picker = document.createElement('select');
  picker.setAttribute('aria-label', '열 편집기');
  picker.hidden = true;
  picker.onchange = () => { try { localStorage.setItem(editorKey, picker.value); } catch {} };
  installedEditors().then(list => {
    picker.replaceChildren(...list.map(editor => new Option(editor.name, editor.id)));
    let saved = null;
    try { saved = localStorage.getItem(editorKey); } catch {}
    if (list.some(editor => editor.id === saved)) picker.value = saved;
    picker.hidden = list.length < 2;
    if (!list.length) picker.dataset.empty = 'true';
    open.textContent = list.length ? '편집기에서 열기' : '경로 복사';
    open.title = list.length ? '선택한 편집기에서 이 줄로 엽니다' : '편집기를 찾지 못해 파일 경로를 복사합니다';
  });
  wrap.append(picker, open);
  return wrap;
}

Object.assign(window, { refreshFilesView, openSourceTab, openFileTab, filesRootMaybeChanged, editorButton });
