// F9 바이너리 diff: diff 탭(diff-tabs.mjs)이 main에서 { binary: true, … } 정보를 받으면 여기서 그린다.
// 비교 쌍은 처음에는 작업 트리 ↔ HEAD다(이전 = HEAD blob(git-blob), 현재 = 작업 트리 파일(files-read-bytes)).
// - 이미지(SVG 포함, <img>로만 연다): 나란히 · 밀어서 비교 · 겹쳐 보기 · 차이 강조(크기가 같을 때, canvas 픽셀 비교)
// - PDF: 이전·현재를 쪽마다 한 줄에 나란히(스크롤이 쪽 단위로 맞는다), [텍스트 비교]는 pdf.js로 뽑은 텍스트를 기존 diff로
// - 그 밖: 크기 변화와 해시(앞 12자)
// 또 변경 패널 목록의 이미지 파일에 마우스를 올리면 작은 썸네일(최대 160px)을 띄운다.
const fk = () => window.hermitFileKinds;
const sizeText = value => value === null || value === undefined ? '없음' : fk()?.formatBytes(value) ?? value + ' B';

function changeText(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after) || !before) return '';
  const percent = Math.round((after - before) / before * 100);
  return ' (' + (percent > 0 ? '+' : '') + percent + '%)';
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function segmentedControl(label, items, current, onPick) {
  const group = element('div', 'segmented bdiff-modes');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const sync = value => { for (const item of group.children) item.setAttribute('aria-pressed', String(item.dataset.value === value)); };
  for (const [value, text, disabled] of items) {
    const item = button(text, () => { if (item.disabled) return; sync(value); onPick(value); });
    item.dataset.value = value;
    if (disabled) { item.disabled = true; item.title = disabled; }
    group.append(item);
  }
  sync(current);
  return group;
}

// 이전·현재 바이트. 없는 쪽(새 파일의 이전, 지운 파일의 현재)은 null.
async function loadSides(info) {
  const load = async which => {
    try {
      if (which === 'old') return info.oldRef ? await api.gitBlob(info.root, info.oldRef, info.oldPath ?? info.name) : null;
      if (info.status === 'deleted') return null;
      // G4d: 비교 끝이 커밋이면 그 커밋의 blob, 아니면 작업 트리 파일.
      return info.newRef ? await api.gitBlob(info.root, info.newRef, info.name) : await api.filesReadBytes(info.root, info.name);
    } catch (error) { return { error: ipcMessage(error) }; }
  };
  const [before, after] = await Promise.all([load('old'), load('new')]);
  return { before, after };
}

function objectUrl(side, disposers) {
  if (!side?.bytes) return null;
  const url = URL.createObjectURL(new Blob([side.bytes], { type: side.mime || 'application/octet-stream' }));
  disposers.push(() => URL.revokeObjectURL(url));
  return url;
}

async function decodedImage(url) {
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try { await image.decode(); } catch { return null; }
  return image;
}

// 두 이미지의 픽셀 차이: 현재 이미지를 흐리게 깔고 바뀐 픽셀을 자홍색으로. { canvas, changed, total }
export function pixelDiff(before, after, threshold = 16) {
  const width = after.naturalWidth;
  const height = after.naturalHeight;
  const read = image => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, width, height).data;
  };
  const a = read(before);
  const b = read(after);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const output = context.createImageData(width, height);
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    const differs = Math.abs(a[i] - b[i]) > threshold || Math.abs(a[i + 1] - b[i + 1]) > threshold || Math.abs(a[i + 2] - b[i + 2]) > threshold || Math.abs(a[i + 3] - b[i + 3]) > threshold;
    if (differs) {
      changed++;
      output.data.set([255, 0, 170, 255], i);
    } else {
      const gray = (b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11) | 0;
      output.data.set([gray, gray, gray, Math.round(b[i + 3] * 0.35)], i);
    }
  }
  context.putImageData(output, 0, 0);
  return { canvas, changed, total: width * height };
}

