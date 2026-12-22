// F5 PDF 보기(고도화 #30): pdf.js(pdfjs-dist)를 로컬 node_modules에서, PDF 탭을 처음 열 때만 import()로 불러 쓴다.
// - 워커·cMap(한글)·표준 글꼴도 로컬 경로. CSP는 worker-src 'self'만 더했고 wasm-unsafe-eval은 없다(useWasm: false로 JS 디코더).
// - PDF 안의 JavaScript는 실행하지 않는다(스크립팅 관리자를 만들지 않음, isEvalSupported: false). 양식은 그리기만 하고 입력은 받지 않는다.
// - 이어 스크롤하되 지금 페이지와 앞뒤 2쪽(최대 5장)만 canvas로 그리고, 멀어지거나 탭이 가려지면 해제한다.
// - 텍스트 레이어(선택·복사), Ctrl+F 검색(개수·이동), 쪽 이동(입력·PgUp/PgDn), 맞춤 폭·맞춤 쪽·확대, 목차·썸네일 열.
// - 외부 링크는 확인 대화상자를 거쳐 open-link(http·https만)로, 내부 링크는 쪽 이동.
const media = () => window.hermitMediaView;
const base = new URL(
  'node_modules/pdfjs-dist/',
  typeof document !== 'undefined' ? document.baseURI : new URL('../../', import.meta.url)
).href;
const KEEP_AROUND = 2;
const MAX_CANVAS_PIXELS = 16 * 1024 * 1024;
const minScale = 0.1;
const maxScale = 8;

let pdfjsPromise = null;
function loadPdfjs() {
  pdfjsPromise ??= import(base + 'build/pdf.min.mjs').then(pdfjs => {
    pdfjs.GlobalWorkerOptions.workerSrc = base + 'build/pdf.worker.min.mjs';
    return pdfjs;
  }).catch(error => { pdfjsPromise = null; throw error; });
  return pdfjsPromise;
}

