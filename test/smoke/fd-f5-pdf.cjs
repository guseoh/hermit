// F5 PDF(고도화 #30): pdf.js 지연 로드, 진짜 워커, 한글(cMap), JPX 그림(JS 디코더), 텍스트 레이어, Ctrl+F 검색, 쪽 이동,
// 배율, 목차·썸네일, 링크(외부는 확인 대화상자), 최대 5장만 그리기와 가려지면 해제, 저장·복원.
const { makePdf } = require('../fixtures/make-pdf.cjs');

module.exports = async ({ evaluate, command, waitFor, shot, assert, fs, path, fixtures }) => {
  const root = fixtures[0].cwd;
  const dir = path.join(root, 'files-f5');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sample.pdf'), makePdf({ pages: 12 }));
  fs.writeFileSync(path.join(dir, 'broken.pdf'), Buffer.from('%PDF-1.7\nthis is not really a pdf\n'));
  const rootJson = JSON.stringify(root);
  const current = 'workAreaFor().current';
  const view = current + '.pdfView';

  // 0) 앱 시작 때는 pdf.js를 읽지 않는다(지연 로드).
  assert.equal(await evaluate(`window.hermitPdfView.loaded()`), false);

  // 1) 열기: 진짜 워커, 12쪽, 폭 맞춤, 지금 쪽 ± 2만 그림.
  assert.equal(await evaluate(`openFileTab(${rootJson}, 'files-f5/sample.pdf').then(tab => tab.fileView.kind)`), 'pdf');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true'`), 'pdf loaded');
  assert.equal(await evaluate(`${current}.pdfWorker`), 'worker');
  assert.equal(await evaluate(`${view}.count`), 12);
  await waitFor(() => evaluate(`${current}.host.querySelectorAll('.pdf-page[data-rendered]').length >= 3`), 'first pages rendered');
  assert.deepEqual(await evaluate(`${view}.rendered()`), [1, 2, 3]);
  // 한글: cMap(UniKS-UCS2-H)이 있어야 텍스트 레이어에 '한글문서'가 나온다.
  assert.match(await evaluate(`${current}.host.querySelector('.pdf-page[data-page="1"] .textLayer').textContent`), /한글문서/);
  const options = await evaluate(`(() => { const o = window.hermitPdfView.documentOptions(null); return [o.cMapUrl, o.cMapPacked, o.standardFontDataUrl, o.useWasm, o.isEvalSupported]; })()`);
  assert.match(options[0], /^file:\/\/\/.*\/node_modules\/pdfjs-dist\/cmaps\/$/);
  assert.deepEqual(options.slice(1).map(value => typeof value === 'string' ? /^file:.*standard_fonts\/$/.test(value) : value), [true, true, false, false]);
  // JPX 그림: wasm 없이(JS 디코더) 그린다. 그림 왼쪽은 빨강, 오른쪽은 파랑.
  await waitFor(() => evaluate(`!!${current}.host.querySelector('.pdf-page[data-page="2"][data-rendered]')`), 'page 2 rendered');
  const pixels = await evaluate(`(() => {
    const canvas = ${current}.host.querySelector('.pdf-page[data-page="2"] canvas');
    const k = canvas.width / 612;
    const at = (x, y) => [...canvas.getContext('2d').getImageData(Math.round(x * k), Math.round((792 - y) * k), 1, 1).data].slice(0, 3);
    return [at(122, 475), at(222, 475)];
  })()`);
  assert.ok(pixels[0][0] > 180 && pixels[0][2] < 120, 'JPX left red: ' + pixels[0]);
  assert.ok(pixels[1][2] > 180 && pixels[1][0] < 120, 'JPX right blue: ' + pixels[1]);
  await shot('fd-pdf-open');

  // 2) 쪽 이동: PgDn, 입력 상자, 끝으로. 그린 장은 늘 5장 이하이고 멀어진 쪽은 놓는다.
  await evaluate(`${view}.scroller.focus(); 0`);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
  await waitFor(() => evaluate(`${current}.pdfPage === 2`), 'PgDn → page 2');
  await evaluate(`(() => { const input = ${current}.host.querySelector('.pdf-page-input'); input.value = '9'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 0; })()`);
  await waitFor(() => evaluate(`${current}.pdfPage === 9`), 'page input → 9');
  await waitFor(() => evaluate(`JSON.stringify(${view}.rendered()) === '[7,8,9,10,11]'`), 'render window around 9');
  assert.equal(await evaluate(`${current}.host.querySelectorAll('.pdf-page canvas').length`), 5);

  // 3) 배율: 100%, Ctrl+=, 폭 맞춤.
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools [data-value]')].find(b => b.dataset.value === '100').click(); 0`);
  assert.equal(await evaluate(`${current}.pdfScale`), 1);
  // 배율을 바꾼 직후에는 배치가 한 박자 늦을 수 있어 기다린다.
  await waitFor(async () => (await evaluate(`Math.round(${current}.host.querySelector('.pdf-page[data-page="9"]').getBoundingClientRect().width)`)) === 612, 'page 9 width 612 at 100%', 5000);
  // 실제 키: 전역 단축키(터미널 글자 크기)가 아니라 PDF 확대로 간다.
  await evaluate(`${view}.scroller.focus(); 0`);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: '=', code: 'Equal', modifiers: 2, windowsVirtualKeyCode: 187 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: '=', code: 'Equal', modifiers: 2, windowsVirtualKeyCode: 187 });
  assert.equal(await evaluate(`Math.round(${current}.pdfScale * 100)`), 120);
  assert.equal(await evaluate(`${current}.pdfPage`), 9, 'zoom keeps the page');
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools [data-value]')].find(b => b.dataset.value === 'width').click(); 0`);
  assert.equal(await evaluate(`describeWorkTab(${current}).view.zoom`), 'width');

  // 4) Ctrl+F 검색: 'needle'은 3쪽 1개 + 7쪽 2개. Enter로 다음, 하이라이트.
  await evaluate(`${view}.goTo(1); 0`);
  await evaluate(`${view}.scroller.focus(); 0`);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'f', code: 'KeyF', modifiers: 2, windowsVirtualKeyCode: 70 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', modifiers: 2, windowsVirtualKeyCode: 70 });
  assert.equal(await evaluate(`document.activeElement?.className`), 'pdf-search-input');
  await command('Input.insertText', { text: 'NEEDLE' });
  await waitFor(() => evaluate(`${current}.pdfSearch?.count === 3`), 'search count 3');
  assert.equal(await evaluate(`${current}.host.querySelector('.pdf-search-count').textContent`), '1 / 3');
  await waitFor(() => evaluate(`${current}.pdfPage === 3 && !!${current}.host.querySelector('.pdf-page[data-page="3"] .textLayer .highlight.selected')`), 'first match on page 3');
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor(() => evaluate(`${current}.pdfSearch.index === 1 && ${current}.pdfPage === 7`), 'second match on page 7');
  await waitFor(() => evaluate(`!!${current}.host.querySelector('.pdf-page[data-page="7"] .textLayer .highlight.selected')`), 'page 7 highlight');
  await shot('fd-pdf-search');
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate(`${current}.host.querySelector('.pdf-search').hidden`), true);

  // 5) 텍스트 선택·복사: 텍스트 레이어의 글자를 고르면 선택 문자열이 된다.
  await evaluate(`${view}.goTo(3); 0`);
  await waitFor(() => evaluate(`!!${current}.host.querySelector('.pdf-page[data-page="3"][data-rendered]')`), 'page 3 rendered');
  assert.match(await evaluate(`(() => { const layer = ${current}.host.querySelector('.pdf-page[data-page="3"] .textLayer'); const range = document.createRange(); range.selectNodeContents(layer); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); const text = String(selection); selection.removeAllRanges(); return text; })()`), /a needle in a haystack/);

  // 6) 목차와 썸네일, 내부 링크.
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools button')].find(b => b.textContent === '목차').click(); 0`);
  assert.deepEqual(await evaluate(`[...${current}.host.querySelectorAll('.pdf-outline-item')].map(b => b.textContent)`), ['Intro', 'Chapter 7']);
  await evaluate(`[...${current}.host.querySelectorAll('.pdf-outline-item')][1].click(); 0`);
  await waitFor(() => evaluate(`${current}.pdfPage === 7`), 'outline → page 7');
  await evaluate(`[...${current}.host.querySelectorAll('.pdf-side [data-value]')].find(b => b.dataset.value === 'thumbs').click(); 0`);
  await waitFor(() => evaluate(`${current}.host.querySelectorAll('.pdf-thumb canvas').length >= 3`), 'thumbnails drawn');
  await shot('fd-pdf-side');
  await evaluate(`${view}.goTo(1); 0`);
  await waitFor(() => evaluate(`${current}.host.querySelectorAll('.pdf-page[data-page="1"] .pdf-link').length === 2`), 'links on page 1');
  await evaluate(`[...${current}.host.querySelectorAll('.pdf-page[data-page="1"] .pdf-link')].find(a => !a.dataset.url).click(); 0`);
  await waitFor(() => evaluate(`${current}.pdfPage === 5`), 'internal link → page 5');
  // 외부 링크는 확인 대화상자부터. 취소하면 열지 않는다.
  await evaluate(`${view}.goTo(1); 0`);
  await waitFor(() => evaluate(`!!${current}.host.querySelector('.pdf-page[data-page="1"] .pdf-link[data-url]')`), 'external link');
  await evaluate(`${current}.host.querySelector('.pdf-page[data-page="1"] .pdf-link[data-url]').click(); 0`);
  await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')?.textContent.includes('https://example.com/hermit-pdf')`), 'external link confirm');
  await evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === '취소').click(); 0`);
  await waitFor(() => evaluate(`!document.querySelector('dialog[open]')`), 'confirm closed');

  // 7) 다른 탭으로 가리면 그린 쪽을 모두 놓고, 돌아오면 다시 그린다.
  const pdfTab = `(orderedAreaTabs(workAreaFor()).find(tab => tab.fileView?.path === 'files-f5/sample.pdf'))`;
  await evaluate(`openFileTab(${rootJson}, 'files-f5/broken.pdf').then(() => 0)`);
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'error'`), 'broken pdf → meta card');
  assert.match(await evaluate(`${current}.host.querySelector('.file-meta-note').textContent`), /PDF를 읽지 못했습니다/);
  await waitFor(() => evaluate(`${pdfTab}.pdfView.rendered().length === 0`), 'hidden tab releases canvases');
  await evaluate(`activateWorkAreaTab(${pdfTab}); 0`);
  await waitFor(() => evaluate(`${pdfTab}.pdfView.rendered().length > 0`), 'shown tab renders again');

  // 8) 저장 값: 보던 쪽·배율·옆 열.
  const saved = await evaluate(`describeWorkTab(${pdfTab})`);
  assert.equal(saved.type, 'file');
  assert.equal(saved.kind, 'pdf');
  assert.equal(saved.view.page, 1);
  assert.equal(saved.view.side, true);
  assert.equal(saved.view.sideTab, 'thumbs');

  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => (tab.fileView?.path ?? '').startsWith('files-f5/'))).then(() => 0)`);
  fs.rmSync(dir, { recursive: true, force: true });
};