async function renderImage(tab, info, root, sides, disposers) {
  const beforeUrl = objectUrl(sides.before, disposers);
  const afterUrl = objectUrl(sides.after, disposers);
  const [before, after] = await Promise.all([beforeUrl && decodedImage(beforeUrl), afterUrl && decodedImage(afterUrl)]);
  const dims = image => image ? image.naturalWidth + '×' + image.naturalHeight : '없음';
  const infoLine = element('div', 'bdiff-info');
  infoLine.textContent = dims(before) + ' → ' + dims(after) + ' · ' + sizeText(info.oldSize) + ' → ' + sizeText(info.newSize) + changeText(info.oldSize, info.newSize);
  const stage = element('div', 'bdiff-stage');
  const figure = (image, label, url) => {
    const box = element('figure', 'bdiff-figure');
    const caption = element('figcaption', '', label);
    if (!url) { box.append(caption, element('p', 'diff-empty', '없음')); return box; }
    const img = element('img', 'bdiff-image');
    img.alt = label;
    img.src = url;
    box.append(caption, img);
    return box;
  };
  const beforeLabel = '이전 · ' + (info.oldLabel ?? info.oldRef ?? '');
  const afterLabel = '현재 · ' + (info.newLabel ?? '작업 트리');
  const sameSize = before && after && before.naturalWidth === after.naturalWidth && before.naturalHeight === after.naturalHeight;
  const both = before && after;
  const draw = mode => {
    tab.diffEntry.binaryMode = mode;
    stage.dataset.mode = mode;
    stage.replaceChildren();
    if (!both || mode === 'side') {
      stage.dataset.mode = 'side';
      stage.append(...(before || !after ? [figure(before, beforeLabel, beforeUrl)] : []), ...(after || !before ? [figure(after, afterLabel, afterUrl)] : []));
      return;
    }
    if (mode === 'swipe' || mode === 'onion') {
      const frame = element('div', 'bdiff-overlay');
      const width = Math.max(before.naturalWidth, after.naturalWidth);
      const height = Math.max(before.naturalHeight, after.naturalHeight);
      frame.style.aspectRatio = width + ' / ' + height;
      frame.style.maxWidth = width + 'px';
      const under = element('img', 'bdiff-image bdiff-under');
      under.src = beforeUrl;
      under.alt = beforeLabel;
      const over = element('img', 'bdiff-image bdiff-over');
      over.src = afterUrl;
      over.alt = afterLabel;
      const slider = element('input', 'bdiff-slider');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = '50';
      slider.setAttribute('aria-label', mode === 'swipe' ? '나누는 위치' : '현재 이미지 불투명도');
      const apply = () => {
        if (mode === 'swipe') { over.style.clipPath = `inset(0 0 0 ${slider.value}%)`; frame.style.setProperty('--split', slider.value + '%'); }
        else over.style.opacity = String(slider.value / 100);
      };
      slider.oninput = apply;
      apply();
      frame.append(under, over);
      if (mode === 'swipe') frame.append(element('span', 'bdiff-split-line'));
      const labels = element('div', 'bdiff-overlay-labels');
      labels.append(element('span', '', '이전'), slider, element('span', '', '현재'));
      stage.append(labels, frame);
      return;
    }
    // 차이 강조
    const result = pixelDiff(before, after);
    result.canvas.className = 'bdiff-image bdiff-pixels';
    // 작은 이미지도 알아볼 수 있게 폭에 맞춰 키우되(최대 4배) 비율은 지킨다.
    result.canvas.style.width = 'min(100%, ' + after.naturalWidth * 4 + 'px)';
    result.canvas.style.aspectRatio = after.naturalWidth + ' / ' + after.naturalHeight;
    const note = element('p', 'bdiff-pixel-note', '바뀐 픽셀 ' + result.changed.toLocaleString('ko-KR') + ' / ' + result.total.toLocaleString('ko-KR') +
      ' (' + (result.changed / result.total * 100).toFixed(2) + '%)');
    tab.binaryPixels = { changed: result.changed, total: result.total };
    stage.append(note, result.canvas);
  };
  const saved = tab.diffEntry.binaryMode;
  const mode = both && ['side', 'swipe', 'onion', 'pixels'].includes(saved) && (saved !== 'pixels' || sameSize) ? saved : 'side';
  const toolbar = element('div', 'bdiff-toolbar');
  if (both) {
    toolbar.append(segmentedControl('이미지 비교 방식', [['side', '나란히'], ['swipe', '밀어서 비교'], ['onion', '겹쳐 보기'],
      ['pixels', '차이 강조', sameSize ? '' : '두 이미지 크기가 같을 때만 쓸 수 있습니다']], mode, draw));
  }
  toolbar.append(infoLine);
  root.append(toolbar, stage);
  draw(mode);
  tab.binaryView = { type: 'image', before: dims(before), after: dims(after), sameSize: Boolean(sameSize), mode: () => stage.dataset.mode };
}

