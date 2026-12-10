// F1+F2(고도화 #28): 파일 종류 판정과 라우터, files-read-bytes·git-blob, CSP.
// - 모든 진입점이 openFileTab을 거친다: 텍스트·Markdown은 소스 탭, 그 밖은 파일 보기 탭(종류 아이콘, 메타 카드).
// - 확장자는 텍스트인데 바이너리면 소스 탭 대신 파일 보기. 작업 폴더 밖과 링크로 빠져나가는 경로는 거절.
// - git-blob은 ref 허용 목록만. 파일 보기 탭은 저장·복원된다(type 'file'). CSP에 media-src·worker-src가 있다.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const root = fixtures[0].cwd;
  const dir = path.join(root, 'files-f1');
  fs.mkdirSync(dir, { recursive: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(dir, 'shot.png'), png);
  fs.writeFileSync(path.join(dir, 'report.docx'), Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('word/document.xml'), Buffer.alloc(200, 0)]));
  fs.writeFileSync(path.join(dir, 'notes.txt'), '첫 줄\n둘째 줄\n');
  fs.writeFileSync(path.join(dir, 'blob.txt'), Buffer.from([0x68, 0x69, 0, 0x01, 0x02]));
  const outside = fs.mkdtempSync(path.join(path.dirname(root), 'hermit-f1-outside-'));
  fs.writeFileSync(path.join(outside, 'secret.png'), png);
  try { fs.symlinkSync(outside, path.join(dir, 'escape'), 'junction'); } catch {}
  const rootJson = JSON.stringify(root);
  const current = 'workAreaFor().current';
  const open = (rel, options = '{}') => evaluate(`openFileTab(${rootJson}, ${JSON.stringify(rel)}, ${options}).then(tab => [tab.fileView?.kind ?? null, !!tab.sourceFile, tab.icon])`);

  // 1) CSP: media-src와 worker-src만 더했다(wasm-unsafe-eval·unsafe-eval 없음).
  const csp = await evaluate(`document.querySelector('meta[http-equiv="Content-Security-Policy"]').content`);
  assert.match(csp, /media-src 'self' blob:/);
  assert.match(csp, /worker-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/);

  // 2) 라우팅: 텍스트는 소스 탭, png는 이미지 보기, docx는 바이너리(메타 카드, magic이 Word 문서).
  assert.deepEqual(await open('files-f1/notes.txt'), [null, true, 'files']);
  assert.deepEqual(await open('files-f1/shot.png'), ['image', false, 'image']);
  assert.equal(await evaluate(`${current}.host.classList.contains('file-view') && ${current}.host.dataset.kind`), 'image');
  assert.deepEqual(await open('files-f1/report.docx'), ['binary', false, 'file']);
  await waitFor(() => evaluate(`!!${current}.host.querySelector('.file-meta-card')`), 'binary meta card');
  const meta = await evaluate(`[...${current}.host.querySelectorAll('.file-meta-rows dt, .file-meta-rows dd')].map(n => n.textContent)`);
  assert.ok(meta.includes('크기') && meta.some(text => text.startsWith('Word 문서(ZIP)')), JSON.stringify(meta));
  assert.deepEqual(await evaluate(`[...${current}.host.querySelectorAll('.file-meta-actions button')].map(b => b.textContent)`), ['외부 앱으로 열기', '탐색기에서 보기']);
  await shot('fa-binary-meta');
  // 확장자는 텍스트인데 NUL이 있으면 소스 탭 대신 바이너리 보기.
  assert.deepEqual(await open('files-f1/blob.txt'), ['binary', false, 'file']);
  // 같은 파일을 다시 열면 같은 탭.
  const before = await evaluate('workAreaFor().tabs.size');
  await open('files-f1/report.docx');
  assert.equal(await evaluate('workAreaFor().tabs.size'), before);

  // 3) 경계: 밖, .git, 링크로 빠져나가기는 main이 거절한다. 실행 파일은 외부 앱으로 열지 않는다.
  const rejects = expr => evaluate(`${expr}.then(() => 'ok', error => String(error.message))`);
  assert.match(await rejects(`api.filesReadBytes(${rootJson}, '../outside.png')`), /작업 폴더 밖/);
  assert.match(await rejects(`api.filesReadBytes(${rootJson}, '.git/config')`), /\.git/);
  if (fs.existsSync(path.join(dir, 'escape'))) assert.match(await rejects(`api.filesReadBytes(${rootJson}, 'files-f1/escape/secret.png')`), /작업 폴더 밖/);
  fs.writeFileSync(path.join(dir, 'tool.cmd'), 'echo hi');
  assert.match(await rejects(`api.filesOpenDefault(${rootJson}, 'files-f1/tool.cmd')`), /외부 앱으로 열지 않습니다/);

  // 4) git-blob: ref 허용 목록과 바이트(9의 본 흐름이 fixtures[1]에 calc.js 커밋을 만들었다).
  const repo = JSON.stringify(fixtures[1].cwd);
  const blob = await evaluate(`api.gitBlob(${repo}, 'HEAD', 'calc.js').then(r => [r.kind, r.size > 0, r.bytes instanceof Uint8Array, r.ref])`);
  assert.deepEqual(blob, ['text', true, true, 'HEAD']);
  assert.match(await rejects(`api.gitBlob(${repo}, 'HEAD~1', 'calc.js')`), /허용되지 않은 Git 참조/);
  assert.match(await rejects(`api.gitBlob(${repo}, '--output=x', 'calc.js')`), /허용되지 않은 Git 참조/);
  assert.match(await rejects(`api.gitBlob(${repo}, 'HEAD', '../calc.js')`), /허용되지 않은 파일 경로/);
  // ref로 연 파일은 파일 보기로 열고 제목에 ref가 붙는다.
  assert.deepEqual(await evaluate(`openFileTab(${repo}, 'calc.js', { ref: 'HEAD' }).then(tab => [tab.fileView.ref, tab.name])`), ['HEAD', 'calc.js @ HEAD']);
  await evaluate(`closeWorkAreaItems([${current}]).then(() => 0)`);

  // 5) 저장·복원 형식: type 'file'에 경로·종류가 남고, 복원 함수가 같은 보기로 연다.
  await open('files-f1/shot.png');
  assert.deepEqual(await evaluate(`(({ type, root, path, kind }) => ({ type, root, path, kind }))(describeWorkTab(${current}))`), { type: 'file', root, path: 'files-f1/shot.png', kind: 'image' });
  assert.equal(await evaluate(`(async () => { const entry = describeWorkTab(${current}); await closeWorkAreaItems([${current}]); const tab = await restoreContentTab(entry, workAreaFor()); return tab.fileView.kind === 'image' && tab.host.dataset.kind; })()`), 'image');
  await shot('fa-image-routed');
  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => (tab.fileView?.path ?? tab.sourceFile?.path ?? '').startsWith('files-f1/'))).then(() => 0)`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
};
