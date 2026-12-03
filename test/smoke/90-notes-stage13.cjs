// UI 13단계-6: 마크다운 노트 개편(§8) 스모크 검증:
// 한 줄 도구 막대(블록 드롭다운·서식/원본·⋯), 노트 폴더 지정·자동 저장·외부 변경 충돌 감지.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path }) => {
  const os = require('node:os');
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-note-smoke-'));
  try {
    await evaluate('window.hermitNotes.setFolder(' + JSON.stringify(vaultDir) + ').then(() => true)');
    await evaluate('(() => { newNote(); return true; })()');
    await waitFor(() => evaluate('!!document.querySelector(".floating-notes .note-workspace:not([hidden])")'), 'floating note open');

    // 한 줄 도구 막대: 블록 드롭다운 + 서식/원본 전환이 같은 .note-toolbar 안에 있고, 별도 .floating-notes-actions가 없다.
    const layout = await evaluate(`(() => {
      const ws = document.querySelector(".floating-notes .note-workspace:not([hidden])");
      const tb = ws.querySelector(".note-toolbar");
      return {
        hasSelect: !!tb.querySelector(".note-block-select"),
        hasViews: !!tb.querySelector(".note-views"),
        hasUndo: !!tb.querySelector("[data-tool=undo]"),
        hasRule: !!tb.querySelector("[data-tool=rule]"),
        hasOldActions: !!document.querySelector(".floating-notes-actions")
      };
    })()`);
    assert.deepEqual(layout, { hasSelect: true, hasViews: true, hasUndo: true, hasRule: true, hasOldActions: false });

    // 원본 입력 → 1초 뒤 노트 폴더에 .md 파일 자동 저장, dirty(●) 해제
    await evaluate(`(() => {
      const ws = document.querySelector(".floating-notes .note-workspace:not([hidden])");
      ws.querySelector(".note-views button[data-view=source]").click();
      const ed = ws.querySelector(".note-source");
      ed.value = "# 스모크 메모\\n자동 저장 테스트";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await waitFor(() => fs.existsSync(path.join(vaultDir, '스모크 메모.md')), 'auto-saved md file');
    assert.equal(fs.readFileSync(path.join(vaultDir, '스모크 메모.md'), 'utf8'), '# 스모크 메모\n자동 저장 테스트');
    await waitFor(() => evaluate('!document.querySelector(".floating-notes .work-tab[data-active=true] .note-dirty-dot")'), 'dirty dot cleared');
    await shot('90-notes-stage13');

    // 외부에서 파일이 바뀐 상태로 닫으면, 충돌을 알리고 플로팅 노트를 닫지 않는다(편집 내용 유지).
    const notePath = path.join(vaultDir, '스모크 메모.md');
    fs.writeFileSync(notePath, '# 바깥에서 바꿈\n');
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(notePath, future, future);
    const closeButton = 'document.querySelector(".floating-notes .work-tab[data-active=true] button:last-child")';
    await evaluate(closeButton + '.click(); 0');
    await waitFor(() => evaluate('[...document.querySelectorAll(".toast")].some(node => node.textContent.includes("충돌이 있어 닫지 않았습니다"))'), 'conflict toast');
    assert.equal(await evaluate('!document.querySelector(".floating-notes").hidden && !!document.querySelector(".floating-notes .note-workspace:not([hidden])")'), true, '충돌이면 플로팅 노트가 남는다');
    assert.equal(await evaluate('document.querySelector(".floating-notes .note-source").value'), '# 스모크 메모\n자동 저장 테스트');

    // 덮어쓰기로 충돌을 풀면 닫힌다.
    await evaluate('[...document.querySelectorAll(".floating-notes button")].find(node => node.textContent === "내 내용으로 덮어쓰기").click(); 0');
    await waitFor(() => fs.readFileSync(notePath, 'utf8') === '# 스모크 메모\n자동 저장 테스트', 'overwritten note');
    await evaluate(closeButton + '.click(); 0');
    await waitFor(() => evaluate('!document.querySelector(".floating-notes .note-workspace")'), 'floating note closed after save');

    // 휴지통으로 보낸 노트는 닫을 때 저장이 새 파일로 되살리지 않는다.
    await evaluate('(() => { newNote(); return true; })()');
    await waitFor(() => evaluate('!!document.querySelector(".floating-notes .note-workspace:not([hidden])")'), 'second floating note');
    const discarded = await evaluate(`(async () => {
      const tab = [...noteTabs.values()].at(-1);
      tab.text = '# 버린 메모\\n';
      tab.discarded = true;
      tab.file = null;
      const result = await tab.flushSave();
      await floatingNotes.close(tab);
      return { ok: result.ok, file: tab.file, open: !!document.querySelector(".floating-notes .note-workspace") };
    })()`);
    assert.deepEqual(discarded, { ok: true, file: null, open: false });
    // 앞선 스모크가 열어 둔 노트도 이 폴더에 저장될 수 있으므로, 버린 내용이 담긴 파일이 없는지만 본다.
    const revived = fs.readdirSync(vaultDir).filter(name => name.endsWith('.md') && fs.readFileSync(path.join(vaultDir, name), 'utf8').includes('버린 메모'));
    assert.deepEqual(revived, [], '버린 노트 파일이 새로 생기지 않는다');
  } finally {
    try { fs.rmSync(vaultDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
};