async function renderPdf(tab, info, root, sides, disposers) {
  const pdfView = window.hermitPdfView;
  if (!pdfView) { root.append(element('p', 'diff-empty', 'PDF 보기를 불러오지 못했습니다.')); return; }
  const pdfjs = await pdfView.loadPdfjs();
  const open = async side => {
    if (!side?.bytes) return null;
    const task = pdfjs.getDocument(pdfView.documentOptions(new Uint8Array(side.bytes)));
    disposers.push(() => task.destroy());
    try { return await task.promise; } catch { return null; }
  };
  const [before, after] = await Promise.all([open(sides.before), open(sides.after)]);
  const pages = Math.max(before?.numPages ?? 0, after?.numPages ?? 0);
  const infoLine = element('div', 'bdiff-info');
  infoLine.textContent = '쪽 ' + (before?.numPages ?? '없음') + ' → ' + (after?.numPages ?? '없음') + ' · ' + sizeText(info.oldSize) + ' → ' + sizeText(info.newSize) + changeText(info.oldSize, info.newSize);
  const textButton = button('텍스트 비교', async () => {
    textButton.disabled = true;
    try {
      const text = async doc => {
        if (!doc) return '';
        const out = [];
        for (let number = 1; number <= doc.numPages; number++) {
          const content = await (await doc.getPage(number)).getTextContent();
          out.push('— ' + number + '쪽 —');
          let line = '';
          for (const item of content.items) {
            line += item.str ?? '';
            if (item.hasEOL) { out.push(line); line = ''; }
          }
          if (line) out.push(line);
        }
        return out.join('\n');
      };
      const patch = diffView.textPatch(await text(before), await text(after));
      tab.binaryText = patch || '';
      window.hermitDiffTabs?.render(tab);
    } catch (error) { report(error); }
    finally { textButton.disabled = false; }
  });
  textButton.className = 'bdiff-text-compare';
  const toolbar = element('div', 'bdiff-toolbar');
  toolbar.append(infoLine, textButton);
  const grid = element('div', 'bdiff-pdf');
  const head = element('div', 'bdiff-pdf-row bdiff-pdf-head');
  head.append(element('span', '', '이전 · ' + (info.oldLabel ?? info.oldRef ?? '없음')), element('span', '', '현재 · ' + (info.newLabel ?? '작업 트리')));
  grid.append(head);
  const cells = [];
  for (let number = 1; number <= pages; number++) {
    const row = element('div', 'bdiff-pdf-row');
    row.dataset.page = String(number);
    for (const doc of [before, after]) {
      const cell = element('div', 'bdiff-pdf-cell');
      if (!doc || number > doc.numPages) cell.append(element('span', 'bdiff-pdf-missing', doc ? '쪽 없음' : '파일 없음'));
      else cells.push({ cell, doc, number, row });
      row.append(cell);
    }
    grid.append(row);
  }
  root.append(toolbar, grid);
  // 쪽 크기를 먼저 정해 두고(스크롤 위치가 흔들리지 않게), 보이는 줄만 그린다.
  for (const item of cells) {
    const viewport = (await item.doc.getPage(item.number)).getViewport({ scale: 1 });
    item.cell.style.aspectRatio = viewport.width + ' / ' + viewport.height;
    item.viewport = viewport;
  }
  const draw = async item => {
    if (item.drawn) return;
    item.drawn = true;
    const page = await item.doc.getPage(item.number);
    const width = Math.max(120, item.cell.clientWidth);
    const scale = width / item.viewport.width * Math.min(2, window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale });
    const canvas = element('canvas', 'bdiff-pdf-canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise.catch(() => {});
    item.cell.replaceChildren(canvas);
    item.row.dataset.rendered = String((Number(item.row.dataset.rendered) || 0) + 1);
  };
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) for (const item of cells) if (item.row === entry.target) draw(item);
  }, { root: tab.host.querySelector('.diff-tab-body'), rootMargin: '400px 0px' });
  for (const row of grid.querySelectorAll('.bdiff-pdf-row[data-page]')) observer.observe(row);
  disposers.push(() => observer.disconnect());
  tab.binaryView = { type: 'pdf', pages: [before?.numPages ?? 0, after?.numPages ?? 0] };
}

