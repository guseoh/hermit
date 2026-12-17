// G4b(#37): 변경 목록 폴더 트리(접기·합친 폴더), 상태 필터, 경로 검색, 다시 그려도 유지, diff 탭 Alt+Shift+↓/↑ 파일 이동(실제 키).
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile, command }) => {
  const { execFileSync } = require('node:child_process');
  const repo = path.join(profile, 'g4b-repo');
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { stdio: 'pipe' }).toString().trim();
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  for (const name of ['src/views/a.mjs', 'src/views/b.mjs', 'src/core/c.mjs', 'README.md', 'deep/one/two/file.txt', 'old.txt']) write(name, name + ' one\nshared body line\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  for (const name of ['src/views/a.mjs', 'src/views/b.mjs', 'README.md', 'deep/one/two/file.txt']) write(name, name + ' two\nshared body line\n');
  fs.rmSync(path.join(repo, 'src/core/c.mjs'));
  write('docs/guide.md', 'new guide\n');
  git('mv', 'old.txt', 'renamed.txt');

  await evaluate("localStorage.setItem('hermit-changes-tree-v1', 'list'); localStorage.setItem('hermit-changes-status-v1', 'all'); 0");
  const id = await evaluate(`openWorkspace(${JSON.stringify(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.prompt`), 'shell ready', 30000);
  await evaluate(`(() => { const p = panes.get(${JSON.stringify(id)}); activateWorkAreaTab(p.tab); focusWorkspacePanel(p.tab.workArea.panel); selectPane(p, true); window.hermitReviewScope.setScope('uncommitted'); openReview('changes'); return true; })()`);
  await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(repo)}`), 'review cwd');
  await waitFor(async () => { await evaluate('refreshGit(); 0'); return evaluate(`byId('changes-list').querySelectorAll('.change-row').length === 7`); }, 'seven change rows', 20000);
  const visible = () => evaluate(`[...byId('changes-list').querySelectorAll('.change-tree-folder:not([hidden]), .change-row')].filter(node => node.offsetParent !== null)
    .map(node => node.classList.contains('change-tree-folder') ? 'D' + node.style.getPropertyValue('--depth') + ':' + node.textContent : node.querySelector('.change-file').dataset.file)`);
  const listOrder = await visible();
  assert.equal(await evaluate("byId('changes-list').querySelectorAll('.change-tree-folder').length"), 0, '기본은 목록');

  // 1) 트리: 묶음(스테이징됨·작업 트리·새 파일)마다 폴더가 생기고, 한 갈래 폴더는 합친다. 폴더 경로 글자는 숨긴다.
  await evaluate(`document.querySelector('[data-changes-mode=tree]').click(); 0`);
  assert.deepEqual(await visible(), ['renamed.txt', 'D0:deep/one/two', 'deep/one/two/file.txt', 'D0:src', 'D1:core', 'src/core/c.mjs', 'D1:views', 'src/views/a.mjs', 'src/views/b.mjs', 'README.md', 'D0:docs', 'docs/guide.md']);
  assert.equal(await evaluate(`getComputedStyle(byId('changes-list').querySelector('.change-row .change-folder')).display`), 'none');
  await shot('ff-g4b-tree');

  // 2) 폴더 접기: src를 접으면 그 아래 폴더·파일이 숨고, 다시 펴면 돌아온다.
  await evaluate(`byId('changes-list').querySelector('.change-tree-folder[data-path="src"]').click(); 0`);
  assert.deepEqual(await visible(), ['renamed.txt', 'D0:deep/one/two', 'deep/one/two/file.txt', 'D0:src', 'README.md', 'D0:docs', 'docs/guide.md']);
  assert.equal(await evaluate(`byId('changes-list').querySelector('.change-tree-folder[data-path="src"]').getAttribute('aria-expanded')`), 'false');

  // 3) 목록을 다시 그려도(새로고침) 트리와 접힘이 유지된다.
  await evaluate('lastSnapshot = undefined; refreshGit(true); 0');
  await waitFor(async () => (await visible()).join() === 'renamed.txt,D0:deep/one/two,deep/one/two/file.txt,D0:src,README.md,D0:docs,docs/guide.md', 'tree kept after re-render', 15000);
  await evaluate(`byId('changes-list').querySelector('.change-tree-folder[data-path="src"]').click(); 0`);

  // 4) 상태 필터(트리는 보이는 파일로만 다시 짜므로 한 갈래 폴더가 합쳐진다): 삭제(D)만, 추가(A: 새 파일 포함)만, 이름 변경(R)만. 개수는 n/전체.
  const filter = async value => evaluate(`(() => { const select = document.querySelector('.changes-status-filter'); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change')); return document.querySelector('.changes-filter-count').textContent; })()`);
  assert.equal(await filter('D'), '1/7');
  assert.deepEqual(await visible(), ['D0:src/core', 'src/core/c.mjs']);
  assert.equal(await filter('A'), '1/7');
  assert.deepEqual(await visible(), ['D0:docs', 'docs/guide.md']);
  assert.equal(await filter('R'), '1/7');
  assert.deepEqual(await visible(), ['renamed.txt']);
  await filter('U');
  assert.equal(await evaluate("byId('changes-list').querySelector('.changes-filter-empty')?.textContent"), '필터에 맞는 파일이 없습니다.');
  assert.equal(await filter('all'), '');

  // 5) 경로 검색: 낱말마다 맞아야 한다. Esc로 지운다.
  await evaluate(`(() => { const input = document.querySelector('.changes-search'); input.value = 'views B'; input.dispatchEvent(new Event('input')); return 0; })()`);
  assert.deepEqual(await visible(), ['D0:src/views', 'src/views/b.mjs']);
  assert.equal(await evaluate("document.querySelector('.changes-filter-count').textContent"), '1/7');
  await shot('ff-g4b-search');
  await evaluate(`(() => { const input = document.querySelector('.changes-search'); input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return input.value; })()`);
  assert.equal((await visible()).length, 12);

  // 6) 다시 목록으로: 폴더 행이 사라지고 원래 순서로 돌아온다.
  await evaluate(`document.querySelector('[data-changes-mode=list]').click(); 0`);
  assert.deepEqual(await visible(), listOrder);
  await evaluate(`document.querySelector('[data-changes-mode=tree]').click(); 0`);

  // 7) diff 탭에서 Alt+Shift+↓/↑(실제 키): 트리에 보이는 순서대로 다음·이전 파일 diff로, 끝에서는 그대로.
  const activeDiff = () => evaluate(`(() => { const tab = orderedAreaTabs(workAreaFor()).find(item => item.diffEntry && item.host.offsetParent !== null); return tab?.diffEntry.name ?? null; })()`);
  // diff 탭을 열면 목록을 다시 그리는 짧은 틈이 있어, 목록이 다 찬 뒤에 키를 보낸다.
  const press = async key => {
    await waitFor(() => evaluate("byId('changes-list').querySelectorAll('.change-row').length === 7 && !!byId('changes-list').querySelector('.change-tree-folder')"), 'list ready before key', 15000);
    const code = key === 'ArrowDown' ? 40 : 38;
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, modifiers: 9, windowsVirtualKeyCode: code });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, modifiers: 9, windowsVirtualKeyCode: code });
  };
  await evaluate(`byId('changes-list').querySelector('.change-file[data-file="src/views/a.mjs"]').click(); 0`);
  await waitFor(async () => (await activeDiff()) === 'src/views/a.mjs', 'a.mjs diff open', 15000);
  await evaluate(`orderedAreaTabs(workAreaFor()).find(item => item.diffEntry?.name === 'src/views/a.mjs').host.querySelector('.diff-tab-body').focus(); 0`);
  await press('ArrowDown');
  await waitFor(async () => (await activeDiff()) === 'src/views/b.mjs', 'next file b.mjs', 10000);
  // 포커스는 탭이 보이게 된 다음 프레임에 옮겨진다(diff-tabs.mjs focusBody).
  await waitFor(() => evaluate("document.activeElement?.classList.contains('diff-tab-body')"), '옮겨 간 탭 본문에 포커스', 3000);
  await press('ArrowDown');
  await waitFor(async () => (await activeDiff()) === 'README.md', 'next file README.md', 10000);
  await press('ArrowUp');
  await waitFor(async () => (await activeDiff()) === 'src/views/b.mjs', 'previous file b.mjs', 10000);
  await waitFor(() => evaluate("document.activeElement?.classList.contains('diff-tab-body') && document.activeElement.closest('.diff-tab').offsetParent !== null"), '옮겨 간 탭 본문에 포커스(뒤로)', 3000);
  assert.equal(await evaluate("byId('changes-list').querySelector('.change-file[aria-current=true]')?.dataset.file"), 'src/views/b.mjs', '목록의 현재 행도 따라간다');
  await shot('ff-g4b-next-file');
  await evaluate(`byId('changes-list').querySelector('.change-file[data-file="docs/guide.md"]').click(); 0`);
  await waitFor(async () => (await activeDiff()) === 'docs/guide.md', 'guide diff open', 15000);
  await evaluate(`orderedAreaTabs(workAreaFor()).find(item => item.diffEntry?.name === 'docs/guide.md').host.querySelector('.diff-tab-body').focus(); 0`);
  await press('ArrowDown');
  assert.equal(await activeDiff(), 'docs/guide.md', '마지막 파일에서는 그대로');
  // 설정의 단축키 표에 들어 있다.
  assert.ok(await evaluate("terminalKeyNotes.some(([keys, text]) => keys.includes('Alt+Shift+↓') && text.includes('다음·이전 파일'))"));

  await evaluate("localStorage.setItem('hermit-changes-tree-v1', 'list'); 0");
  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => tab.diffEntry?.cwd === ${JSON.stringify(repo)} || tab.panes?.some?.(pane => pane.id === ${JSON.stringify(id)}))).then(() => 0)`);
};
