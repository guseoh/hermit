// F6+F7+F8(고도화 #31): 오디오·비디오, CSV·TSV 표, 그 밖의 바이너리.
// - wav·webm은 <audio|video controls>로 재생하고 정보 줄에 길이·해상도. 재생 못 하는 mp4·mov는 메타 카드.
// - CSV는 표가 기본(머리 고정, 처음 5,000행, 열 폭 끌기), [원본] 전환, 한글·따옴표·여러 줄 칸, CP949.
// - docx 같은 바이너리는 메타 카드와 접힌 16진수 보기(앞 64KB).
function makeWav(seconds = 1, rate = 8000) {
  const samples = seconds * rate;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index++) data.writeInt16LE(Math.round(Math.sin(index / rate * 2 * Math.PI * 440) * 8000), index * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

module.exports = async ({ evaluate, command, waitFor, shot, assert, fs, path, fixtures }) => {
  const root = fixtures[0].cwd;
  const dir = path.join(root, 'files-f6');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tone.wav'), makeWav(2));
  fs.writeFileSync(path.join(dir, 'broken.mp4'), Buffer.concat([Buffer.from('\0\0\0\x18ftypisom\0\0\x02\0isomiso2', 'latin1'), Buffer.alloc(64)]));
  fs.writeFileSync(path.join(dir, 'clip.mov'), Buffer.concat([Buffer.from('\0\0\0\x14ftypqt  \0\0\0\0', 'latin1'), Buffer.alloc(64)]));
  const rows = ['이름,설명,값', '"홍, 길동","여러\n줄 설명",1', '"따옴표 ""안""",,2'];
  for (let index = 3; index <= 6000; index++) rows.push('행' + index + ',' + 'x'.repeat(index % 40) + ',' + index);
  fs.writeFileSync(path.join(dir, 'data.csv'), rows.join('\r\n') + '\r\n');
  fs.writeFileSync(path.join(dir, 'ko.csv'), Buffer.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb0, 0xaa, 0x0d, 0x0a, 0xc8, 0xab, 0x2c, 0x31, 0x0d, 0x0a])); // "이름,값\r\n홍,1" CP949
  fs.writeFileSync(path.join(dir, 'tabs.tsv'), 'a\tb\n1\t2, 3\n');
  fs.writeFileSync(path.join(dir, 'report.docx'), Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('word/document.xml'), Buffer.alloc(80 * 1024, 0x41)]));
  const rootJson = JSON.stringify(root);
  const current = 'workAreaFor().current';
  const open = rel => evaluate(`openFileTab(${rootJson}, ${JSON.stringify(rel)}).then(tab => tab.fileView?.kind ?? (tab.sourceFile ? 'source' : null))`);

  // 0) 진짜 재생되는 webm을 렌더러의 MediaRecorder로 만든다(캔버스 0.6초).
  // 녹화가 가끔 비어 나와(프레임 0) 충분한 크기가 나올 때까지 3번까지 다시 녹화한다.
  const record = () => evaluate(`(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
    // 화면에 보이게 붙여야 프레임이 나온다(투명하게 숨기면 빈 녹화가 됐다).
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:160px;height:90px;z-index:9999;pointer-events:none';
    document.body.append(canvas);
    const g = canvas.getContext('2d');
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    let frame = 0;
    const draw = () => { g.fillStyle = 'hsl(' + (frame++ * 30) + ' 60% 50%)'; g.fillRect(0, 0, 160, 90); };
    draw();
    const timer = setInterval(draw, 40);
    recorder.start();
    await new Promise(resolve => setTimeout(resolve, 1500));
    await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
    clearInterval(timer);
    canvas.remove();
    const buffer = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let text = ''; for (const byte of buffer) text += String.fromCharCode(byte);
    return btoa(text);
  })()`);
  let webm = '';
  for (let attempt = 0; attempt < 3 && Buffer.from(webm, 'base64').length < 1000; attempt++) webm = await record();
  assert.ok(Buffer.from(webm, 'base64').length >= 1000, '시험용 webm 녹화 ' + Buffer.from(webm, 'base64').length + '바이트');
  fs.writeFileSync(path.join(dir, 'clip.webm'), Buffer.from(webm, 'base64'));

  // 1) 오디오: <audio controls>, 길이 2초.
  assert.equal(await open('files-f6/tone.wav'), 'audio');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true'`), 'wav metadata');
  assert.equal(await evaluate(`${current}.host.querySelector('audio.media-player').controls`), true);
  assert.equal(await evaluate(`${current}.host.querySelector('.media-duration').textContent`), '0:02');
  // 2) 비디오: webm은 재생, 해상도 160×90.
  assert.equal(await open('files-f6/clip.webm'), 'video');
  await waitFor(() => evaluate(`!!${current}.host.dataset.loaded`), 'webm metadata');
  assert.equal(await evaluate(`${current}.host.dataset.loaded`), 'true', 'webm 재생 준비');
  assert.equal(await evaluate(`${current}.host.querySelector('.media-dims').textContent`), '160×90');
  assert.match(await evaluate(`${current}.host.querySelector('video.media-player').src`), /^blob:/);
  await shot('fc-video');
  // 닫으면 재생을 멈추고 src를 뗀다.
  assert.equal(await evaluate(`(async () => { const tab = ${current}; const player = tab.mediaPlayer; await closeWorkAreaItems([tab]); return player.getAttribute('src'); })()`), null);
  // 3) 재생하지 못하는 mp4는 메타 카드(외부 앱으로 열기), mov는 처음부터 바이너리 메타 카드.
  assert.equal(await open('files-f6/broken.mp4'), 'video');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'error'`), 'broken mp4 falls back');
  assert.match(await evaluate(`${current}.host.querySelector('.file-meta-note').textContent`), /재생할 수 없습니다/);
  await shot('fc-media-error');
  fs.writeFileSync(path.join(dir, 'broken.mp4'), Buffer.from(webm, 'base64'));
  await evaluate(`${current}.host.querySelector('.file-meta-card [data-retry-media]').click(); 0`);
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true' && ${current}.mediaPlayer?.videoWidth === 160`), '파일 교체 후 다시 읽기');
  assert.equal(await evaluate(`${current}.mediaPlayer.paused`), true);
  assert.equal(await open('files-f6/clip.mov'), 'binary');

  // 4) CSV 표: 머리 행 고정, 처음 5,000행, 따옴표·여러 줄 칸, 셀은 글자 그대로.
  assert.equal(await open('files-f6/data.csv'), 'table');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true'`), 'csv table');
  const info = await evaluate(`${current}.tableInfo`);
  assert.deepEqual(info, { rows: 5000, columns: 3, delimiter: ',', encoding: 'UTF-8', truncated: true });
  assert.match(await evaluate(`${current}.host.querySelector('.table-count').textContent`), /처음 5,000행만/);
  assert.deepEqual(await evaluate(`[...${current}.host.querySelectorAll('.csv-table thead th')].map(th => th.textContent)`), ['#', '이름', '설명', '값']);
  const detail = `${current}.host.querySelector('.csv-table tbody tr .csv-cell-detail')`;
  assert.equal(await evaluate(`${detail}.querySelector('summary').textContent`), '여러…');
  assert.equal(await evaluate(`${detail}.querySelector('summary').click(); ${detail}.open`), true);
  assert.deepEqual(await evaluate(`[...${current}.host.querySelector('.csv-table tbody tr').cells].map(td => td.querySelector('pre')?.textContent ?? td.textContent)`), ['1', '홍, 길동', '여러\n줄 설명', '1']);
  assert.equal(await evaluate(`${current}.host.querySelectorAll('.csv-table tbody tr').length`), 5000);
  assert.equal(await evaluate(`getComputedStyle(${current}.host.querySelector('.csv-table thead th')).position`), 'sticky');
  // 열 폭 끌기(실제 마우스): 둘째 열을 60px 넓힌다.
  // 앞 시나리오가 연 오른쪽 패널이 칸 위에 겹쳐 있으면 마우스가 표에 닿지 않는다. 닫고 잰다.
  await evaluate('window.closePanelOverlay?.(); 0');
  const [from, width] = await evaluate(`(() => { const th = ${current}.host.querySelectorAll('.csv-table thead th')[2]; const scroll = th.closest('.table-scroll'); scroll.scrollTop = 0; scroll.scrollLeft = Math.max(0, th.offsetLeft + th.offsetWidth - scroll.clientWidth + 100); const r = th.querySelector('.csv-col-resize').getBoundingClientRect(); const box = scroll.getBoundingClientRect(); if (r.right > box.right || r.left < box.left) throw new Error('handle not visible'); return [[r.left + r.width / 2, r.top + r.height / 2], th.getBoundingClientRect().width]; })()`);
  assert.equal(await evaluate(`document.elementFromPoint(${from[0]}, ${from[1]})?.className`), 'csv-col-resize', '손잡이가 다른 것에 가려지지 않는다');
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x: from[0], y: from[1] });
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, x: from[0] + 30, y: from[1] });
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, x: from[0] + 60, y: from[1] });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: from[0] + 60, y: from[1] });
  const widened = await evaluate(`${current}.host.querySelectorAll('.csv-table thead th')[2].getBoundingClientRect().width`);
  assert.ok(Math.abs(widened - (width + 60)) < 3, 'column resized: ' + width + ' → ' + widened);
  await evaluate(`(() => { const s = ${current}.host.querySelector('.table-scroll'); s.scrollLeft = 0; s.scrollTop = 2000; return 0; })()`);
  await shot('fc-csv-table');
  // [원본] 전환과 저장.
  await evaluate(`[...${current}.host.querySelectorAll('.file-view-tools [data-value]')].find(b => b.dataset.value === 'raw').click(); 0`);
  assert.equal(await evaluate(`${current}.host.dataset.tableMode`), 'raw');
  assert.match(await evaluate(`${current}.host.querySelector('.table-raw .source-code').textContent.slice(0, 20)`), /^이름,설명,값/);
  assert.equal(await evaluate(`describeWorkTab(${current}).view.tableMode`), 'raw');
  // CP949 CSV와 TSV.
  assert.equal(await open('files-f6/ko.csv'), 'table');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true'`), 'cp949 csv');
  assert.equal(await evaluate(`${current}.tableInfo.encoding`), 'CP949');
  assert.deepEqual(await evaluate(`[...${current}.host.querySelectorAll('.csv-table thead th')].map(th => th.textContent)`), ['#', '이름', '값']);
  assert.equal(await open('files-f6/tabs.tsv'), 'table');
  await waitFor(() => evaluate(`${current}.host.dataset.loaded === 'true'`), 'tsv');
  assert.deepEqual(await evaluate(`[${current}.tableInfo.delimiter, [...${current}.host.querySelector('.csv-table tbody tr').cells].map(td => td.textContent)]`), ['\t', ['1', '1', '2, 3']]);

  // 5) 바이너리: 메타 카드, 16진수 보기는 접혀 있다가 펼치면 앞 64KB.
  assert.equal(await open('files-f6/report.docx'), 'binary');
  await waitFor(() => evaluate(`!!${current}.host.querySelector('.file-hex')`), 'hex details');
  assert.equal(await evaluate(`${current}.host.querySelector('.file-hex').open`), false);
  assert.match(await evaluate(`${current}.host.querySelector('.file-hex summary').textContent`), /앞 64 KB \/ 전체 80 KB/);
  await evaluate(`${current}.host.querySelector('.file-hex summary').click(); 0`);
  await waitFor(() => evaluate(`${current}.host.querySelector('.file-hex-dump').textContent.length > 0`), 'hex dump');
  const dump = await evaluate(`${current}.host.querySelector('.file-hex-dump').textContent.split('\\n')`);
  assert.equal(dump.length, 4096);
  assert.ok(dump[0].startsWith('00000000  50 4b 03 04'), dump[0]);
  await shot('fc-binary-hex');

  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => (tab.fileView?.path ?? tab.sourceFile?.path ?? '').startsWith('files-f6/'))).then(() => 0)`);
  fs.rmSync(dir, { recursive: true, force: true });
};
