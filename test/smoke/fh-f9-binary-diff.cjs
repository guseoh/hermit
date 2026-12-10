// F9(#36): 바이너리 diff(작업 트리 ↔ HEAD) — 이미지 4모드(나란히·밀어서·겹쳐·차이 강조), 크기 다르면 차이 강조 막기,
// 새 파일·삭제 배지, PDF 나란히(쪽 단위 줄)와 텍스트 비교, 그 밖 파일의 크기·해시, SVG 이미지/텍스트 전환, 변경 목록 썸네일.
const zlib = require('node:zlib');
const { makePdf } = require('../fixtures/make-pdf.cjs');

// 그라데이션 PNG. patch가 있으면 (8,8)부터 16×16을 흰색으로 칠한다(바뀐 픽셀 256개).
function makePng(width, height, patch = false) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buffer => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    for (let x = 0; x < width; x++) {
      const white = patch && x >= 8 && x < 24 && y >= 8 && y < 24;
      row.set(white ? [255, 255, 255, 255] : [Math.round(255 * x / width), 60, Math.round(255 * y / height), 255], 1 + x * 4);
    }
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 'f9-repo');
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', '-c', 'core.autocrlf=false', ...args], { stdio: 'pipe' }).toString();
  const write = (name, data) => fs.writeFileSync(path.join(repo, name), data);
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('pic.png', makePng(64, 48));
  write('resized.png', makePng(64, 48));
  write('old.png', makePng(32, 32));
  write('doc.pdf', makePdf({ pages: 3 }));
  write('data.bin', Buffer.from(Array.from({ length: 2000 }, (_, i) => i % 5 === 0 ? 0 : i % 256)));
  write('icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#c33"/></svg>\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  write('pic.png', makePng(64, 48, true));
  write('resized.png', makePng(80, 48));
  fs.rmSync(path.join(repo, 'old.png'));
  write('new.png', makePng(24, 24));
  write('doc.pdf', makePdf({ pages: 4 }));
  write('data.bin', Buffer.from(Array.from({ length: 2600 }, (_, i) => i % 3 === 0 ? 0 : (i * 7) % 256)));
  write('icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#36c"/></svg>\n');

  const id = await evaluate(`openWorkspace(${JSON.stringify(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.prompt`), 'shell ready', 30000);
  await evaluate(`(() => { localStorage.setItem('hermit-changes-tree-v1', 'list'); const p = panes.get(${JSON.stringify(id)}); activateWorkAreaTab(p.tab); focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); window.hermitReviewScope.setScope('uncommitted'); openReview('changes'); return true; })()`);
  await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(repo)}`), 'review cwd');
  const row = (name, kind) => `byId('changes-list').querySelector('.change-file[data-file="${name}"][data-kind="${kind}"]')`;
  await waitFor(async () => { await evaluate('refreshGit(); 0'); return evaluate(`!!${row('pic.png', 'unstaged')} && !!${row('new.png', 'new')} && !!${row('icon.svg', 'unstaged')}`); }, 'change rows', 20000);
  const tabOf = name => `(orderedAreaTabs(workAreaFor()).find(tab => tab.diffEntry?.name === ${JSON.stringify(name)}))`;
  const open = async (name, kind) => {
    await evaluate(`${row(name, kind)}.click(); 0`);
    await waitFor(() => evaluate(`${tabOf(name)}?.host.querySelector('.diff-tab-body')?.dataset.loaded === 'true'`), name + ' binary view loaded', 20000);
  };

  // 1) 같은 크기 이미지: 바이너리 보기(한 줄·좌우 전환·공백 무시·헝크 이동 숨김), '수정' 배지, 정보 줄, 나란히 두 그림.
  await open('pic.png', 'unstaged');
  const pic = tabOf('pic.png');
  assert.equal(await evaluate(`${pic}.host.dataset.binary`), 'true');
  assert.deepEqual(await evaluate(`['.source-header > .segmented', '.diff-whitespace', '.diff-hunk-position', '[data-hunk-nav]'].map(selector => getComputedStyle(${pic}.host.querySelector(selector)).display)`), ['none', 'none', 'none', 'none']);
  assert.equal(await evaluate(`${pic}.host.querySelector('.diff-status-badge').textContent`), '수정');
  assert.equal(await evaluate(`getComputedStyle(${pic}.host.querySelector('.diff-status-badge')).whiteSpace`), 'nowrap');
  assert.match(await evaluate(`${pic}.host.querySelector('.bdiff-info').textContent`), /^64×48 → 64×48 · .+ → .+ \([+-]?\d+%\)$/);
  assert.deepEqual(await evaluate(`[...${pic}.host.querySelectorAll('.bdiff-figure figcaption')].map(node => node.textContent)`), ['이전 · HEAD', '현재 · 작업 트리']);
  assert.equal(await evaluate(`[...${pic}.host.querySelectorAll('.bdiff-figure img')].every(img => img.complete && img.naturalWidth === 64)`), true);
  await shot('fh-f9-image-side');

  // 2) 밀어서 비교·겹쳐 보기·차이 강조(바뀐 16×16 = 256픽셀). 고른 방식은 탭 상태로 저장된다.
  // button()은 동작을 마이크로태스크로 미루므로 누른 뒤 바뀔 때까지 기다린다.
  const mode = async value => {
    await evaluate(`${pic}.host.querySelector('.bdiff-modes [data-value=${value}]').click(); 0`);
    await waitFor(() => evaluate(`${pic}.host.querySelector('.bdiff-stage').dataset.mode === '${value}'`), 'mode ' + value, 10000);
    return value;
  };
  assert.equal(await mode('swipe'), 'swipe');
  assert.equal(await evaluate(`${pic}.host.querySelector('.bdiff-over').style.clipPath`), 'inset(0px 0px 0px 50%)');
  await evaluate(`(() => { const slider = ${pic}.host.querySelector('.bdiff-slider'); slider.value = '25'; slider.dispatchEvent(new Event('input')); return 0; })()`);
  assert.equal(await evaluate(`${pic}.host.querySelector('.bdiff-over').style.clipPath`), 'inset(0px 0px 0px 25%)');
  await shot('fh-f9-image-swipe');
  assert.equal(await mode('onion'), 'onion');
  assert.equal(await evaluate(`${pic}.host.querySelector('.bdiff-over').style.opacity`), '0.5');
  assert.equal(await mode('pixels'), 'pixels');
  assert.deepEqual(await evaluate(`${pic}.binaryPixels`), { changed: 256, total: 64 * 48 });
  assert.match(await evaluate(`${pic}.host.querySelector('.bdiff-pixel-note').textContent`), /^바뀐 픽셀 256 \/ 3,072 \(8\.33%\)$/);
  assert.equal(await evaluate(`describeWorkTab(${pic}).binaryMode`), 'pixels');
  await shot('fh-f9-image-pixels');

  // 3) 크기가 다르면 차이 강조를 막는다.
  await open('resized.png', 'unstaged');
  assert.match(await evaluate(`${tabOf('resized.png')}.host.querySelector('.bdiff-info').textContent`), /^64×48 → 80×48/);
  assert.equal(await evaluate(`${tabOf('resized.png')}.host.querySelector('.bdiff-modes [data-value=pixels]').disabled`), true);

  // 4) 새 파일은 현재만, 삭제된 파일은 이전만.
  await open('new.png', 'new');
  assert.equal(await evaluate(`${tabOf('new.png')}.host.querySelector('.diff-status-badge').textContent`), '새 파일');
  assert.deepEqual(await evaluate(`[...${tabOf('new.png')}.host.querySelectorAll('.bdiff-figure figcaption')].map(node => node.textContent)`), ['현재 · 작업 트리']);
  await open('old.png', 'unstaged');
  assert.equal(await evaluate(`${tabOf('old.png')}.host.querySelector('.diff-status-badge').textContent`), '삭제됨');
  assert.deepEqual(await evaluate(`[...${tabOf('old.png')}.host.querySelectorAll('.bdiff-figure figcaption')].map(node => node.textContent)`), ['이전 · HEAD']);

  // 5) PDF: 쪽마다 한 줄(이전 | 현재), 3쪽 → 4쪽, 4쪽 줄 왼쪽은 '쪽 없음'. 보이는 줄은 그린다. [텍스트 비교] → 텍스트 diff.
  await open('doc.pdf', 'unstaged');
  const pdf = tabOf('doc.pdf');
  assert.deepEqual(await evaluate(`${pdf}.binaryView.pages`), [3, 4]);
  assert.match(await evaluate(`${pdf}.host.querySelector('.bdiff-info').textContent`), /^쪽 3 → 4 · /);
  assert.equal(await evaluate(`${pdf}.host.querySelectorAll('.bdiff-pdf-row[data-page]').length`), 4);
  assert.equal(await evaluate(`${pdf}.host.querySelector('.bdiff-pdf-row[data-page="4"] .bdiff-pdf-missing')?.textContent`), '쪽 없음');
  await waitFor(() => evaluate(`${pdf}.host.querySelector('.bdiff-pdf-row[data-page="1"]')?.dataset.rendered === '2'`), 'first pdf row rendered both sides', 20000);
  await shot('fh-f9-pdf');
  await evaluate(`${pdf}.host.querySelector('.bdiff-text-compare').click(); 0`);
  await waitFor(() => evaluate(`!!${pdf}.host.querySelector('.bdiff-text-bar')`), 'pdf text diff', 20000);
  assert.equal(await evaluate(`${pdf}.host.dataset.binary`), 'false');
  assert.ok(await evaluate(`[...${pdf}.host.querySelectorAll('.diff-line.add .diff-code')].some(node => node.textContent === 'Page 4')`), '4쪽 텍스트가 추가로 보인다');
  assert.ok(await evaluate(`[...${pdf}.host.querySelectorAll('.diff-line.add .diff-code')].some(node => node.textContent === '— 4쪽 —')`));
  await shot('fh-f9-pdf-text');
  await evaluate(`${pdf}.host.querySelector('.bdiff-back').click(); 0`);
  await waitFor(() => evaluate(`${pdf}.host.dataset.binary === 'true' && !!${pdf}.host.querySelector('.bdiff-pdf')`), 'back to pdf view', 15000);

  // 6) 그 밖: 크기와 해시(앞 12자).
  await open('data.bin', 'unstaged');
  const oldHash = git('rev-parse', 'HEAD:data.bin').trim().slice(0, 12);
  const newHash = git('hash-object', 'data.bin').trim().slice(0, 12);
  assert.deepEqual(await evaluate(`[...${tabOf('data.bin')}.host.querySelectorAll('.bdiff-card dd')].map(node => node.textContent)`),
    ['바이너리', '2 KB → 2.5 KB (+30%)', oldHash + ' → ' + newHash]);
  await shot('fh-f9-other');

  // 7) SVG: 기본은 텍스트 diff, [이미지로 비교]로 이미지(<img>) 비교, 다시 텍스트로.
  await evaluate(`${row('icon.svg', 'unstaged')}.click(); 0`);
  const svg = tabOf('icon.svg');
  await waitFor(() => evaluate(`!!${svg}?.host.querySelector('.diff-line.add')`), 'svg text diff', 15000);
  assert.equal(await evaluate(`${svg}.host.querySelector('.diff-svg-toggle').textContent`), '이미지로 비교');
  await evaluate(`${svg}.host.querySelector('.diff-svg-toggle').click(); 0`);
  await waitFor(() => evaluate(`${svg}.host.dataset.binary === 'true' && ${svg}.host.querySelector('.diff-tab-body').dataset.loaded === 'true'`), 'svg image compare', 15000);
  assert.deepEqual(await evaluate(`[...${svg}.host.querySelectorAll('.bdiff-figure img')].map(img => img.tagName + ':' + img.naturalWidth)`), ['IMG:40', 'IMG:40']);
  assert.equal(await evaluate(`${svg}.host.querySelectorAll('iframe, object, embed, svg:not(.workbench-icon):not([class*=icon])').length`), 0, 'SVG는 <img>로만');
  assert.equal(await evaluate(`describeWorkTab(${svg}).svgImage`), true);
  await shot('fh-f9-svg-image');
  await evaluate(`${svg}.host.querySelector('.diff-svg-toggle').click(); 0`);
  await waitFor(() => evaluate(`${svg}.host.dataset.binary === 'false' && !!${svg}.host.querySelector('.diff-line.add')`), 'svg text again', 15000);

  // 8) 변경 목록의 이미지 행에 마우스를 올리면 썸네일(최대 160px).
  await evaluate(`${row('pic.png', 'unstaged')}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); 0`);
  await waitFor(() => evaluate(`(() => { const tip = document.querySelector('.change-thumb'); return !tip.hidden && tip.dataset.file === 'pic.png' && tip.querySelector('img')?.complete && tip.querySelector('img').naturalWidth === 64; })()`), 'thumbnail', 10000);
  assert.ok(await evaluate(`document.querySelector('.change-thumb img').getBoundingClientRect().width <= 160`));
  await shot('fh-f9-thumb');
  await evaluate(`byId('changes-list').dispatchEvent(new MouseEvent('mouseleave')); 0`);
  assert.equal(await evaluate(`document.querySelector('.change-thumb').hidden`), true);

  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => tab.diffEntry?.cwd === ${JSON.stringify(repo)} || tab.panes?.some?.(pane => pane.id === ${JSON.stringify(id)}))).then(() => 0)`);
};