const documentOptions = data => ({
  data,
  cMapUrl: base + 'cmaps/',
  cMapPacked: true,
  standardFontDataUrl: base + 'standard_fonts/',
  wasmUrl: base + 'wasm/',
  useWasm: false,
  isEvalSupported: false,
  enableXfa: false,
  stopAtErrors: false
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const lower = text => String(text).toLocaleLowerCase('ko-KR');

async function pdfView(context) {
  const { tab, body, file, metaCard, iconButton } = context;
  const state = tab.fileView.state;
  body.replaceChildren(el('p', 'file-view-loading', 'PDF 엔진을 불러오는 중…'));
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument(documentOptions(new Uint8Array(file.bytes)));
  let destroyed = false;
  tab.disposers.push(() => { destroyed = true; task.destroy().catch(() => {}); });
  let doc;
  try { doc = await task.promise; }
  catch (error) {
    if (destroyed) return;
    const note = error?.name === 'PasswordException' ? '암호가 걸린 PDF는 열지 않습니다.' : 'PDF를 읽지 못했습니다 · ' + (error?.message ?? error);
    body.replaceChildren(metaCard(note));
    tab.host.dataset.loaded = 'error';
    return;
  }
  if (destroyed) return;
  // 진짜 Web Worker인지(아니면 pdf.js가 메인 스레드의 '가짜 워커'로 대신 돈다). 스모크가 확인한다.
  tab.pdfWorker = typeof Worker === 'function' && task._worker?.port instanceof Worker ? 'worker' : 'fake';

  // ── 틀: [목차·썸네일 열] [쪽 스크롤] + 아래 상태 줄 ────────────────────────────
  const layout = el('div', 'pdf-layout');
  const side = el('aside', 'pdf-side');
  side.hidden = !state.side;
  const scroller = el('div', 'pdf-scroll');
  scroller.tabIndex = 0;
  const pagesBox = el('div', 'pdf-pages');
  scroller.append(pagesBox);
  layout.append(side, scroller);
  const status = el('div', 'file-view-statusbar');
  const pageInfo = el('span', 'pdf-page-info');
  const zoomLabel = el('span', 'pdf-zoom');
  zoomLabel.setAttribute('aria-live', 'polite');
  const fk = window.hermitFileKinds;
  status.append(pageInfo, ...[fk.formatBytes(file.size), tab.gitState].filter(Boolean).map(text => el('span', '', text)), zoomLabel);
  body.replaceChildren(layout, status);
  body.classList.add('pdf-body');
  tab.disposers.push(() => body.classList.remove('pdf-body'));

  // ── 쪽 크기(배율 1) ─────────────────────────────────────────────────────────
  const count = doc.numPages;
  const sizes = [];
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  for (let index = 1; index <= count; index++) {
    if (index > 1 && count > 1000) { sizes.push([first.width, first.height]); continue; }
    const viewport = (await doc.getPage(index)).getViewport({ scale: 1 });
    sizes.push([viewport.width, viewport.height]);
    if (destroyed) return;
  }
  const slots = sizes.map((_, index) => {
    const slot = el('div', 'pdf-page');
    slot.dataset.page = String(index + 1);
    slot.setAttribute('aria-label', (index + 1) + '쪽');
    pagesBox.append(slot);
    return slot;
  });

  // ── 배율 ────────────────────────────────────────────────────────────────────
  let mode = state.zoom === 'page' ? 'page' : typeof state.zoom === 'number' ? 'custom' : 'width';
  let scale = typeof state.zoom === 'number' ? state.zoom : 1;
  const widest = Math.max(...sizes.map(([width]) => width));
  const fitScale = which => {
    const room = Math.max(50, scroller.clientWidth - 32);
    if (which === 'width') return room / widest;
    const [width, height] = sizes[Math.max(0, currentPage() - 1)];
    return Math.min(room / width, Math.max(50, scroller.clientHeight - 24) / height);
  };
  const layoutPages = () => {
    for (const [index, slot] of slots.entries()) {
      slot.style.width = Math.floor(sizes[index][0] * scale) + 'px';
      slot.style.height = Math.floor(sizes[index][1] * scale) + 'px';
      slot.style.setProperty('--scale-factor', String(scale));
      slot.style.setProperty('--total-scale-factor', String(scale));
    }
  };

  const rendered = new Map(); // 쪽 번호 → { task, canvas, text, links }
  const release = number => {
    const entry = rendered.get(number);
    if (!entry) return;
    rendered.delete(number);
    entry.cancelled = true;
    try { entry.task?.cancel(); } catch {}
    try { entry.textLayer?.cancel(); } catch {}
    if (entry.canvas) { entry.canvas.width = 0; entry.canvas.height = 0; }
    slots[number - 1].replaceChildren();
    delete slots[number - 1].dataset.rendered;
  };
  const releaseAll = () => { for (const number of [...rendered.keys()]) release(number); };
  tab.disposers.push(releaseAll);

  let pendingAnchor = null; // 확대 뒤 배치가 반영되면 맞출 { 쪽, 쪽 안 위치, 배율 비 }
  const applyScale = (next, which = 'custom', anchorPage) => {
    const keep = anchorPage ?? currentPage();
    const within = scroller.scrollTop - (slots[keep - 1]?.offsetTop ?? 0);
    const before = scale;
    mode = which;
    scale = Math.min(maxScale, Math.max(minScale, next));
    layoutPages();
    releaseAll();
    // 쪽 크기를 바꾼 직후에는 배치가 한두 프레임 옛 크기로 읽힐 수 있다. 그때 offsetTop으로 스크롤을 맞추면
    // 보던 쪽에서 벗어난다(100%·확대 뒤 9쪽 → 5쪽). 새 크기가 배치에 반영된 뒤 맞추고, 그 전에는 현재 쪽을 다시 재지 않는다.
    pendingAnchor = { keep, within, ratio: scale / before, tries: 0 };
    restoreAnchor();
    zoomLabel.textContent = (mode === 'width' ? '폭 맞춤 · ' : mode === 'page' ? '쪽 맞춤 · ' : '') + Math.round(scale * 100) + '%';
    modes.select(mode === 'custom' ? (Math.abs(scale - 1) < 0.001 ? '100' : '') : mode);
    state.zoom = mode === 'custom' ? Math.round(scale * 1000) / 1000 : mode;
    tab.pdfScale = scale;
    schedule();
  };
  const step = direction => applyScale(scale * (direction > 0 ? 1.2 : 1 / 1.2));

  // ── 그리기: 지금 쪽 ± 2만 ───────────────────────────────────────────────────
  function restoreAnchor() {
    if (!pendingAnchor) return true;
    const { keep, within, ratio } = pendingAnchor;
    const slot = slots[keep - 1];
    const want = slot ? Math.floor(sizes[keep - 1][0] * scale) : 0;
    const settled = !slot || Math.abs(slot.getBoundingClientRect().width - want) < 1.5;
    if (!settled && ++pendingAnchor.tries <= 10) return false;
    pendingAnchor = null;
    scroller.scrollTop = (slot?.offsetTop ?? 0) + within * ratio;
    return true;
  }

  function currentPage() {
    const probe = scroller.scrollTop + Math.min(scroller.clientHeight / 3, 120);
    let low = 0;
    let high = slots.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (slots[middle].offsetTop <= probe) low = middle; else high = middle - 1;
    }
    return low + 1;
  }

  async function renderPage(number) {
    const entry = { cancelled: false };
    rendered.set(number, entry);
    const slot = slots[number - 1];
    const page = await doc.getPage(number);
    if (entry.cancelled) return;
    const viewport = page.getViewport({ scale });
    let ratio = window.devicePixelRatio || 1;
    if (viewport.width * viewport.height * ratio * ratio > MAX_CANVAS_PIXELS) ratio = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height));
    const canvas = el('canvas', 'pdf-canvas');
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';
    entry.canvas = canvas;
    const text = el('div', 'textLayer');
    const links = el('div', 'pdf-links');
    slot.replaceChildren(canvas, text, links);
    entry.task = page.render({
      canvasContext: canvas.getContext('2d'),
      viewport,
      transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0],
      annotationMode: pdfjs.AnnotationMode.ENABLE
    });
    try { await entry.task.promise; }
    catch (error) { if (entry.cancelled || error?.name === 'RenderingCancelledException') return; throw error; }
    if (entry.cancelled) return;
    entry.textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
    try { await entry.textLayer.render(); } catch { if (entry.cancelled) return; }
    if (entry.cancelled) return;
    await addLinks(page, viewport, links, entry);
    if (entry.cancelled) return;
    slot.dataset.rendered = 'true';
    if (search.query) highlightPage(number);
  }

  // 링크 주석: 외부 주소는 확인 뒤 open-link(http·https만), 문서 안 목적지는 쪽 이동. 양식·스크립트 동작은 무시.
  async function addLinks(page, viewport, layer, entry) {
    let annotations = [];
    try { annotations = await page.getAnnotations({ intent: 'display' }); } catch { return; }
    if (entry.cancelled) return;
    for (const annotation of annotations) {
      if (annotation.subtype !== 'Link' || (!annotation.url && !annotation.dest)) continue;
      // pdf.js 6에는 convertToViewportRectangle이 없어 두 꼭짓점을 따로 바꾼다.
      const [x1, y1] = viewport.convertToViewportPoint(annotation.rect[0], annotation.rect[1]);
      const [x2, y2] = viewport.convertToViewportPoint(annotation.rect[2], annotation.rect[3]);
      const link = el('a', 'pdf-link');
      link.style.left = Math.min(x1, x2) + 'px';
      link.style.top = Math.min(y1, y2) + 'px';
      link.style.width = Math.abs(x2 - x1) + 'px';
      link.style.height = Math.abs(y2 - y1) + 'px';
      link.href = '#';
      if (annotation.url) {
        link.title = annotation.url;
        link.dataset.url = annotation.url;
        link.addEventListener('click', async event => {
          event.preventDefault();
          let url;
          try { url = new URL(annotation.url); } catch { toast('열 수 없는 링크입니다.', { kind: 'warn' }); return; }
          if (!['http:', 'https:'].includes(url.protocol)) { toast('http·https 링크만 엽니다.', { kind: 'warn' }); return; }
          const ok = typeof window.confirmAction !== 'function' || await window.confirmAction({
            title: '외부 링크 열기', target: url.href, result: '기본 브라우저에서 엽니다.', note: 'PDF 안에 든 링크입니다.', confirmLabel: '열기'
          });
          if (ok === true) api.openLink(url.href).catch(report);
        });
      } else {
        link.title = '문서 안 이동';
        link.addEventListener('click', event => { event.preventDefault(); goToDest(annotation.dest).catch(report); });
      }
      layer.append(link);
    }
  }

  let frame = 0;
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; update(); });
  }
  tab.disposers.push(() => { if (frame) cancelAnimationFrame(frame); frame = 0; });
  let saveTimer = 0;
  function update() {
    if (destroyed) return;
    // 탭이 가려지면(크기 0) 그린 쪽을 모두 놓는다. 다시 보이면 ResizeObserver가 부른다.
    if (!scroller.clientHeight) { releaseAll(); return; }
    if (!restoreAnchor()) { schedule(); return; }
    if (mode !== 'custom') {
      const next = fitScale(mode);
      if (Math.abs(next - scale) > 0.002) { applyScale(next, mode); return; }
    }
    const now = currentPage();
    const from = Math.max(1, now - KEEP_AROUND);
    const to = Math.min(count, now + KEEP_AROUND);
    for (const number of [...rendered.keys()]) if (number < from || number > to) release(number);
    for (let number = from; number <= to; number++) {
      if (!rendered.has(number)) renderPage(number).catch(error => { if (!destroyed) console.warn('pdf page', number, error); });
    }
    if (pageInput !== document.activeElement) pageInput.value = String(now);
    pageInfo.textContent = now + ' / ' + count + '쪽';
    tab.pdfPage = now;
    if (state.page !== now) {
      state.page = now;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => window.saveWorkbenchLayout?.(), 600);
    }
    for (const thumb of side.querySelectorAll('.pdf-thumb')) thumb.setAttribute('aria-current', String(Number(thumb.dataset.page) === now));
  }
  tab.disposers.push(() => clearTimeout(saveTimer));

  function goTo(number, offset = 0) {
    const target = Math.min(count, Math.max(1, Math.round(number) || 1));
    scroller.scrollTop = slots[target - 1].offsetTop + offset - 8;
    update();
    return target;
  }
  async function goToDest(dest) {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit)) return;
    const [ref] = explicit;
    const index = typeof ref === 'object' && ref ? await doc.getPageIndex(ref) : Number.isInteger(ref) ? ref : 0;
    goTo(index + 1);
  }

  // ── 도구 줄 ─────────────────────────────────────────────────────────────────
  const { segmented } = media();
  const modes = segmented('보기 배율', [['width', '폭 맞춤'], ['page', '쪽 맞춤'], ['100', '100%']], mode === 'custom' ? '' : mode,
    value => value === '100' ? applyScale(1) : applyScale(fitScale(value), value));
  const zoomOut = iconButton('minus', '축소 (Ctrl+−)', () => step(-1));
  const zoomIn = iconButton('plus', '확대 (Ctrl+=)', () => step(1));
  const pageInput = el('input', 'pdf-page-input');
  pageInput.type = 'number';
  pageInput.min = '1';
  pageInput.max = String(count);
  pageInput.ariaLabel = '쪽 번호';
  pageInput.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    goTo(Number(pageInput.value));
    scroller.focus();
  });
  const pageTotal = el('span', 'pdf-page-total', '/ ' + count);
  const sideToggle = button('목차', () => setSide(side.hidden));
  sideToggle.className = 'ghost';
  const searchButton = iconButton('search', '문서에서 찾기 (Ctrl+F)', () => openSearch());
  tab.tools.replaceChildren(modes, zoomOut, zoomIn, pageInput, pageTotal, sideToggle, searchButton);
  tab.disposers.push(() => tab.tools.replaceChildren());

  // ── 목차·썸네일 열 ───────────────────────────────────────────────────────────
  let outline = null;
  try { outline = await doc.getOutline(); } catch {}
  const sideTabs = segmented('옆 열', [['outline', '목차'], ['thumbs', '썸네일']], outline?.length ? 'outline' : 'thumbs', value => showSide(value));
  const sideBody = el('div', 'pdf-side-body');
  side.append(sideTabs, sideBody);
  const thumbObserver = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) drawThumb(entry.target).catch(() => {});
  }, { root: sideBody, rootMargin: '200px 0px' });
  tab.disposers.push(() => thumbObserver.disconnect());
  async function drawThumb(thumb) {
    if (thumb.dataset.drawn) return;
    thumb.dataset.drawn = 'true';
    thumbObserver.unobserve(thumb);
    const page = await doc.getPage(Number(thumb.dataset.page));
    const viewport = page.getViewport({ scale: 96 / page.getViewport({ scale: 1 }).width });
    const canvas = el('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    thumb.prepend(canvas);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise.catch(() => {});
  }
  function showSide(which) {
    sideTabs.select(which);
    state.sideTab = which;
    thumbObserver.disconnect();
    if (which === 'outline') {
      if (!outline?.length) { sideBody.replaceChildren(el('p', 'pdf-side-empty', '목차가 없는 문서입니다.')); return; }
      const list = el('ul', 'pdf-outline');
      const walk = (items, parent, depth) => {
        for (const item of items) {
          const row = el('li');
          const entry = button(item.title || '(제목 없음)', () => item.dest ? goToDest(item.dest).catch(report) : null);
          entry.className = 'pdf-outline-item';
          entry.style.paddingLeft = (8 + depth * 12) + 'px';
          if (item.url) entry.title = item.url;
          row.append(entry);
          parent.append(row);
          if (item.items?.length && depth < 6) walk(item.items, parent, depth + 1);
        }
      };
      walk(outline, list, 0);
      sideBody.replaceChildren(list);
    } else {
      const list = el('div', 'pdf-thumbs');
      for (let number = 1; number <= count; number++) {
        const thumb = button('', () => goTo(number));
        thumb.className = 'pdf-thumb';
        thumb.dataset.page = String(number);
        thumb.append(el('span', '', String(number)));
        list.append(thumb);
        thumbObserver.observe(thumb);
      }
      sideBody.replaceChildren(list);
    }
  }
  function setSide(open) {
    side.hidden = !open;
    state.side = open || undefined;
    sideToggle.setAttribute('aria-pressed', String(!!open));
    if (open && !sideBody.childElementCount) showSide(state.sideTab === 'thumbs' || !outline?.length ? 'thumbs' : 'outline');
    schedule();
    window.saveWorkbenchLayout?.();
  }
  sideToggle.setAttribute('aria-pressed', String(!side.hidden));
  if (!side.hidden) showSide(state.sideTab === 'thumbs' || !outline?.length ? 'thumbs' : 'outline');

  // ── 검색(Ctrl+F) ────────────────────────────────────────────────────────────
  const search = { query: '', matches: [], index: -1, texts: new Map() };
  const searchBar = el('div', 'pdf-search');
  searchBar.hidden = true;
  const searchInput = el('input', 'pdf-search-input');
  searchInput.type = 'search';
  searchInput.placeholder = '문서에서 찾기';
  searchInput.ariaLabel = '문서에서 찾기';
  const searchCount = el('span', 'pdf-search-count');
  searchCount.setAttribute('aria-live', 'polite');
  const prev = iconButton('chevron-up', '이전 결과 (Shift+Enter)', () => moveMatch(-1));
  const next = iconButton('chevron-down', '다음 결과 (Enter)', () => moveMatch(1));
  const close = iconButton('close', '닫기 (Esc)', () => closeSearch());
  searchBar.append(searchInput, searchCount, prev, next, close);
  layout.append(searchBar);
  async function pageText(number) {
    if (!search.texts.has(number)) {
      const content = await (await doc.getPage(number)).getTextContent();
      search.texts.set(number, content.items.map(item => item.str ?? '').join(''));
    }
    return search.texts.get(number);
  }
  let searchSerial = 0;
  async function runSearch(query) {
    const serial = ++searchSerial;
    search.query = query;
    search.matches = [];
    search.index = -1;
    clearHighlights();
    if (!query) { searchCount.textContent = ''; tab.pdfSearch = { query, count: 0, index: -1 }; return; }
    searchCount.textContent = '찾는 중…';
    const needle = lower(query);
    for (let number = 1; number <= count; number++) {
      const text = lower(await pageText(number));
      if (serial !== searchSerial || destroyed) return;
      for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) search.matches.push({ page: number, start: at, end: at + needle.length });
    }
    const here = currentPage();
    search.index = search.matches.length ? Math.max(0, search.matches.findIndex(match => match.page >= here)) : -1;
    showMatch();
  }
  function moveMatch(direction) {
    if (!search.matches.length) return;
    search.index = (search.index + direction + search.matches.length) % search.matches.length;
    showMatch();
  }
  function showMatch() {
    const total = search.matches.length;
    searchCount.textContent = total ? (search.index + 1) + ' / ' + total : '결과 없음';
    tab.pdfSearch = { query: search.query, count: total, index: search.index };
    if (!total) return;
    const match = search.matches[search.index];
    const slot = slots[match.page - 1];
    if (match.page !== currentPage() || slot.offsetTop > scroller.scrollTop + scroller.clientHeight || slot.offsetTop + slot.offsetHeight < scroller.scrollTop) goTo(match.page);
    for (const number of rendered.keys()) highlightPage(number);
  }
  function clearHighlights() {
    for (const node of pagesBox.querySelectorAll('.textLayer .highlight')) node.classList.remove('highlight', 'selected');
  }
  // 글자 단위가 아니라 결과에 걸친 텍스트 조각(span)을 칠한다. 지금 결과는 selected로 더 진하게.
  function highlightPage(number) {
    const slot = slots[number - 1];
    const spans = [...slot.querySelectorAll('.textLayer span:not(.markedContent)')];
    if (!spans.length) return;
    const matches = search.matches.filter(match => match.page === number);
    const selected = search.matches[search.index];
    let offset = 0;
    for (const span of spans) {
      const start = offset;
      offset += span.textContent.length;
      span.classList.remove('highlight', 'selected');
      const hits = matches.filter(match => match.start < offset && match.end > start);
      if (!hits.length) continue;
      span.classList.add('highlight');
      if (selected && hits.includes(selected)) {
        span.classList.add('selected');
        if (span.dataset.scrolled !== String(search.index)) {
          span.dataset.scrolled = String(search.index);
          const top = span.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
          if (top < 0 || top > scroller.clientHeight - 40) scroller.scrollTop += top - scroller.clientHeight / 3;
        }
      }
    }
  }
  let searchTimer = 0;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(searchInput.value.trim()).catch(report), 180);
  });
  tab.disposers.push(() => { clearTimeout(searchTimer); searchSerial++; });
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (search.query !== searchInput.value.trim()) { clearTimeout(searchTimer); runSearch(searchInput.value.trim()).catch(report); }
      else moveMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch(); }
  });
  function openSearch() {
    searchBar.hidden = false;
    const selection = String(window.getSelection?.() ?? '').trim();
    if (selection && selection.length < 80 && !selection.includes('\n')) searchInput.value = selection;
    searchInput.focus();
    searchInput.select();
    if (searchInput.value.trim() !== search.query) runSearch(searchInput.value.trim()).catch(report);
  }
  function closeSearch() {
    searchBar.hidden = true;
    searchSerial++;
    search.query = '';
    search.matches = [];
    clearHighlights();
    scroller.focus();
  }

  // ── 입력: Ctrl+휠, Ctrl+=/−/0, PgUp/PgDn, Ctrl+F ─────────────────────────────
  scroller.addEventListener('scroll', schedule, { passive: true });
  scroller.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    step(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  const keys = event => {
    if (event.altKey || event.metaKey) return;
    const typing = event.target instanceof HTMLInputElement;
    if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'f') openSearch();
    else if (event.ctrlKey && (event.key === '=' || event.key === '+')) step(1);
    else if (event.ctrlKey && (event.key === '-' || event.key === '_')) step(-1);
    else if (event.ctrlKey && event.key === '0') applyScale(1);
    else if (!event.ctrlKey && !typing && event.key === 'PageDown') goTo(currentPage() + 1);
    else if (!event.ctrlKey && !typing && event.key === 'PageUp') goTo(currentPage() - 1);
    else if (!event.ctrlKey && !typing && event.key === 'Home') goTo(1);
    else if (!event.ctrlKey && !typing && event.key === 'End') goTo(count);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  tab.host.addEventListener('keydown', keys);
  tab.host.dataset.zoomKeys = 'own';
  tab.disposers.push(() => { tab.host.removeEventListener('keydown', keys); delete tab.host.dataset.zoomKeys; });
  const resize = new ResizeObserver(schedule);
  resize.observe(scroller);
  tab.disposers.push(() => resize.disconnect());

  // 처음 배율과 보던 쪽.
  scale = mode === 'custom' ? scale : 1;
  layoutPages();
  applyScale(mode === 'custom' ? scale : fitScale(mode), mode);
  if (Number.isInteger(state.page) && state.page > 1) goTo(state.page);
  tab.pdfView = {
    count, goTo, applyScale, step, openSearch, closeSearch, runSearch, moveMatch,
    rendered: () => [...rendered.keys()].sort((a, b) => a - b),
    currentPage, scroller, setSide, showSide
  };
  tab.host.dataset.loaded = 'true';
  pageInfo.textContent = currentPage() + ' / ' + count + '쪽';
}

media()?.register('pdf', pdfView);
window.hermitPdfView = { loadPdfjs, documentOptions, base, loaded: () => pdfjsPromise !== null };
