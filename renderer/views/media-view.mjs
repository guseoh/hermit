// F1 파일 보기 탭(텍스트가 아닌 파일): 이미지·SVG·오디오·비디오·그 밖의 바이너리(F3·F4·F6·F8)와 PDF·표의 공통 틀.
// 바이트는 main의 files-read-bytes(작업 트리) 또는 git-blob(ref)으로 받고, Blob URL로 띄운다. 탭을 닫거나 다시 읽으면 해제한다.
// 종류마다 그리는 함수는 registerFileRenderer(kind, render)로 더한다(없으면 메타 카드). 외부 문자열은 textContent로만 넣는다.
const kinds = () => window.hermitFileKinds;
const fileTabs = new Map(); // root|ref|path → tab
const renderers = new Map(); // kind → async ({ tab, body, file, view }) => void

// options.readOptions: 그 종류를 읽을 때 넘길 값(표는 앞부분만 { head: true }).
const readOptionsByKind = new Map();
function registerFileRenderer(kind, render, options = {}) {
  renderers.set(kind, render);
  if (options.readOptions) readOptionsByKind.set(kind, options.readOptions);
}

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
  delete tab.host.dataset.loaded;
  const body = tab.host.querySelector('.file-view-body');
  body.replaceChildren(element('p', 'file-view-loading', '여는 중…'));
  let file;
  try { file = await readFile(tab, readOptionsByKind.get(tab.fileView.kind)); }
  catch (error) {
    if (serial !== tab.loadSerial) return;
    body.replaceChildren(element('p', 'file-view-error', ipcMessage(error)),
      button('다시 읽기', () => { if (serial === tab.loadSerial) return loadFileView(tab); }));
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
    let cachedUrl = null;
    await render({ tab, body, file, url: () => (cachedUrl ??= blobUrl(tab, file.bytes, file.mime)), metaCard: note => metaCard(tab, file, note), element, iconButton, readFile: options => readFile(tab, options) });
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
  tools.setAttribute('role', 'toolbar');
  tools.setAttribute('aria-label', '보기 도구');
  const copyPath = iconButton('copy', '경로 복사', async () => {
    await api.copy(path);
    toast('경로를 복사했습니다 · ' + path, { kind: 'info', timeout: 1800 });
  });
  const reload = iconButton('refresh', '다시 읽기', () => loadFileView(tab));
  header.append(title);
  if (ref) header.append(element('small', 'file-view-ref', ref.length === 40 ? ref.slice(0, 8) : ref));
  header.append(info, copyPath);
  if (!ref) {
    header.append(iconButton('folder-open', '탐색기에서 보기', () => api.filesReveal(root, path).catch(report)));
    header.append(iconButton('external', '외부 앱으로 열기', () => api.filesOpenDefault(root, path).catch(report)));
  }
  header.append(reload);
  const body = element('div', 'file-view-body');
  body.tabIndex = 0;
  host.append(header, tools, body);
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

// ── F3 이미지 보기·F4 SVG 미리보기 ─────────────────────────────────────────────
// 맞춤(기본)·100%·확대·축소(Ctrl+휠, Ctrl+=/−, Ctrl+0은 100%), 끌어서 이동, 더블클릭으로 맞춤↔100%.
// 투명 배경은 체크 무늬·어두움·밝음. 움직이는 GIF·WebP는 <img>가 그대로 재생한다. SVG도 <img src=blob:>로만 그린다(스크립트·외부 참조 실행 안 함).
const backgrounds = [['checker', '체크'], ['dark', '어둡게'], ['light', '밝게']];
const minScale = 0.05;
const maxScale = 32;

function segmented(label, items, current, onPick) {
  const group = element('div', 'segmented file-view-presets');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const buttons = items.map(([value, text]) => {
    const node = button(text, () => onPick(value));
    node.dataset.value = value;
    return node;
  });
  group.append(...buttons);
  const picker = element('select', 'file-view-picker');
  picker.setAttribute('aria-label', label);
  for (const [value, text] of items) picker.append(new Option(text, value));
  if (label === '보기 배율') {
    const custom = new Option('직접 조절', '');
    custom.disabled = true;
    picker.append(custom);
  }
  picker.onchange = () => onPick(picker.value);
  group.append(picker);
  group.select = value => {
    picker.value = value;
    for (const node of buttons) node.setAttribute('aria-pressed', String(node.dataset.value === value));
  };
  group.select(current);
  return group;
}

// 첨부: 작업 트리 파일은 그 경로를, ref의 blob은 첨부 폴더에 저장한 사본을 컴포저나 열린 채팅의 첨부로 넣는다.
async function attachTargets(tab, file, anchor) {
  const { root, path, ref } = tab.fileView;
  const name = path.split('/').at(-1);
  const resolvePath = async () => {
    if (!ref) return absolutePath(root, path);
    const saved = await api.saveAttachment(file.bytes, file.mime);
    return typeof saved === 'string' ? saved : saved?.path;
  };
  const attach = async addTo => {
    const target = await resolvePath();
    if (!target) return;
    addTo({ name, path: target, kind: 'image' });
    toast('첨부했습니다 · ' + name, { kind: 'info', timeout: 2000 });
  };
  const items = [['컴포저에 첨부', () => attach(att => { window.hermitComposerDock?.setOpen?.(true); window.hermitComposerDock?.bar?.addAttachment(att); }).catch(report)]];
  for (const chat of window.hermitAgentChat?.activeChats?.values?.() ?? []) {
    if (!chat?.composerBar || !chat.tab?.workArea) continue;
    items.push(['채팅에 첨부 · ' + chat.tab.name, () => attach(att => { chat.composerBar.addAttachment(att); activateWorkAreaTab(chat.tab); }).catch(report)]);
  }
  const rect = anchor.getBoundingClientRect();
  showContextMenu(items, rect.left, rect.bottom + 4, '첨부');
}

function imageView({ tab, body, file, url }) {
  const state = tab.fileView.state;
  const stage = element('div', 'image-stage');
  stage.dataset.background = backgrounds.some(([value]) => value === state.background) ? state.background : 'checker';
  const canvas = element('div', 'image-canvas');
  const image = element('img', 'image-view-img');
  image.alt = tab.fileView.path.split('/').at(-1);
  image.draggable = false;
  canvas.append(image);
  stage.append(canvas);
  const status = element('div', 'file-view-statusbar');
  const dims = element('span', 'image-dims');
  const zoomLabel = element('span', 'image-zoom');
  zoomLabel.setAttribute('aria-live', 'polite');
  const fk = kinds();
  const facts = [fk.formatBytes(file.size), file.label ?? (file.mime ?? '').replace(/^image\//, '').toUpperCase(), tab.gitState].filter(Boolean);
  status.append(dims, ...facts.map(text => element('span', '', text)), zoomLabel);
  body.replaceChildren(stage, status);
  body.classList.add('image-body');
  tab.disposers.push(() => body.classList.remove('image-body'));

  let scale = 1;
  let fit = state.zoom === undefined || state.zoom === 'fit';
  // 크기를 바꾼 직후에는 배치가 몇 프레임 옛 크기로 읽힐 수 있어(넘침 0) 그림·무대 크기가 실제로 바뀔 때 다시 본다.
  const markPannable = () => { stage.dataset.pannable = String(stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1); };
  const pannableObserver = new ResizeObserver(markPannable);
  pannableObserver.observe(image);
  pannableObserver.observe(stage);
  tab.disposers.push(() => pannableObserver.disconnect());
  const natural = () => [image.naturalWidth || 1, image.naturalHeight || 1];
  const fitScale = () => {
    const [width, height] = natural();
    const room = [Math.max(1, stage.clientWidth - 24), Math.max(1, stage.clientHeight - 24)];
    return Math.min(1, room[0] / width, room[1] / height);
  };
  const apply = (next, anchor) => {
    const [width, height] = natural();
    const before = scale;
    scale = Math.min(maxScale, Math.max(minScale, next));
    // 기준점(마우스 위치)이 확대 전후 같은 그림 위치에 남게 스크롤을 옮긴다.
    const point = anchor ?? { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
    const contentX = (stage.scrollLeft + point.x - canvas.offsetLeft) / before;
    const contentY = (stage.scrollTop + point.y - canvas.offsetTop) / before;
    image.style.width = Math.round(width * scale) + 'px';
    image.style.height = Math.round(height * scale) + 'px';
    if (!fit) {
      stage.scrollLeft = contentX * scale + canvas.offsetLeft - point.x;
      stage.scrollTop = contentY * scale + canvas.offsetTop - point.y;
    }
    zoomLabel.textContent = (fit ? '맞춤 · ' : '') + Math.round(scale * 100) + '%';
    markPannable();
    modes.select(fit ? 'fit' : Math.abs(scale - 1) < 0.001 ? '100' : '');
    state.zoom = fit ? 'fit' : Math.round(scale * 1000) / 1000;
    tab.imageScale = scale;
  };
  const setFit = () => { fit = true; apply(fitScale()); };
  const setScale = (next, anchor) => { fit = false; apply(next, anchor); };
  const step = (direction, anchor) => setScale(scale * (direction > 0 ? 1.25 : 0.8), anchor);
  const modes = segmented('보기 배율', [['fit', '맞춤'], ['100', '100%']], fit ? 'fit' : '', value => value === 'fit' ? setFit() : setScale(1));
  const zoomOut = iconButton('minus', '축소 (Ctrl+−)', () => step(-1));
  const zoomIn = iconButton('plus', '확대 (Ctrl+=)', () => step(1));
  const background = segmented('투명 배경', backgrounds, stage.dataset.background, value => {
    stage.dataset.background = value;
    state.background = value;
    background.select(value);
    window.saveWorkbenchLayout?.();
  });
  const attach = button('첨부', () => attachTargets(tab, file, attach));
  attach.className = 'ghost';
  attach.title = '이 이미지를 컴포저나 열린 채팅에 첨부합니다';
  tab.tools.replaceChildren(modes, zoomOut, zoomIn, background, attach);
  tab.disposers.push(() => tab.tools.replaceChildren());

  image.addEventListener('load', () => {
    const [width, height] = natural();
    dims.textContent = width + '×' + height;
    tab.imageSize = [width, height];
    if (fit) setFit(); else apply(typeof state.zoom === 'number' ? state.zoom : 1);
    tab.host.dataset.loaded = 'true';
  }, { once: true });
  image.addEventListener('error', () => {
    body.replaceChildren(metaCard(tab, file, '이 이미지를 그리지 못했습니다(손상되었거나 Chromium이 모르는 형식).'));
  }, { once: true });
  image.src = url();

  const resize = new ResizeObserver(() => { if (fit && image.naturalWidth) apply(fitScale()); });
  resize.observe(stage);
  tab.disposers.push(() => resize.disconnect());
  stage.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    step(event.deltaY < 0 ? 1 : -1, { x: event.clientX - rect.left, y: event.clientY - rect.top });
  }, { passive: false });
  stage.addEventListener('dblclick', event => {
    const rect = stage.getBoundingClientRect();
    if (fit) setScale(1, { x: event.clientX - rect.left, y: event.clientY - rect.top }); else setFit();
  });
  // 끌어서 이동: 넘칠 때만.
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || stage.dataset.pannable !== 'true') return;
    const start = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    stage.setPointerCapture(event.pointerId);
    stage.dataset.dragging = 'true';
    const move = moveEvent => {
      stage.scrollLeft = start.left - (moveEvent.clientX - start.x);
      stage.scrollTop = start.top - (moveEvent.clientY - start.y);
    };
    const end = () => {
      delete stage.dataset.dragging;
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', end);
      stage.removeEventListener('pointercancel', end);
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  });
  const keys = event => {
    if (!event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === '=' || event.key === '+') step(1);
    else if (event.key === '-' || event.key === '_') step(-1);
    else if (event.key === '0') setScale(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  tab.host.addEventListener('keydown', keys);
  tab.host.dataset.zoomKeys = 'own';
  tab.disposers.push(() => { tab.host.removeEventListener('keydown', keys); delete tab.host.dataset.zoomKeys; });
  tab.imageControls = { setFit, setScale, step, stage, image };
}

registerFileRenderer('image', context => imageView(context));

// F4 SVG: [미리보기 | 원본]. 미리보기는 이미지 보기와 같고, 원본은 소스 보기처럼 줄 번호와 구문 강조.
registerFileRenderer('svg', context => {
  const { tab, body, file } = context;
  const state = tab.fileView.state;
  const text = new TextDecoder().decode(file.bytes);
  const show = mode => {
    for (const dispose of tab.disposers.splice(0)) { try { dispose(); } catch {} }
    state.svgMode = mode === 'raw' ? 'raw' : 'preview';
    tab.host.dataset.svgMode = state.svgMode;
    if (state.svgMode === 'preview') imageView(context);
    else {
      const scroll = element('div', 'source-scroll svg-source');
      const lines = text.split('\n');
      const gutter = element('pre', 'source-gutter', lines.map((_, index) => index + 1).join('\n'));
      gutter.setAttribute('aria-hidden', 'true');
      const pre = element('pre');
      const code = element('code', 'source-code');
      const tokens = text.length <= 300000 ? markdown.highlightTokens(text, 'html') : [{ type: 'plain', text }];
      for (const token of tokens) {
        if (token.type === 'plain') code.append(token.text);
        else code.append(element('span', 'tok-' + token.type, token.text));
      }
      const sourceBody = element('div', 'source-body');
      pre.append(code);
      sourceBody.append(pre);
      scroll.append(gutter, sourceBody);
      body.replaceChildren(scroll);
      tab.tools.replaceChildren();
    }
    tab.tools.prepend(toggle);
    toggle.select(state.svgMode);
    window.saveWorkbenchLayout?.();
  };
  const toggle = segmented('SVG 보기', [['preview', '미리보기'], ['raw', '원본']], state.svgMode === 'raw' ? 'raw' : 'preview', show);
  toggle.classList.add('svg-mode');
  show(state.svgMode);
});

// ── F6 오디오·비디오: <audio|video controls>. 재생하지 못하는 형식(코덱)은 메타 정보와 [외부 앱으로 열기]만 ──
function mediaView({ tab, body, file, url }, tag) {
  const fk = kinds();
  const serial = tab.loadSerial;
  const stage = element('div', 'media-stage');
  const player = element(tag, 'media-player');
  player.controls = true;
  player.preload = 'metadata';
  stage.append(player);
  const status = element('div', 'file-view-statusbar');
  const duration = element('span', 'media-duration');
  const dims = element('span', 'media-dims');
  const facts = [fk.formatBytes(file.size), file.label ?? file.mime, tab.gitState].filter(Boolean);
  status.append(duration, dims, ...facts.map(text => element('span', '', text)));
  body.replaceChildren(stage, status);
  body.classList.add('media-body');
  tab.disposers.push(() => body.classList.remove('media-body'));
  const listeners = new AbortController();
  player.addEventListener('loadedmetadata', () => {
    if (serial !== tab.loadSerial) return;
    duration.textContent = fk.formatDuration(player.duration);
    if (tag === 'video' && player.videoWidth) dims.textContent = player.videoWidth + '×' + player.videoHeight;
    tab.host.dataset.loaded = 'true';
  }, { once: true, signal: listeners.signal });
  player.addEventListener('error', () => {
    if (serial !== tab.loadSerial) return;
    listeners.abort();
    tab.host.dataset.loaded = 'error';
    const reason = player.error?.code === 3 ? '파일을 해독하지 못해 재생할 수 없습니다.' :
      player.error?.code === 2 ? '파일을 읽지 못해 재생할 수 없습니다.' : '손상되었거나 지원하지 않는 형식이라 재생할 수 없습니다.';
    const card = metaCard(tab, file, reason);
    const retry = button('다시 읽기', () => { if (serial === tab.loadSerial) loadFileView(tab).catch(report); });
    retry.dataset.retryMedia = 'true';
    const actions = card.querySelector('.file-meta-actions') ?? element('div', 'file-meta-actions');
    actions.prepend(retry);
    card.append(actions);
    body.replaceChildren(card);
  }, { once: true, signal: listeners.signal });
  player.src = url();
  // 닫거나 다시 읽을 때 재생을 멈추고 디코더를 놓는다.
  tab.disposers.push(() => { listeners.abort(); player.pause(); player.removeAttribute('src'); player.load(); tab.mediaPlayer = null; });
  tab.mediaPlayer = player;
}

registerFileRenderer('audio', context => mediaView(context, 'audio'));
registerFileRenderer('video', context => mediaView(context, 'video'));

// ── F8 그 밖의 바이너리: 메타 카드 + 앞부분 16진수 보기(64KB, 기본은 접힘) ──
registerFileRenderer('binary', ({ tab, body, file }) => {
  const fk = kinds();
  const card = metaCard(tab, file);
  const hex = element('details', 'file-hex');
  const summary = element('summary', '', '16진수 보기 (앞 ' + fk.formatBytes(Math.min(file.size, fk.HEX_LIMIT)) + (file.truncated ? ' / 전체 ' + fk.formatBytes(file.size) : '') + ')');
  const pre = element('pre', 'file-hex-dump');
  hex.append(summary, pre);
  // 펼칠 때만 만든다(64KB = 4,096줄).
  hex.addEventListener('toggle', () => {
    if (hex.open && !pre.textContent) pre.textContent = fk.hexLines(file.bytes ?? new Uint8Array(0)).join('\n');
  });
  card.append(hex);
  body.replaceChildren(card);
});

window.hermitMediaView = { open: openMediaTab, register: registerFileRenderer, describe: describeFileTab, reload: loadFileView, metaCard, blobUrl, releaseView, fileTabs, segmented, element, iconButton, attachTargets };
