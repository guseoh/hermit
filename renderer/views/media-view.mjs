// F1 파일 보기 탭(텍스트가 아닌 파일): 이미지·SVG·오디오·비디오·그 밖의 바이너리(F3·F4·F6·F8)와 PDF·표의 공통 틀.
// 바이트는 main의 files-read-bytes(작업 트리) 또는 git-blob(ref)으로 받고, Blob URL로 띄운다. 탭을 닫거나 다시 읽으면 해제한다.
// 종류마다 그리는 함수는 registerFileRenderer(kind, render)로 더한다(없으면 메타 카드). 외부 문자열은 textContent로만 넣는다.
const kinds = () => window.hermitFileKinds;
const fileTabs = new Map(); // root|ref|path → tab
const renderers = new Map(); // kind → async ({ tab, body, file, view }) => void

function registerFileRenderer(kind, render) { renderers.set(kind, render); }

const absolutePath = (root, path) => String(root).replace(/[\\/]+$/, '') + '\\' + String(path).replace(/\//g, '\\');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconButton(icon, label, onClick) {
  const node = button('', onClick);
  node.className = 'icon-button';
  node.title = node.ariaLabel = label;
  setPanelIcon(node, icon);
  return node;
}

const formatTime = ms => {
  if (!Number.isFinite(ms) || !ms) return '';
  const date = new Date(ms);
  const pad = value => String(value).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
};

// 외부 앱·탐색기 단추(작업 트리 파일만. ref의 blob은 디스크에 그 내용이 없다).
function fileActions(tab) {
  const { root, path, ref } = tab.fileView;
  const list = [];
  if (!ref) {
    list.push(button('외부 앱으로 열기', () => api.filesOpenDefault(root, path).catch(report)));
    list.push(button('탐색기에서 보기', () => api.filesReveal(root, path).catch(report)));
  }
  for (const node of list) node.className = 'ghost';
  return list;
}

// 메타 카드(F8과 상한 초과): 크기, 판정한 종류(magic), 수정 시각, Git 상태, 외부 앱·탐색기.
function metaCard(tab, file, note) {
  const fk = kinds();
  const card = element('div', 'file-meta-card');
  const title = element('strong', 'file-meta-title', tab.fileView.path.split('/').at(-1));
  const rows = element('dl', 'file-meta-rows');
  const add = (label, value) => {
    if (!value) return;
    rows.append(element('dt', '', label), element('dd', '', value));
  };
  add('크기', fk.formatBytes(file?.size) + (file?.size >= 1024 ? ' (' + Number(file.size).toLocaleString('ko-KR') + ' 바이트)' : ''));
  add('종류', (file?.label ? file.label + ' · ' : '') + (fk.KIND_LABELS[file?.kind] ?? '') + (file?.mime ? ' · ' + file.mime : ''));
  add(tab.fileView.ref ? '커밋 시각' : '수정 시각', formatTime(file?.mtime));
  if (tab.fileView.ref) add('기준', tab.fileView.ref.length === 40 ? tab.fileView.ref.slice(0, 8) : tab.fileView.ref);
  add('Git 상태', tab.gitState ?? '');
  card.append(title, rows);
  if (note) card.append(element('p', 'file-meta-note', note));
  const actions = element('div', 'file-meta-actions');
  actions.append(...fileActions(tab));
  if (actions.childElementCount) card.append(actions);
  return card;
}

// 이 탭이 만든 Blob URL. 다시 읽거나 닫으면 모두 해제한다.
function blobUrl(tab, bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime || 'application/octet-stream' }));
  tab.blobUrls.push(url);
  return url;
}

function releaseView(tab) {
  for (const dispose of tab.disposers.splice(0)) { try { dispose(); } catch {} }
  for (const url of tab.blobUrls.splice(0)) URL.revokeObjectURL(url);
}

// Git 상태 한 줄(작업 트리 파일만): 변경 목록에서 이 파일의 상태를 찾는다. 저장소가 아니면 비운다.
async function gitStateOf(root, path) {
  try {
    const status = await api.gitStatus(root);
    if (!status?.root) return '';
    const rootNorm = String(status.root).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const full = (String(root).replace(/\\/g, '/').replace(/\/+$/, '') + '/' + path).toLowerCase();
    const relative = full.startsWith(rootNorm + '/') ? full.slice(rootNorm.length + 1) : path.toLowerCase();
    const hits = (status.files ?? []).filter(entry => String(entry.name).toLowerCase() === relative);
    if (!hits.length) return '변경 없음';
    const codes = { M: '수정', A: '추가', D: '삭제', R: '이름 바꿈', C: '복사', T: '형식 바뀜' };
    return hits.map(entry => entry.kind === 'new' ? '새 파일(추적 안 함)' : entry.kind === 'conflict' ? '충돌'
      : (entry.kind === 'staged' ? '스테이징됨 · ' : '작업 트리 · ') + (codes[entry.code] ?? entry.code ?? '변경')).join(', ');
  } catch { return ''; }
}

async function readFile(tab, options) {
  const { root, path, ref } = tab.fileView;
  return ref ? api.gitBlob(root, ref, path, options) : api.filesReadBytes(root, path, options);
}

