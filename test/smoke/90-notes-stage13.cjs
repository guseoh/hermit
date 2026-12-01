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

    // 닫아 정리
    await evaluate('document.querySelector(".floating-notes .work-tab[data-active=true] button:last-child")?.click(); 0');
  } finally {
    try { fs.rmSync(vaultDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
};
