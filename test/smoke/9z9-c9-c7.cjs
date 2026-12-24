// C9 Markdown 미리보기와 C7 새 셸·설정 찾기(고도화 #22).
// - .md 소스 탭은 미리보기가 기본이고 [미리보기 | 원본]으로 바꾼다. 경로:줄로 열면 원본의 그 줄. 저장·복원에 보기 방식이 남는다.
// - 미리보기의 상대 링크는 앱 안에서 열고, 작업 폴더 밖 링크·이미지는 열지 않는다. 이미지는 blob URL로 띄우고 탭을 닫으면 해제한다.
// - + 툴팁과 새 탭 메뉴 첫 줄에 다음 Ctrl+T가 열 프로필·폴더. 셸 목록의 [셸 다시 찾기], WSL 배포판 하위 메뉴. 설정 검색 동의어.
module.exports = async ({ ui, evaluate, waitFor, sleep, shot, assert, fs, path, fixtures }) => {
  const root = fixtures[0].cwd;
  const dir = path.join(root, 'md-c9');
  fs.mkdirSync(path.join(dir, 'img'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), [
    '# 안내 문서', '', '[다른 문서](other.md) · [밖](../../outside.md) · [설치로](#설치) · [웹](https://example.com)', '',
    '![점](img/dot.png)', '', '![밖 그림](../../x.png)', '', '| 칸 | 값 |', '|---|---|', '| a | 1 |', '', '## 설치', '', '본문 줄'
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'other.md'), '# 다른 문서\n\n내용\n');
  fs.writeFileSync(path.join(dir, 'img', 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const rootJson = JSON.stringify(root);
  const current = 'workAreaFor().current';

  // 1) 미리보기가 기본: 원본은 숨고, 표·제목이 그려지고, 작업 폴더 안 이미지는 blob URL로 뜬다.
  await evaluate(`openSourceTab(${rootJson}, 'md-c9/README.md').then(() => 0)`);
  await waitFor(() => evaluate(`${current}?.sourceFile?.path === 'md-c9/README.md'`), 'readme tab');
  const doc = `${current}.host`;
  assert.equal(await evaluate(`${doc}.dataset.sourceMode`), 'preview');
  assert.equal(await evaluate(`${doc}.querySelector('.source-scroll').hidden && !${doc}.querySelector('.source-preview').hidden`), true);
  assert.deepEqual(await evaluate(`[...${doc}.querySelectorAll('.source-mode button')].map(b => b.textContent + ':' + b.getAttribute('aria-pressed'))`), ['미리보기:true', '원본:false']);
  assert.equal(await evaluate(`${doc}.querySelector('.source-preview h1')?.textContent`), '안내 문서');
  assert.equal(await evaluate(`!!${doc}.querySelector('.source-preview table')`), true);
  await waitFor(() => evaluate(`${doc}.querySelector('.source-preview img.md-image-img')?.naturalWidth === 1`), 'local image loads');
  assert.match(await evaluate(`${doc}.querySelector('.source-preview img.md-image-img').src`), /^blob:/);
  assert.equal(await evaluate(`${doc}.querySelector('.source-preview .md-image[data-blocked=true]')?.title.includes('작업 폴더 밖')`), true, '밖 이미지는 읽지 않는다');
  await shot('9z9-md-preview');

  // 2) 링크: 밖은 열지 않고, 상대 링크는 앱 안의 소스 탭으로 연다. '#제목'은 같은 문서 안에서 움직인다.
  const tabCount = () => evaluate('workAreaFor().tabs.length');
  const before = await tabCount();
  await evaluate(`[...${doc}.querySelectorAll('.source-preview a.md-local-link')].find(a => a.textContent === '밖').click(); 0`);
  await sleep(200);
  assert.equal(await tabCount(), before, '밖 링크는 탭을 열지 않는다');
  await evaluate(`[...${doc}.querySelectorAll('.source-preview a.md-local-link')].find(a => a.textContent === '설치로').click(); 0`);
  await sleep(100);
  assert.equal(await tabCount(), before);
  const readmeTab = await evaluate(`(() => { window.__c9Readme = ${current}; return 0; })()`);
  void readmeTab;
  await evaluate(`[...${doc}.querySelectorAll('.source-preview a.md-local-link')].find(a => a.textContent === '다른 문서').click(); 0`);
  await waitFor(() => evaluate(`${current}?.sourceFile?.path === 'md-c9/other.md'`), 'relative link opens other.md');
  assert.equal(await evaluate(`${current}.host.dataset.sourceMode`), 'preview');

  // 3) 원본으로 바꾸고, 경로:줄로 다시 열면 원본의 그 줄. 저장 값에 보기 방식이 남는다.
  await evaluate(`activateWorkAreaTab(__c9Readme); [...__c9Readme.host.querySelectorAll('.source-mode button')].find(b => b.textContent === '원본').click(); 0`);
  assert.equal(await evaluate(`__c9Readme.host.dataset.sourceMode === 'raw' && !__c9Readme.host.querySelector('.source-scroll').hidden && __c9Readme.host.querySelector('.source-preview').hidden`), true);
  assert.equal(await evaluate(`describeWorkTab(__c9Readme).mode`), 'raw');
  await evaluate(`[...__c9Readme.host.querySelectorAll('.source-mode button')].find(b => b.textContent === '미리보기').click(); 0`);
  await evaluate(`openSourceTab(${rootJson}, 'md-c9/README.md', 13).then(() => 0)`);
  assert.deepEqual(await evaluate(`[__c9Readme.host.dataset.sourceMode, __c9Readme.sourceLine]`), ['raw', 13], '경로:줄은 원본의 그 줄');
  // 4) 탭을 닫으면 이미지 blob URL을 해제한다.
  const revoked = await evaluate(`(async () => {
    const src = __c9Readme.host.querySelector('.source-preview img.md-image-img').src;
    const seen = [];
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = url => { seen.push(url); original.call(URL, url); };
    try { await closeWorkAreaItems([__c9Readme]); } finally { URL.revokeObjectURL = original; }
    return seen.includes(src);
  })()`);
  assert.equal(revoked, true, '닫으면 blob URL 해제');
  // 새로 경로:줄로 연 Markdown은 처음부터 원본.
  await evaluate(`openSourceTab(${rootJson}, 'md-c9/README.md', 3).then(() => 0)`);
  await waitFor(() => evaluate(`${current}?.sourceFile?.path === 'md-c9/README.md'`), 'readme reopened');
  assert.equal(await evaluate(`${current}.host.dataset.sourceMode`), 'raw');
  await evaluate(`closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(tab => tab.sourceFile?.path?.startsWith('md-c9/'))).then(() => 0)`);

  // 5) C7: + 툴팁과 새 탭 메뉴 첫 줄 = 다음 Ctrl+T가 열 프로필·폴더.
  const hint = await evaluate('newTerminalHint(workAreaFor())');
  assert.match(hint.text, /^새 터미널: .+ · .+/);
  const addTitle = await evaluate(`(() => { const add = workAreaFor().strip.parentElement.querySelector('.pane-add') ?? document.querySelector('.pane-add'); add.dispatchEvent(new PointerEvent('pointerenter')); return add.title; })()`);
  assert.ok(addTitle.startsWith(hint.text + ' (Ctrl+T)'), addTitle);
  if (ui.next) {
    // 새 화면의 '새 탭' 창: 열 폴더가 보이고, 셸을 다시 찾아도 창이 남고, 접힌 셸도 찾기로 나온다.
    const dialog = `document.getElementById('start-dialog')`;
    const rowsNow = `[...${dialog}.querySelectorAll('.sd-row[data-id^="shell:"]')].map(node => node.querySelector('.sd-name').textContent)`;
    await evaluate(`openNewTabMenu(document.querySelector('.pane-add-more'), focusedPanel); 0`);
    assert.equal(await evaluate(`${dialog}.open && ${dialog}.querySelector('.sd-place').title.toLowerCase() === (areaFolder(workAreaFor()) ?? workFolder() ?? '').toLowerCase()`), true, '열 폴더');
    await evaluate(`${dialog}.querySelector('[data-act=rescan]').click(); 0`);
    await waitFor(() => evaluate(`(() => { const again = ${dialog}.querySelector('[data-act=rescan]'); return Boolean(again) && !again.disabled; })()`), 'rescan done', 30000);
    assert.equal(await evaluate(`${dialog}.open && ${rowsNow}.length > 0`), true, '다시 찾기는 창을 닫지 않는다');
    await evaluate(`${dialog}.close(); 0`);
    const found = await evaluate(`(async () => {
      const original = hermitProfiles.list;
      hermitProfiles.list = () => [...original(), ...['HermitTestA', 'HermitTestB'].map(name => ({ id: 'wsl:' + name, name: 'WSL · ' + name, launcher: 'wsl', option: name, builtIn: true }))];
      try {
        hermitStart.open({ surface: 'tab' });
        const search = ${dialog}.querySelector('.sd-search');
        search.value = 'hermittestb'; search.dispatchEvent(new Event('input'));
        await new Promise(done => setTimeout(done, 200));
        return ${rowsNow};
      } finally { hermitProfiles.list = original; ${dialog}.close(); }
    })()`);
    assert.deepEqual(found, ['WSL · HermitTestB']);
  } else {
  await evaluate(`openNewTabMenu(document.querySelector('.pane-add-more'), focusedPanel); 0`);
  assert.equal(await evaluate(`byId('new-tab-target').textContent`), hint.text);
  // [셸 다시 찾기]는 메뉴를 닫지 않고 셸을 다시 찾아 알린다.
  await evaluate(`document.querySelector('#shell-launch-menu .tab-menu-rescan').click(); 0`);
  await waitFor(() => evaluate(`[...document.querySelectorAll('.toast')].some(n => /셸 \\d+개/.test(n.dataset.text))`), 'rescan toast', 30000);
  assert.equal(await evaluate(`byId('new-tab-menu').matches(':popover-open')`), true, '다시 찾기는 메뉴를 닫지 않는다');
  // WSL 배포판이 둘 이상이면 하위 메뉴로 묶는다(이 기계에 WSL이 없어도 보이게 목록을 잠시 바꾼다).
  const wsl = await evaluate(`(() => {
    const original = hermitProfiles.list;
    const real = original().filter(p => p.launcher === 'wsl' && p.builtIn && p.available !== false).length;
    hermitProfiles.list = () => [...original(), ...['HermitTestA', 'HermitTestB'].map(name => ({ id: 'wsl:' + name, name: 'WSL · ' + name, launcher: 'wsl', option: name, builtIn: true }))];
    try {
      hermitShellProfiles.render();
      const toggle = document.querySelector('#shell-launch-menu .tab-menu-sub-toggle');
      const sub = document.querySelector('#shell-launch-menu .tab-menu-sub');
      const closed = { label: toggle.textContent, hidden: sub.hidden, items: sub.querySelectorAll('[data-shell-profile]').length, expected: real + 2 };
      const search = byId('new-tab-search');
      search.value = 'hermittestb'; search.dispatchEvent(new Event('input'));
      const searched = !sub.hidden && [...sub.querySelectorAll('button:not([hidden])')].map(b => b.textContent);
      search.value = ''; search.dispatchEvent(new Event('input'));
      const collapsedAgain = sub.hidden;
      toggle.click();
      const opened = !sub.hidden && toggle.getAttribute('aria-expanded') === 'true' && document.activeElement === sub.querySelector('[data-shell-profile]');
      return { closed, searched, collapsedAgain, opened };
    } finally { hermitProfiles.list = original; hermitShellProfiles.render(); }
  })()`);
  assert.deepEqual(wsl.closed, { label: `WSL 배포판 (${wsl.closed.expected})▸`, hidden: true, items: wsl.closed.expected, expected: wsl.closed.expected });
  assert.deepEqual(wsl.searched, ['WSL · HermitTestB']);
  assert.equal(wsl.collapsedAgain, true);
  assert.equal(wsl.opened, true);
  await shot('9z9-new-tab-menu');
  await evaluate(`byId('new-tab-menu').hidePopover(); 0`);
  }

  // 6) 설정 검색 동의어: '기본 경로' → 셸 프로필 줄, '스크롤 안 됨' → 터미널의 휠·스크롤 줄, '인계' → 이어받기.
  await evaluate('openAppSettings(); true');
  const searchFor = text => evaluate(`(() => { const input = byId('settings-hub-search'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input')); return [...document.querySelectorAll('.settings-hub-pane')].filter(p => !p.hidden).map(p => p.dataset.settingsPane); })()`);
  assert.ok((await searchFor('기본 경로')).includes('profiles'), '기본 경로 → 셸 프로필');
  assert.ok(await evaluate(`[...document.querySelectorAll('[data-settings-pane=profiles] .profile-row')].some(r => !r.hidden)`));
  assert.ok((await searchFor('스크롤 안 됨')).includes('terminal'), '스크롤 안 됨 → 터미널');
  assert.ok(await evaluate(`[...document.querySelectorAll('[data-settings-pane=terminal] .settings-hub-row')].some(r => !r.hidden && r.textContent.includes('휠'))`));
  assert.ok((await searchFor('인계')).length > 0, '인계 → 이어받기');
  assert.ok(await evaluate(`[...document.querySelectorAll('.settings-hub-row')].some(r => !r.hidden && (r.closest('.settings-hub-card')?.textContent ?? '').includes('이어받'))`));
  await shot('9z9-settings-search');
  await searchFor('');
  await evaluate('byId("app-settings").close(); true');
  fs.rmSync(dir, { recursive: true, force: true });
};
