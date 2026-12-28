// 검색 결과가 없을 때 저장된 노트가 없다고 표시하지 않는다.
module.exports = async ({ evaluate, assert, shot, fs, path, fixtures }) => {
  const dir = path.join(fixtures[0].cwd, 'notes-filter');
  fs.mkdirSync(dir, { recursive: true });
  const q = JSON.stringify;
  const search = text => evaluate(`(() => {
    const input = toolsDialog.querySelector('.note-list-search');
    input.value = ${q(text)}; input.dispatchEvent(new Event('input'));
    return toolsDialog.querySelector('.note-list-wrap').textContent;
  })()`);
  const open = () => evaluate('showMarkdownNotes().then(()=>true)');
  const old = await evaluate('cachedNotesFolder');
  try {
    await evaluate(`applyNotesFolder(${q(dir)}).then(()=>true)`);
    await open();
    assert.match(await search(''), /새 노트/);
    fs.writeFileSync(path.join(dir,'회고.md'), '첫 줄의 단서');
    await open();
    assert.match(await search('일치하지않음'), /검색 결과가 없습니다/);
    await shot('notes-empty-filter');
    assert.deepEqual(await evaluate(`(async () => {
      toolsDialog.querySelector('.note-list-clear').click();
      await Promise.resolve();
      return [document.activeElement.classList.contains('note-list-search'), toolsDialog.querySelectorAll('.note-list-main').length];
    })()`), [true,1]);
    assert.match(await search('단서'), /회고/);
    await evaluate('toolsDialog.close();true');
    await open();
    assert.equal(await evaluate("toolsDialog.querySelector('.note-list-search').value"), '단서');
    assert.equal(await evaluate("toolsDialog.querySelector('.note-list-folder').textContent.includes('notes-filter')"), true);
    await shot('notes-filter');
  } finally {
    await evaluate(`(async()=>{toolsDialog.close();await api.notesFolderSet(${q(old)});cachedNotesFolder=${q(old)};localStorage.setItem(notesFolderKey,cachedNotesFolder);return true})()`);
  }
};