function renderOther(tab, info, root) {
  const card = element('dl', 'bdiff-card');
  const row = (term, value) => card.append(element('dt', '', term), element('dd', '', value));
  row('종류', fk()?.KIND_LABELS[fk()?.kindFromPath(info.name)] ?? '바이너리');
  row('크기', sizeText(info.oldSize) + ' → ' + sizeText(info.newSize) + changeText(info.oldSize, info.newSize));
  row('해시', (info.oldHash?.slice(0, 12) ?? '없음') + ' → ' + (info.newHash?.slice(0, 12) ?? '없음'));
  root.append(card);
  tab.binaryView = { type: 'other' };
}

const statusLabels = { added: '새 파일', deleted: '삭제됨', modified: '수정' };

// diff 탭 본문에 그린다. 다시 그리면 앞서 만든 URL·PDF 문서를 놓는다.
async function render(tab, body) {
  for (const dispose of tab.binaryDisposers?.splice(0) ?? []) { try { dispose(); } catch { /* 이미 닫힘 */ } }
  tab.binaryDisposers = [];
  const info = tab.diffBinary;
  const root = element('div', 'bdiff');
  root.dataset.status = info.status;
  body.replaceChildren(root);
  const epoch = (tab.binaryEpoch = (tab.binaryEpoch ?? 0) + 1);
  const disposers = tab.binaryDisposers;
  const kind = fk()?.kindFromPath(info.name) ?? 'binary';
  if (!['image', 'svg', 'pdf'].includes(kind)) { renderOther(tab, info, root); body.dataset.loaded = 'true'; return; }
  root.append(element('p', 'diff-empty bdiff-loading', '불러오는 중…'));
  const sides = await loadSides(info);
  if (epoch !== tab.binaryEpoch) return;
  root.replaceChildren();
  const failed = [sides.before, sides.after].find(side => side?.error || side?.tooLarge);
  if (failed) root.append(element('p', 'diff-empty', failed.error ?? '파일이 커서 비교하지 않습니다.'));
  else if (kind === 'pdf') await renderPdf(tab, info, root, sides, disposers);
  else await renderImage(tab, info, root, sides, disposers);
  if (epoch === tab.binaryEpoch) body.dataset.loaded = 'true';
}

function dispose(tab) {
  for (const item of tab.binaryDisposers?.splice(0) ?? []) { try { item(); } catch { /* 이미 닫힘 */ } }
}

// ── 변경 목록 이미지 썸네일(최대 160px) ──
function setupThumbnails() {
  const list = document.getElementById('changes-list');
  if (!list) return;
  const tip = element('div', 'change-thumb');
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  document.body.append(tip);
  let timer;
  let current;
  let url;
  const hide = () => {
    clearTimeout(timer);
    current = undefined;
    tip.hidden = true;
    tip.replaceChildren();
    if (url) { URL.revokeObjectURL(url); url = undefined; }
  };
  list.addEventListener('mouseover', event => {
    const row = event.target.closest?.('.change-file');
    if (!row || row === current) return;
    hide();
    const name = row.dataset.file;
    if (!['image', 'svg'].includes(fk()?.kindFromPath(name))) return;
    current = row;
    timer = setTimeout(async () => {
      const root = window.hermitReviewScope?.result()?.root ?? window.reviewCwd?.();
      if (!root) return;
      let result;
      try { result = await api.filesReadBytes(root, name, { expect: 'image' }); }
      catch { result = await api.gitBlob(root, 'HEAD', name, { expect: 'image' }).catch(() => null); }
      if (current !== row || !result?.bytes) return;
      url = URL.createObjectURL(new Blob([result.bytes], { type: result.mime || 'image/png' }));
      const img = element('img');
      img.src = url;
      img.alt = '';
      tip.replaceChildren(img);
      const box = row.getBoundingClientRect();
      tip.style.left = Math.max(8, box.left - 176) + 'px';
      tip.style.top = Math.min(window.innerHeight - 176, Math.max(8, box.top - 20)) + 'px';
      tip.dataset.file = name;
      tip.hidden = false;
    }, 300);
  });
  list.addEventListener('mouseleave', hide);
  list.addEventListener('mouseout', event => { if (current && !current.contains(event.relatedTarget)) hide(); });
}

if (typeof document !== 'undefined') {
  window.hermitBinaryDiff = { render, dispose, statusLabels, pixelDiff };
  setupThumbnails();
}
