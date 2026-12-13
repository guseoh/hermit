// Task 04: 작업 영역에서 연 새 노트, 자동 저장과 닫기가 겹칠 때(자기 충돌 없음), 같은 파일 다시 열기, 저장 실패 뒤 사본 저장.
module.exports = async ({ evaluate, waitFor, assert, fs, path }) => {
  const os = require('node:os');
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-note-task04-'));
  const notePath = path.join(vaultDir, '경합 메모.md');
  try {
    await evaluate('window.hermitNotes.setFolder(' + JSON.stringify(vaultDir) + ').then(() => true)');
    // 새 탭 메뉴의 '새 Markdown 노트'는 그 작업 영역의 탭으로 연다.
    await evaluate('(() => { window.task04Note = newNote(workAreaFor()); task04Note.setView("source", false); return true; })()');
    assert.equal(await evaluate('!!task04Note.workArea && workAreaFor().current === task04Note'), true, '작업 영역 탭으로 열린다');
    const type = text => evaluate(`(() => { const ed = task04Note.host.querySelector(".note-source"); ed.value = ${JSON.stringify(text)}; ed.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await type('# 경합 메모\n하나');
    await waitFor(() => fs.existsSync(notePath), 'first autosave');

    // 저장이 진행 중일 때 닫기가 다시 저장해도 자기 자신과 충돌하지 않고, 마지막 편집본으로 닫힌다.
    await type('# 경합 메모\n둘');
    const closed = await evaluate('Promise.all([task04Note.flushSave(), closeDocumentTab(task04Note)]).then(([saved, closed]) => ({ ok: saved.ok, closed }))');
    assert.deepEqual(closed, { ok: true, closed: true });
    assert.equal(fs.readFileSync(notePath, 'utf8'), '# 경합 메모\n둘');

    // 같은 파일을 두 번 열면 탭은 하나다.
    const reopen = `showNote({ id: crypto.randomUUID(), file: ${JSON.stringify(notePath)}, name: "경합 메모", text: "" }, workAreaFor())`;
    await evaluate(reopen + '; ' + reopen + '; true');
    assert.equal(await evaluate(`[...noteTabs.values()].filter(t => t.file && t.file.toLowerCase() === ${JSON.stringify(notePath.toLowerCase())}).length`), 1);

    // 저장 실패: 편집 내용은 남고, 다시 시도·다른 이름으로 저장을 고를 수 있다.
    const result = await evaluate(`(async () => {
      const tab = [...noteTabs.values()].find(t => t.file && t.file.toLowerCase() === ${JSON.stringify(notePath.toLowerCase())});
      window.task04Note = tab;
      tab.file = ${JSON.stringify(path.join(vaultDir, 'missing-dir', 'nested', 'x.txt'))};
      tab.text = '# 실패 메모\\n남는다';
      const saved = await tab.flushSave();
      const buttons = [...tab.host.querySelectorAll(".note-statusbar button")].map(b => b.textContent);
      return { ok: saved.ok, buttons };
    })()`);
    assert.equal(result.ok, false);
    // T13의 '도구 접기·펼치기'는 상태줄에 늘 있는 단추라 빼고 본다.
    assert.deepEqual(result.buttons.filter(text => !/^도구 (접기|펼치기)$/.test(text)), ['다시 시도', '다른 이름으로 저장']);
    await evaluate('[...task04Note.host.querySelectorAll(".note-statusbar button")].find(b => b.textContent === "다른 이름으로 저장").click(); true');
    await waitFor(() => fs.readdirSync(vaultDir).some(name => name.includes('복사본') && fs.readFileSync(path.join(vaultDir, name), 'utf8') === '# 실패 메모\n남는다'), 'copy saved');
    assert.equal(await evaluate('closeDocumentTab(task04Note)'), true);

    // 서식 편집기가 못 담는 표가 있으면 서식 보기 대신 원본으로 열고, 내용을 바꾸지 않는다.
    const tablePath = path.join(vaultDir, '표 메모.md');
    const tableText = '# 표 메모\n\n| 열 | 값 |\n| --- | --- |\n| 가 | 1 |\n';
    fs.writeFileSync(tablePath, tableText);
    await evaluate(`(() => { showNote({ id: crypto.randomUUID(), file: ${JSON.stringify(tablePath)}, name: "표 메모", text: ${JSON.stringify(tableText)}, view: "rich" }, workAreaFor()); window.task04Note = workAreaFor().current; return true; })()`);
    await waitFor(() => evaluate('task04Note.host.dataset.view === "source" && task04Note.host.dataset.richBlocked === "true"'), 'table note falls back to source');
    assert.equal(await evaluate('task04Note.host.querySelector(".note-source").value'), tableText);
    assert.equal(await evaluate('closeDocumentTab(task04Note)'), true);
    assert.equal(fs.readFileSync(tablePath, 'utf8'), tableText, '표가 그대로 남는다');
  } finally {
    await evaluate('delete window.task04Note; true');
    try { fs.rmSync(vaultDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
};
