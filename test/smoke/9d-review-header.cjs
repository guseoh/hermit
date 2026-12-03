// Task 07.1: 검토 패널 작업 머리줄 — 고른 작업을 따라 바뀌고, 검증 기록 없음 → 실행 프로필로 검증 후 결과 표시,
// 관련 노트가 없으면 '새 노트'로 만들고 처음 저장할 때 작업에 연결된다.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const os = require('node:os');
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-header-notes-'));
  const task = 'tasks.find(t => t.id === ' + JSON.stringify(fixtures[1].id) + ')';
  const header = 'byId("review-task-header")';
  const buttonText = `[...${header}.querySelectorAll(".review-task-action")].map(b => b.textContent)`;
  const click = label => evaluate(`[...${header}.querySelectorAll(".review-task-action")].find(b => b.textContent.startsWith(${JSON.stringify(label)})).click(); true`);
  const profiles = await evaluate('localStorage.getItem(runProfilesKey)');
  try {
    await evaluate('window.hermitNotes.setFolder(' + JSON.stringify(vault) + ').then(() => true)');
    await evaluate(`(() => { const t = ${task}; delete t.verification; delete t.noteRefs; persist();
      const tab = sessionTabs.get(t.id); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); openReview("changes");
      window.hermitReviewHeader.render(); return true; })()`);
    await waitFor(() => evaluate(header + '.querySelector(".review-task-name")?.textContent === ' + task + '.name'), 'header follows task');
    assert.deepEqual(await evaluate(buttonText), ['터미널', '새 노트', '변경', '검증', 'PR', '채팅']);
    assert.equal(await evaluate(header + '.querySelector(".review-task-verification").textContent'), '검증 기록 없음');

    // 실행 프로필 하나로 검증 → 결과가 머리줄에 남는다.
    await evaluate(`(() => { const all = JSON.parse(localStorage.getItem(runProfilesKey) ?? "{}");
      all[terminalFolderKey(${task}.cwd)] = [{ id: "smoke", name: "스모크 검사", command: "Write-Output ok" }];
      localStorage.setItem(runProfilesKey, JSON.stringify(all)); return true; })()`);
    await click('검증');
    await waitFor(() => evaluate(header + '.querySelector(".review-task-verification").textContent.startsWith("검증 · 스모크 검사 · ")'), 'verification shown');
    // 결과 값(통과·실패·판정 불가)은 PowerShell 실행 환경에 달려 있으므로, 머리줄이 기록된 결과를 그대로 보이는지만 본다.
    const recorded = await evaluate(task + '.verification');
    assert.ok(['통과', '실패', '판정 불가'].includes(recorded.result), JSON.stringify(recorded));
    assert.ok(Number.isFinite(recorded.at), '검증 시각을 남긴다');
    assert.match(await evaluate(header + '.querySelector(".review-task-verification").textContent'), new RegExp('^검증 · 스모크 검사 · ' + recorded.result + ' · 방금$'));

    // 새 노트 → 처음 저장하면 작업에 연결되고 단추가 '노트'로 바뀐다.
    await click('새 노트');
    await waitFor(() => evaluate('workAreaFor().current?.icon === "note"'), 'note opened');
    await evaluate(`(async () => { const tab = workAreaFor().current; await tab.setView("source", false);
      const ed = tab.host.querySelector(".note-source"); ed.value = "# 머리줄 노트\\n확인"; ed.dispatchEvent(new Event("input", { bubbles: true }));
      await tab.flushSave(); return true; })()`);
    await waitFor(() => evaluate(task + '.noteRefs?.length === 1'), 'note linked');
    assert.ok(fs.existsSync(await evaluate(task + '.noteRefs[0].file')));
    await evaluate(`(() => { const tab = sessionTabs.get(${task}.id); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); window.hermitReviewHeader.render(); return true; })()`);
    await waitFor(() => evaluate(buttonText + '[1] === "노트"'), 'note button');
    await shot('9d-review-header');
  } finally {
    await evaluate(`(() => { const t = ${task}; delete t.verification; delete t.noteRefs; persist();
      if (${JSON.stringify(profiles)} === null) localStorage.removeItem(runProfilesKey); else localStorage.setItem(runProfilesKey, ${JSON.stringify(profiles)});
      return Promise.all([...noteTabs.values()].filter(tab => tab.file?.startsWith(${JSON.stringify(vault)})).map(tab => closeDocumentTab(tab))).then(() => true); })()`);
    try { fs.rmSync(vault, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
};
