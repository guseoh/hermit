// §12 파일 보기 수용 시험: 100쪽 PDF를 끝까지 넘겨도 메모리가 상한 안이다.
// 쪽을 10쪽씩 끝까지 넘기며 그린 장(canvas)이 늘 5장 이하인지, GC 뒤 렌더러 JS 힙이 처음보다 크게 늘지 않는지,
// 탭을 닫으면 pdf 보기가 남지 않는지 본다.
const { makePdf } = require('../fixtures/make-pdf.cjs');

module.exports = async ({ evaluate, command, waitFor, shot, assert, fs, path, fixtures }) => {
  const root = fixtures[0].cwd;
  const dir = path.join(root, 'files-f5-100');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'long.pdf'), makePdf({ pages: 100 }));
  const rootJson = JSON.stringify(root);
  const current = 'workAreaFor().current';
  const view = current + '.pdfView';
  const heapMB = async () => {
    await command('HeapProfiler.collectGarbage');
    const usage = await command('Runtime.getHeapUsage');
    return Math.round((usage.usedSize ?? usage.result?.usedSize ?? 0) / 1048576 * 10) / 10;
  };

  assert.equal(await evaluate(`openFileTab(${rootJson}, 'files-f5-100/long.pdf').then(tab => tab.fileView.kind)`), 'pdf');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true'`), 'pdf loaded');
  assert.equal(await evaluate(`${view}.count`), 100);
  await waitFor(() => evaluate(`${current}.host.querySelectorAll('.pdf-page[data-rendered]').length >= 3`), 'first pages rendered');
  const start = await heapMB();

  let most = 0;
  for (let page = 10; page <= 100; page += 10) {
    await evaluate(`(() => { const input = ${current}.host.querySelector('.pdf-page-input'); input.value = '${page}'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 0; })()`);
    // 마지막 쪽은 화면 맨 위까지 올라가지 못하므로 지금 쪽 표시는 끝 근처(≥ 97)면 된다.
    await waitFor(() => evaluate(page === 100 ? `${current}.pdfPage >= 97` : `${current}.pdfPage === ${page}`), 'page input → ' + page);
    await waitFor(() => evaluate(`${view}.rendered().includes(${page})`), 'page ' + page + ' rendered');
    most = Math.max(most, await evaluate(`${current}.host.querySelectorAll('.pdf-page canvas').length`));
  }
  assert.ok(most <= 5, '그린 장 ' + most + '장(상한 5장)');
  const last = await evaluate(`${view}.rendered()`);
  assert.ok(last.includes(100) && last.length <= 5, '끝 쪽 그린 장 ' + JSON.stringify(last));
  const end = await heapMB();
  assert.ok(end - start < 60, 'JS 힙 증가 ' + Math.round(end - start) + 'MB (상한 60MB, ' + start + '→' + end + ')');
  await shot('fj-pdf-100-end');

  await evaluate(`closeWorkAreaItems([${current}]).then(() => true)`);
  await waitFor(() => evaluate(`!document.querySelector('.pdf-page canvas')`), 'pdf canvases released after close');
};
