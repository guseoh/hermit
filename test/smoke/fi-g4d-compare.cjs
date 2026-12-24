// G4d+D3(#39): 비교 대상 선택 상자(미커밋·기준 대비·세션 기준점·커밋 비교), 범위마다 검토 표시, diff 탭이 비교 대상을 저장,
// F9 바이너리 보기가 고른 비교 쌍을 따름, 레인 B용 compareWith 진입점, 터미널 줄 메뉴의 '이 실행의 변경 보기'(D3)와 공유 checkout 경고.
const zlib = require('node:zlib');

function makePng(width, height, shade) {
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
    for (let x = 0; x < width; x++) row.set([shade, Math.round(255 * x / width), Math.round(255 * y / height), 255], 1 + x * 4);
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = async ({ ui, evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 'g4d-repo');
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', '-c', 'core.autocrlf=false', ...args], { stdio: 'pipe' }).toString().trim();
  const write = (name, data) => fs.writeFileSync(path.join(repo, name), data);
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('app.js', 'const a = 1;\nconst b = 2;\n');
  write('logo.png', makePng(32, 24, 200));
  write('notes.txt', 'base\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const mainSha = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'feature');
  write('app.js', 'const a = 1;\nconst b = 3;\n');
  write('logo.png', makePng(32, 24, 40));
  git('commit', '-q', '-am', 'feature');
  const featureSha = git('rev-parse', 'HEAD');
  write('notes.txt', 'before run\n'); // 세션 기준점 전 변경

  const json = JSON.stringify;
  const id = await evaluate(`openWorkspace(${json(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${json(id)})?.prompt`), 'shell ready', 30000);
  await evaluate(`(() => { localStorage.setItem('hermit-changes-tree-v1', 'list'); const p = panes.get(${json(id)}); activateWorkAreaTab(p.tab); focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); window.hermitReviewScope.setScope('uncommitted'); openReview('changes'); return true; })()`);
  await waitFor(() => evaluate(`reviewCwd() === ${json(repo)}`), 'review cwd');

  // 1) 선택 상자: 네 가지 비교 대상, 커밋 비교 입력은 그 범위에서만 보인다.
  assert.equal(await evaluate(`byId('review-scope').tagName`), 'SELECT');
  assert.deepEqual(await evaluate(`[...byId('review-scope').options].map(option => option.value + ':' + option.textContent)`),
    ['uncommitted:미커밋', 'branch:기준 대비', 'session:세션 기준점', 'compare:커밋 비교']);
  assert.equal(await evaluate(`byId('review-scope').value`), 'uncommitted');
  assert.equal(await evaluate(`document.querySelector('.review-compare').hidden`), true);

  // 2) D3: 세션 기준점을 남기고(에이전트 시작과 같은 체크포인트) 그 뒤에 파일을 바꾼다. 터미널 줄 메뉴 → '이 실행의 변경 보기'.
  await evaluate(`(async () => { const p = panes.get(${json(id)}); const snap = await api.checkpointCreate(${json(repo)}, p.id, '세션 시작'); p.baselineCheckpoint = { taskId: p.id, ref: snap.ref, commit: snap.commit }; p.agentName = 'claude'; return snap.ref; })()`);
  write('app.js', 'const a = 1;\nconst b = 4;\n');
  write('added.txt', 'from the run\n');
  const menuItem = `([...document.querySelectorAll('[popover] [role=menuitem]')].find(item => item.textContent === '이 실행의 변경 보기'))`;
  // 실행 줄(E1) ⋯ 메뉴에도 같은 항목이 있다. 새 화면에는 실행 줄이 없고 아래의 왼쪽 줄 메뉴 한 곳에 둔다.
  if (!ui.next) {
  const strip = `document.querySelector('.agent-strip[data-pane-id="' + ${json(id)} + '"]')`;
  const stripEnabled = await evaluate('window.hermitAgentStrip.isEnabled()');
  await evaluate('window.hermitAgentStrip.setEnabled(true); 0');
  await evaluate(`(() => { const p = panes.get(${json(id)}); p.agentState = 'started'; window.hermitAgentStrip.syncPane(p); return 0; })()`);
  await waitFor(() => evaluate(`!!${strip} && !${strip}.hidden`), 'agent strip shown', 15000);
  await evaluate(`${strip}.querySelector('.agent-strip-more').click(); 0`);
  await waitFor(() => evaluate(`!!${menuItem}`), 'run strip menu item');
  await evaluate(`window.hermitAgentStrip.setEnabled(${stripEnabled}); 0`);
  await evaluate(`document.querySelector('[popover]:popover-open')?.hidePopover(); 0`);
  }
  await ui.showAll();
  const terminalRow = `([...document.querySelectorAll('${ui.list} [data-terminal-row]')].find(row => [${json(id)}, panes.get(${json(id)}).tab?.id].includes(row.dataset.terminalRow)))`;
  await waitFor(() => evaluate(`!!${terminalRow}`), 'terminal row');
  await evaluate(`(() => { const row = ${terminalRow}; const rect = row.getBoundingClientRect(); row.querySelector('${ui.main}, button')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 20, clientY: rect.top + 10 })) || row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 20, clientY: rect.top + 10 })); return 0; })()`);
  await waitFor(() => evaluate(`!!${menuItem}`), 'run changes menu item');
  await shot('fi-g4d-menu');
  await evaluate(`${menuItem}.click(); 0`);
  await waitFor(() => evaluate(`window.hermitReviewScope.scope() === 'session' && window.hermitReviewScope.result()?.scope === 'session'`), 'session scope', 20000);
  await waitFor(() => evaluate(`byId('changes-list').querySelector('.review-scope-heading')?.textContent === '세션 기준점 이후 2'`), 'session list', 20000);
  assert.equal(await evaluate(`window.hermitReviewPin.pinnedId()`), id, '그 패인을 검토 대상으로 고정');
  assert.deepEqual(await evaluate(`[...byId('changes-list').querySelectorAll('.change-file')].map(row => row.dataset.file).sort()`), ['added.txt', 'app.js'], '기준점 전 notes.txt 변경은 빠진다');
  assert.match(await evaluate(`byId('review-scope-info').textContent`), /^세션 기준점 [0-9a-f]{8}/);
  assert.equal(await evaluate(`byId('review-scope').value`), 'session');
  assert.equal(await evaluate(`!!byId('review-scope-info').querySelector('.review-scope-warn')`), false, '다른 실행이 없으면 경고 없음');

  // 같은 폴더에 다른 에이전트 실행이 있으면 섞일 수 있다고 알린다.
  const other = await evaluate(`openWorkspace(${json(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${json(other)})?.prompt`), 'second shell', 30000);
  await evaluate(`(() => { panes.get(${json(other)}).agentName = 'codex'; window.hermitReviewScope.setScope('session', true); return 0; })()`);
  await waitFor(() => evaluate(`byId('review-scope-info').querySelector('.review-scope-warn')?.textContent === '다른 실행의 변경이 섞일 수 있음'`), 'shared checkout warning', 20000);

  // 3) 세션 범위에서 검토 표시 → 미커밋 범위에서는 따로 센다.
  await evaluate(`byId('changes-list').querySelector('.change-file[data-file="app.js"]').closest('.change-row').querySelector('.review-mark').click(); 0`);
  await waitFor(() => evaluate(`byId('changes-list').querySelector('.change-file[data-file="app.js"]').closest('.change-row').dataset.review === 'reviewed'`), 'marked in session');
  assert.equal(await evaluate(`byId('review-progress').textContent`), '검토 1/2');
  await shot('fi-g4d-session');

  // 세션 범위의 diff 탭: 범위 이름과 기준점을 머리에 보이고, 기준점 → 작업 트리 diff.
  await evaluate(`byId('changes-list').querySelector('.change-file[data-file="app.js"]').click(); 0`);
  const tabOf = (name, predicate = 'true') => `(orderedAreaTabs(workAreaFor()).find(tab => tab.diffEntry?.name === ${json(name)} && tab.diffEntry.kind === 'base' && (${predicate})))`;
  await waitFor(() => evaluate(`!!${tabOf('app.js')}?.host.querySelector('.diff-line.add')`), 'session diff', 15000);
  assert.match(await evaluate(`${tabOf('app.js')}.host.querySelector('.diff-kind').textContent`), /^세션 기준점 [0-9a-f]{8}$/);
  assert.ok(await evaluate(`[...${tabOf('app.js')}.host.querySelectorAll('.diff-line.add .diff-code')].some(node => node.textContent === 'const b = 4;')`));
  assert.ok(await evaluate(`[...${tabOf('app.js')}.host.querySelectorAll('.diff-line.remove .diff-code, .diff-line.del .diff-code')].some(node => node.textContent === 'const b = 3;')`), '기준점(feature 커밋 + 그 전 변경) 쪽 줄');

  await evaluate(`window.hermitReviewScope.setScope('uncommitted'); 0`);
  await waitFor(() => evaluate(`!!byId('changes-list').querySelector('.change-file[data-file="app.js"]')?.closest('.change-row')?.dataset.review`), 'uncommitted marks', 20000);
  assert.equal(await evaluate(`byId('changes-list').querySelector('.change-file[data-file="app.js"]').closest('.change-row').dataset.review`), 'todo', '범위가 다르면 따로');

  // 4) 레인 B 진입점: compareWith({ kind: 'commit', from, to }). 입력칸이 채워지고 두 커밋 사이만 본다.
  assert.equal(await evaluate(`window.hermitReviewScope.compareWith({ kind: 'commit', from: 'main', to: 'feature', cwd: ${json(path.join(profile, 'no-such-repo'))} })`), false, '열린 패인이 없는 저장소는 false(부른 쪽이 대신 보여 줌)');
  assert.equal(await evaluate(`window.hermitReviewScope.compareWith({ kind: 'commit', from: 'main', to: 'feature', cwd: ${json(repo)} })`), true);
  await waitFor(() => evaluate(`byId('changes-list').querySelector('.review-scope-heading')?.textContent === 'main..feature 2'`), 'compare list', 20000);
  assert.equal(await evaluate(`byId('review-scope').value`), 'compare');
  assert.deepEqual(await evaluate(`[document.querySelector('.review-compare').hidden, document.querySelector('.review-compare-from').value, document.querySelector('.review-compare-to').value]`), [false, 'main', 'feature']);
  assert.equal(await evaluate(`byId('review-scope-info').textContent.startsWith('main..feature' + ${json(mainSha.slice(0, 8))} + ' → ' + ${json(featureSha.slice(0, 8))})`), true);
  assert.deepEqual(await evaluate(`[...byId('changes-list').querySelectorAll('.change-file')].map(row => row.dataset.file).sort()`), ['app.js', 'logo.png'], '작업 트리 변경(added.txt·notes.txt)은 빠진다');
  await shot('fi-g4d-compare');

  // diff 탭은 비교 끝 커밋(target)을 저장하고 그 커밋까지만 보인다.
  await evaluate(`byId('changes-list').querySelector('.change-file[data-file="app.js"]').click(); 0`);
  const compareTab = tabOf('app.js', `tab.diffEntry.target === ${json(featureSha)}`);
  await waitFor(() => evaluate(`!!${compareTab}?.host.querySelector('.diff-line.add')`), 'compare diff', 15000);
  assert.equal(await evaluate(`${compareTab}.host.querySelector('.diff-kind').textContent`), 'main..feature ' + mainSha.slice(0, 8) + '..' + featureSha.slice(0, 8));
  assert.ok(await evaluate(`[...${compareTab}.host.querySelectorAll('.diff-line.add .diff-code')].some(node => node.textContent === 'const b = 3;')`), '작업 트리의 b = 4가 아니라 feature의 b = 3');
  assert.deepEqual(await evaluate(`(() => { const saved = describeWorkTab(${compareTab}); return [saved.type, saved.base, saved.target, saved.scopeLabel]; })()`), ['diff', mainSha, featureSha, 'main..feature']);

  // F9: 바이너리도 고른 비교 쌍(main 커밋 ↔ feature 커밋)을 따른다.
  await evaluate(`byId('changes-list').querySelector('.change-file[data-file="logo.png"]').click(); 0`);
  const logo = tabOf('logo.png', `tab.diffEntry.target === ${json(featureSha)}`);
  await waitFor(() => evaluate(`${logo}?.host.querySelector('.diff-tab-body')?.dataset.loaded === 'true'`), 'binary compare loaded', 20000);
  assert.deepEqual(await evaluate(`[...${logo}.host.querySelectorAll('.bdiff-figure figcaption')].map(node => node.textContent)`), ['이전 · ' + mainSha.slice(0, 8), '현재 · ' + featureSha.slice(0, 8)]);
  assert.equal(await evaluate(`[...${logo}.host.querySelectorAll('.bdiff-figure img')].every(img => img.complete && img.naturalWidth === 32)`), true);
  await shot('fi-g4d-binary');

  // 5) 직접 입력: 허용 목록 밖 참조(HEAD^)는 거부, 끝을 비우면 작업 트리.
  await evaluate(`(() => { document.querySelector('.review-compare-from').value = 'HEAD^'; document.querySelector('.review-compare-to').value = ''; document.querySelector('.review-compare').requestSubmit(); return 0; })()`);
  await waitFor(() => evaluate(`byId('review-scope-info').dataset.error === 'true'`), 'rejected ref', 15000);
  assert.match(await evaluate(`byId('review-scope-info').textContent`), /찾지 못했습니다/);
  await evaluate(`(() => { document.querySelector('.review-compare-from').value = ${json(mainSha.slice(0, 10))}; document.querySelector('.review-compare').requestSubmit(); return 0; })()`);
  await waitFor(() => evaluate(`byId('changes-list').querySelector('.review-scope-heading')?.textContent === ${json(mainSha.slice(0, 10) + '..worktree 4')}`), 'compare to worktree', 20000);

  // 정리: 범위를 미커밋으로, 고정 해제, 탭 닫기.
  await evaluate(`(() => { window.hermitReviewScope.setScope('uncommitted'); window.hermitReviewPin.unpin(); return 0; })()`);
  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => tab.diffEntry?.cwd === ${json(repo)} || tab.panes?.some?.(pane => [${json(id)}, ${json(other)}].includes(pane.id)))).then(() => 0)`);
};
