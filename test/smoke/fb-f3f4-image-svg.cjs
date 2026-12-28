// F3+F4(고도화 #29): 이미지 보기와 SVG.
// - 맞춤(기본)·100%·Ctrl+=/−·더블클릭 전환, 투명 배경 3가지, 정보 줄(해상도·크기·형식), 보기 상태 저장.
// - [첨부]는 컴포저(와 열린 채팅)에 그 파일 경로를 첨부한다.
// - SVG는 [미리보기 | 원본]. 미리보기는 <img src=blob:>라 안의 <script>·onload가 실행되지 않는다. 원본은 구문 강조.
// - 탭을 닫으면 Blob URL을 해제한다.
const zlib = require('node:zlib');

// 시험용 PNG(가로 그라데이션, 반투명 가장자리)를 만든다.
function makePng(width, height) {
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
  header[8] = 8; header[9] = 6; // 8비트 RGBA
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    for (let x = 0; x < width; x++) {
      const edge = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
      row.set([Math.round(255 * x / width), 120, Math.round(255 * y / height), edge ? 90 : 255], 1 + x * 4);
    }
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, fixtures }) => {
  const root = fixtures[0].cwd;
  const dir = path.join(root, 'files-f3');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'wide.png'), makePng(1600, 900));
  fs.writeFileSync(path.join(dir, 'dot.gif'), Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64'));
  fs.writeFileSync(path.join(dir, 'logo.svg'), [
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60" onload="parent.__svgOnload = 1">',
    '  <script>try { parent.__svgRan = 1; top.__svgRan = 1; } catch (e) {}</script>',
    '  <rect width="120" height="60" rx="8" fill="#888"/>',
    '  <image href="https://example.com/track.png" width="1" height="1"/>',
    '  <text x="60" y="36" text-anchor="middle" font-size="16" fill="#fff">Hermit</text>',
    '</svg>'
  ].join('\n'));
  const rootJson = JSON.stringify(root);
  const current = 'workAreaFor().current';

  // 1) 이미지: 맞춤이 기본이고 정보 줄에 해상도·크기·형식이 있다.
  await evaluate(`openFileTab(${rootJson}, 'files-f3/wide.png').then(() => 0)`);
  await waitFor(() => evaluate(`${current}?.host?.dataset.loaded === 'true'`), 'png loaded');
  const facts = await evaluate(`[...${current}.host.querySelectorAll('.file-view-statusbar span')].map(n => n.textContent)`);
  assert.equal(facts[0], '1600×900');
  assert.ok(facts.includes('PNG'), JSON.stringify(facts));
  assert.match(facts.at(-1), /^맞춤 · \d+%$/);
  assert.ok(await evaluate(`${current}.imageScale < 1`), '큰 그림은 맞춤에서 줄어든다');
  assert.match(await evaluate(`${current}.host.querySelector('.image-view-img').src`), /^blob:/);
  await shot('fb-image-fit');
  assert.deepEqual(await evaluate(`(async () => {
    const host = ${current}.host;
    const old = host.style.maxWidth;
    host.style.maxWidth = '350px';
    try {
      const picker = host.querySelector('select[aria-label="보기 배율"]');
      const preset = host.querySelector('button[data-value="fit"]');
      picker.value = '100';
      picker.dispatchEvent(new Event('change'));
      const pressed = host.querySelector('button[data-value="100"]').getAttribute('aria-pressed');
      await preset.onclick();
      return [!!picker.offsetWidth, !!preset.offsetWidth, pressed, picker.value];
    } finally { host.style.maxWidth = old; }
  })()`), [true,false,'true','fit']);

  // 2) 100%·Ctrl+=·Ctrl+−·Ctrl+0·더블클릭 전환. 넘치면 끌어서 이동할 수 있다.
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools [data-value]')].find(b => b.textContent === '100%').click(); 0`);
  assert.equal(await evaluate(`${current}.imageScale`), 1);
  // 배율을 바꾼 직후에는 배치가 한 박자 늦을 수 있어 기다린다.
  await waitFor(() => evaluate(`${current}.host.querySelector('.image-stage').dataset.pannable === 'true'`), 'image pannable at 100%', 5000);
  const key = k => evaluate(`${current}.host.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ctrlKey: true, bubbles: true, cancelable: true })); ${current}.imageScale`);
  assert.equal(await key('='), 1.25);
  assert.equal(await key('-'), 1);
  await key('=');
  assert.equal(await key('0'), 1);
  // 실제 키(CDP)로도: 전역 단축키(터미널 글자 크기)가 가로채지 않는다. 터미널 글자 크기는 그대로.
  const fontBefore = await evaluate(`window.hermitTerminalConfig.get().fontSize`);
  await evaluate(`${current}.host.querySelector('.file-view-body').focus(); 0`);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: '=', code: 'Equal', modifiers: 2, windowsVirtualKeyCode: 187 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: '=', code: 'Equal', modifiers: 2, windowsVirtualKeyCode: 187 });
  assert.equal(await evaluate(`${current}.imageScale`), 1.25);
  assert.deepEqual(await evaluate(`window.hermitTerminalConfig.get().fontSize`), fontBefore);
  assert.equal(await key('0'), 1);
  await evaluate(`${current}.host.querySelector('.image-stage').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 300, clientY: 300 })); 0`);
  assert.match(await evaluate(`${current}.host.querySelector('.image-zoom').textContent`), /^맞춤/);
  await evaluate(`${current}.host.querySelector('.image-stage').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 300, clientY: 300 })); 0`);
  assert.equal(await evaluate(`${current}.imageScale`), 1);
  // Ctrl+휠은 확대.
  await evaluate(`${current}.host.querySelector('.image-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true, clientX: 200, clientY: 200 })); 0`);
  assert.equal(await evaluate(`${current}.imageScale`), 1.25);
  await shot('fb-image-zoom');

  // 3) 투명 배경 전환과 보기 상태 저장.
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools [data-value]')].find(b => b.dataset.value === 'dark').click(); 0`);
  assert.equal(await evaluate(`${current}.host.querySelector('.image-stage').dataset.background`), 'dark');
  assert.deepEqual(await evaluate(`describeWorkTab(${current}).view`), { zoom: 1.25, background: 'dark' });

  // 4) 첨부: 컴포저에 이 파일의 전체 경로가 첨부된다.
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools button')].find(b => b.textContent === '첨부').click(); 0`);
  await waitFor(() => evaluate(`[...document.querySelectorAll('.context-menu button')].some(b => b.textContent === '컴포저에 첨부')`), 'attach menu');
  await evaluate(`[...document.querySelectorAll('.context-menu button')].find(b => b.textContent === '컴포저에 첨부').click(); 0`);
  await waitFor(() => evaluate(`(window.hermitComposerDock?.bar?.getAttachments() ?? []).some(a => a.path.endsWith('files-f3\\\\wide.png'))`), 'attached to composer');
  await evaluate(`hermitComposerDock.bar.clearAttachments(); hermitComposerDock.setOpen(false); 0`);

  // 5) GIF도 이미지 보기로 연다(움직이는 그림은 <img>가 재생).
  await evaluate(`openFileTab(${rootJson}, 'files-f3/dot.gif').then(() => 0)`);
  await waitFor(() => evaluate(`${current}?.host?.dataset.loaded === 'true'`), 'gif loaded');
  assert.equal(await evaluate(`${current}.host.querySelector('.image-dims').textContent`), '1×1');

  // 6) SVG: 미리보기는 <img>로만, 스크립트·onload가 실행되지 않는다. DOM에 SVG를 직접 넣지 않는다.
  await evaluate(`delete window.__svgRan; delete window.__svgOnload; openFileTab(${rootJson}, 'files-f3/logo.svg').then(() => 0)`);
  await waitFor(() => evaluate(`${current}?.host?.dataset.loaded === 'true'`), 'svg preview loaded');
  assert.equal(await evaluate(`${current}.host.dataset.svgMode`), 'preview');
  assert.equal(await evaluate(`${current}.host.querySelector('.image-dims').textContent`), '120×60');
  await sleep(500);
  assert.deepEqual(await evaluate(`[window.__svgRan ?? null, window.__svgOnload ?? null, !!${current}.host.querySelector('.file-view-body svg, .file-view-body script')]`), [null, null, false]);
  await shot('fb-svg-preview');
  await evaluate(`[...${current}.host.querySelectorAll('.svg-mode button')].find(b => b.textContent === '원본').click(); 0`);
  assert.equal(await evaluate(`${current}.host.dataset.svgMode`), 'raw');
  assert.match(await evaluate(`${current}.host.querySelector('.svg-source .source-code').textContent`), /<script>try/);
  assert.ok(await evaluate(`${current}.host.querySelectorAll('.svg-source .source-code [class^="tok-"]').length > 0`), '원본은 구문 강조');
  assert.equal(await evaluate(`describeWorkTab(${current}).view.svgMode`), 'raw');
  await shot('fb-svg-raw');

  // 7) 닫으면 Blob URL 해제.
  const revoked = await evaluate(`(async () => {
    const tab = orderedAreaTabs(workAreaFor()).find(t => t.fileView?.path === 'files-f3/wide.png');
    const src = tab.host.querySelector('.image-view-img').src;
    const seen = [];
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = url => { seen.push(url); original.call(URL, url); };
    try { await closeWorkAreaItems([tab]); } finally { URL.revokeObjectURL = original; }
    return seen.includes(src) && !hermitMediaView.fileTabs.has(${rootJson} + '||files-f3/wide.png');
  })()`);
  assert.equal(revoked, true, '닫으면 blob URL 해제');
  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => (tab.fileView?.path ?? '').startsWith('files-f3/'))).then(() => 0)`);
  fs.rmSync(dir, { recursive: true, force: true });
};