async function loadFileView(tab) {
  const serial = ++tab.loadSerial;
  releaseView(tab);
  const body = tab.host.querySelector('.file-view-body');
  body.replaceChildren(element('p', 'file-view-loading', '여는 중…'));
  let file;
  try { file = await readFile(tab); }
  catch (error) {
    if (serial !== tab.loadSerial) return;
    body.replaceChildren(element('p', 'file-view-error', ipcMessage(error)));
    tab.host.dataset.state = 'error';
    return;
  }
  if (serial !== tab.loadSerial || !tab.workArea) return;
  if (!tab.fileView.ref && tab.gitState === undefined) tab.gitState = await gitStateOf(tab.fileView.root, tab.fileView.path);
  if (serial !== tab.loadSerial) return;
  // main이 바이트로 다시 판정한 종류를 따른다(확장자와 다르면 magic).
  tab.fileView.kind = file.kind;
  tab.host.dataset.kind = file.kind;
  tab.file = file;
  const fk = kinds();
  tab.info.textContent = [fk.KIND_LABELS[file.kind], fk.formatBytes(file.size)].filter(Boolean).join(' · ');
  tab.host.dataset.state = file.tooLarge ? 'too-large' : file.lfs ? 'lfs' : 'ready';
  if (file.lfs) { body.replaceChildren(metaCard(tab, file, 'LFS 포인터 · 실제 파일 아님')); return; }
  if (file.tooLarge) {
    body.replaceChildren(metaCard(tab, file, fk.formatBytes(file.limit) + '보다 커서 미리보기를 하지 않습니다.'));
    return;
  }
  const render = renderers.get(file.kind);
  if (!render) { body.replaceChildren(metaCard(tab, file)); return; }
  try {
    await render({ tab, body, file, url: () => blobUrl(tab, file.bytes, file.mime), metaCard: note => metaCard(tab, file, note), element, iconButton, readFile: options => readFile(tab, options) });
  } catch (error) {
    if (serial !== tab.loadSerial) return;
    body.replaceChildren(metaCard(tab, file, '미리보기를 만들지 못했습니다 · ' + ipcMessage(error)));
  }
}

// openFileTab(라우터)이 텍스트가 아닌 종류를 여는 곳.
async function openMediaTab({ root, path, kind, ref, area = workAreaFor(), saved }) {
  const key = root + '|' + (ref ?? '') + '|' + path;
  const existing = fileTabs.get(key);
  if (existing?.workArea) {
    if (!saved) activateWorkAreaTab(existing);
    return existing;
  }
  const fk = kinds();
  const host = element('section', 'work-document file-view');
  host.dataset.kind = kind;
  const header = element('header', 'source-header file-view-header');
  const name = path.split('/').at(-1);
  const title = element('span', 'file-view-title', path);
  title.title = absolutePath(root, path) + (ref ? ' @ ' + ref : '');
  const info = element('small', 'file-view-info', fk.KIND_LABELS[kind] ?? '');
  const tools = element('div', 'file-view-tools');
  const copyPath = iconButton('copy', '경로 복사', async () => {
    await api.copy(path);
    toast('경로를 복사했습니다 · ' + path, { kind: 'info', timeout: 1800 });
  });
  const reload = iconButton('refresh', '다시 읽기', () => loadFileView(tab));
  header.append(title);
  if (ref) header.append(element('small', 'file-view-ref', ref.length === 40 ? ref.slice(0, 8) : ref));
  header.append(info, tools, copyPath);
  if (!ref) {
    header.append(iconButton('folder-open', '탐색기에서 보기', () => api.filesReveal(root, path).catch(report)));
    header.append(iconButton('external', '외부 앱으로 열기', () => api.filesOpenDefault(root, path).catch(report)));
  }
  header.append(reload);
  const body = element('div', 'file-view-body');
  body.tabIndex = 0;
  host.append(header, body);
  const tab = {
    name: name + (ref ? ' @ ' + (ref.length === 40 ? ref.slice(0, 7) : ref) : ''),
    icon: fk.KIND_ICONS[kind] ?? 'file', host, cwd: root, info, tools,
    fileView: { root, path, kind, ...(ref ? { ref } : {}), state: saved?.view && typeof saved.view === 'object' ? { ...saved.view } : {} },
    blobUrls: [], disposers: [], loadSerial: 0
  };
  tab.onClose = () => {
    fileTabs.delete(key);
    tab.loadSerial++;
    releaseView(tab);
  };
  fileTabs.set(key, tab);
  attachWorkAreaTab(tab, area, !saved);
  if (!saved) activateWorkAreaTab(tab);
  await loadFileView(tab);
  return tab;
}

// 탭 상태(보던 위치·배율 등)를 저장 값으로. 보기가 바뀌면 saveWorkbenchLayout이 다시 읽는다.
function describeFileTab(tab) {
  const { root, path, kind, ref, state } = tab.fileView;
  return { type: 'file', root, path, kind, ...(ref ? { ref } : {}), ...(state && Object.keys(state).length ? { view: state } : {}) };
}

window.hermitMediaView = { open: openMediaTab, register: registerFileRenderer, describe: describeFileTab, reload: loadFileView, metaCard, blobUrl, releaseView, fileTabs };
