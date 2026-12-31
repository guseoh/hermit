// Markdown 파일 고치기(2026-12-31): 소스 탭의 [편집]에서 고쳐 저장한다. 바깥에서 바뀐 파일은 덮기 전에 묻고, 저장하지 않은 글은 닫기 전에 묻는다.
module.exports = async ({ evaluate, command, waitFor, shot, assert, fs, path, fixtures }) => {
  const q = JSON.stringify, root = fixtures[0].cwd, rel = 'md-edit/guide.md', file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# 안내\r\n\r\n- 하나\r\n');
  fs.writeFileSync(path.join(root, 'md-edit', 'code.js'), 'const a = 1;\n');
  const doc = '__md.host', editor = `${doc}.querySelector('.source-edit')`;
  const mode = name => evaluate(`[...${doc}.querySelectorAll('.source-mode button')].find(b => b.textContent === ${q(name)}).click(); 0`);
  const state = () => evaluate(`({ mode: ${doc}.dataset.sourceMode, dirty: __md.dirty, info: ${doc}.querySelector('.source-header small').textContent, save: (b => b.hidden ? 'hidden' : b.disabled ? 'off' : 'on')(${doc}.querySelector('.source-save')), mark: !!document.querySelector('.work-tab[data-unsaved]') })`);
  const type = text => command('Input.insertText', { text });
  const press = async (key, code, vk, modifiers = 0) => { for (const kind of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type: kind, key, code, windowsVirtualKeyCode: vk, modifiers }); };
  const dialog = 'document.getElementById("confirm-dialog")';
  const answer = async id => { await waitFor(() => evaluate(`${dialog}.open`), '확인 창'); await shot('t27-md-ask-' + id); await evaluate(`document.getElementById('confirm-${id}').click(); 0`); await waitFor(() => evaluate(`!${dialog}.open`), '확인 창 닫힘'); };

  await evaluate(`openSourceTab(${q(root)}, ${q(rel)}).then(tab => { window.__md = tab; return 0; })`);
  assert.deepEqual(await state(), { mode: 'preview', dirty: false, info: '4줄', save: 'hidden', mark: false });

  // 1) 고치면 탭과 머리줄에 저장 안 됨이 보이고, 목록은 Enter로 이어진다. 저장하지 않은 글도 미리 볼 수 있다.
  await mode('편집');
  await waitFor(() => evaluate(`document.activeElement === ${editor}`), '편집칸에 포커스');
  assert.equal((await state()).save, 'off');
  await evaluate(`${editor}.setSelectionRange(${editor}.value.indexOf('하나') + 2, ${editor}.value.indexOf('하나') + 2); 0`);
  await press('Enter', 'Enter', 13);
  await type('둘');
  assert.equal(await evaluate(`${editor}.value`), '# 안내\n\n- 하나\n- 둘\n');
  assert.deepEqual(await state(), { mode: 'edit', dirty: true, info: '저장 안 됨', save: 'on', mark: true });
  await shot('t27-md-edit');
  await mode('미리보기');
  assert.equal(await evaluate(`${doc}.querySelectorAll('.source-preview li').length`), 2);
  assert.equal((await state()).info, '저장 안 됨');
  assert.equal(fs.readFileSync(file, 'utf8'), '# 안내\r\n\r\n- 하나\r\n', '저장하기 전에는 파일을 건드리지 않는다');

  // 2) Ctrl+S로 저장한다. 줄 끝(CRLF)은 그대로다.
  await mode('편집');
  await waitFor(() => evaluate(`document.activeElement === ${editor}`), '다시 편집');
  await press('s', 'KeyS', 83, 2);
  await waitFor(() => evaluate('!__md.dirty'), '저장');
  assert.equal(fs.readFileSync(file, 'utf8'), '# 안내\r\n\r\n- 하나\r\n- 둘\r\n');
  assert.deepEqual(await state(), { mode: 'edit', dirty: false, info: '5줄', save: 'off', mark: false });

  // 3) 그 사이 파일이 바뀌었으면 덮지 않고 묻는다. 취소하면 둘 다 그대로, 불러오면 바뀐 글.
  await type('내 글');
  fs.writeFileSync(file, '# 에이전트가 고침\n');
  await evaluate(`${doc}.querySelector('.source-save').click(); 0`);
  await answer('cancel');
  assert.equal(fs.readFileSync(file, 'utf8'), '# 에이전트가 고침\n');
  assert.equal(await evaluate(`__md.dirty && ${editor}.value.includes('내 글')`), true);
  await evaluate(`${doc}.querySelector('.source-save').click(); 0`);
  await answer('secondary');
  await waitFor(() => evaluate('!__md.dirty'), '바뀐 파일을 불러옴');
  assert.equal(await evaluate(`${editor}.value`), '# 에이전트가 고침\n');
  await mode('원본');
  assert.equal(await evaluate(`${doc}.querySelector('.source-code').textContent`), '# 에이전트가 고침\n', '원본 보기도 새 글');

  // 4) 저장하지 않고 닫으려 하면 묻는다. 취소하면 남고, 버리면 파일은 그대로다.
  await mode('편집');
  await waitFor(() => evaluate(`document.activeElement === ${editor}`), '편집');
  await type('버릴 글');
  await evaluate('window.__closing = closeDocumentTab(__md); 0');
  await answer('cancel');
  assert.deepEqual(await evaluate('__closing.then(closed => [closed, !!__md.workArea, __md.dirty])'), [false, true, true]);
  // 앱을 닫을 때도 묻는다. 취소하면 창이 남는다.
  assert.equal(await evaluate(`(() => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return event.defaultPrevented; })()`), true);
  await answer('cancel');
  assert.equal(await evaluate(`__md.dirty && ${editor}.value.includes('버릴 글')`), true);
  await evaluate('window.__closing = closeWorkAreaItems([__md]); 0');
  await answer('secondary');
  assert.equal(await evaluate('__closing.then(() => !__md.workArea)'), true);
  assert.equal(fs.readFileSync(file, 'utf8'), '# 에이전트가 고침\n');

  // 5) Markdown이 아닌 파일에는 편집이 없다. UTF-8이 아닌 Markdown은 까닭을 알리고 열지 않는다.
  await evaluate(`openSourceTab(${q(root)}, 'md-edit/code.js').then(tab => { window.__md = tab; return 0; })`);
  assert.deepEqual(await evaluate(`[!!${editor}, ${doc}.querySelector('.source-header small').textContent]`), [false, '읽기 전용 · 2줄']);
  await evaluate('closeDocumentTab(__md).then(() => 0)');
  fs.writeFileSync(file, Buffer.from([0xb0, 0xa1, 0x0a]));
  await evaluate(`openSourceTab(${q(root)}, ${q(rel)}).then(tab => { window.__md = tab; return 0; })`);
  await mode('편집');
  await waitFor(() => evaluate(`document.body.innerText.includes('UTF-8이 아닌 파일은 고칠 수 없습니다')`), '까닭');
  assert.equal((await state()).mode, 'preview');
  await evaluate('closeDocumentTab(__md).then(() => { delete window.__md; delete window.__closing; return 0; })');
};
