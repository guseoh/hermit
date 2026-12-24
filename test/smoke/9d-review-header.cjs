// 오른쪽 패널 머리줄(설계 §3.6): 지금 포커스한 터미널 한 줄(기호 · 에이전트 · 프로젝트 · 브랜치)과 ⋯ 메뉴.
// 검증 결과는 있을 때만 둘째 줄에 보인다. 메뉴의 '새 노트'로 만든 노트는 처음 저장할 때 작업에 연결된다.
// 글자 탭(결과·변경·파일·검색·PR)이고, 결과의 기본 범위는 현재 터미널, 선택 막대는 고를 때만 보인다.
module.exports = async ({ ui, evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const os = require('node:os');
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-header-notes-'));
  const task = 'tasks.find(t => t.id === ' + JSON.stringify(fixtures[1].id) + ')';
  const header = 'byId("review-task-header")';
  const menuLabels = 'document.querySelector(".context-menu").matches(":popover-open") ? [...document.querySelectorAll(".context-menu button")].map(b => b.textContent) : null';
  const openMenu = async () => {
    await evaluate(header + '.querySelector(".review-header-more").click(); true');
    await waitFor(() => evaluate('!!(' + menuLabels + ')'), 'header menu open');
    return evaluate(menuLabels);
  };
  const choose = label => evaluate(`[...document.querySelectorAll(".context-menu button")].find(b => b.textContent === ${JSON.stringify(label)}).click(); true`);
  const profiles = await evaluate('localStorage.getItem(runProfilesKey)');
  try {
    // 통합 탭과 순서. 2026-12-21 결정(D2)으로 '활동'은 '실행' 안의 하위 화면이 되어 6칸이다.
    assert.deepEqual(await evaluate('[...document.querySelectorAll("#results-panel .review-tabs button")].map(b => b.querySelector(".review-tab-label")?.textContent ?? b.firstChild.textContent)'), ['실행', '결과', '변경', '파일', '검색', 'PR']);
    assert.equal(await evaluate('byId("results-scope").value'), 'session', '결과의 기본 범위는 현재 터미널');

    await evaluate('window.hermitNotes.setFolder(' + JSON.stringify(vault) + ').then(() => true)');
    await evaluate(`(() => { const t = ${task}; delete t.verification; delete t.noteRefs; persist();
      const tab = sessionTabs.get(t.id); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); selectPane(tab.activePane, true); openReview("results");
      window.hermitReviewHeader.render(); return true; })()`);
    const expected = await evaluate(`(() => { const item = terminalItems().find(i => i.task === ${task}); return [hermitTerminalModel.agentLabel(item.agent), [item.project, item.branch].filter(Boolean).join(" · ")]; })()`);
    // 이름 칸은 '에이전트 · 탭 이름'(예: claude · Claude sample)이다. 에이전트로 시작하는지와 프로젝트·브랜치를 본다.
    if (ui.next) await waitFor(async () => {
      // 새 화면의 대상 줄은 이름과 브랜치만 적는다(에이전트는 마크로 보인다).
      const [name, note, title, branch] = await evaluate(`(() => { const item = terminalItems().find(i => i.task === ${task}); return [${header}.querySelector('.review-target-pick strong')?.textContent, ${header}.querySelector('.review-target-pick small')?.textContent ?? '', hermitSidePanel.title(item), item.branch ?? '']; })()`);
      return name === title && note === branch;
    }, '대상 줄이 지금 터미널을 따라간다');
    else await waitFor(async () => {
      const [name, branch] = await evaluate(`[${header}.querySelector(".review-task-name")?.textContent ?? "", ${header}.querySelector(".review-task-branch")?.textContent]`);
      return (name === expected[0] || name.startsWith(expected[0] + ' · ')) && branch === expected[1];
    }, 'header follows terminal');
    assert.equal(await evaluate(header + '.querySelector(".review-task-verification")'), null, '검증 기록이 없으면 둘째 줄이 없다');
    // 선택 막대는 고른 것이 없으면 숨는다.
    assert.equal(await evaluate('byId("results-actions").hidden'), true);

    const labels = await openMenu();
    for (const label of ['이 터미널로 이동', '새 노트', '작업 메모', '검증 실행', '폴더 경로 복사']) assert.ok(labels.includes(label), label + ' in ' + JSON.stringify(labels));
    assert.ok(!labels.includes('변경'), '탭과 겹치는 이동은 메뉴에 없다');

    // 실행 프로필 하나로 검증 → 결과가 둘째 줄에 남는다.
    await evaluate(`(() => { const all = JSON.parse(localStorage.getItem(runProfilesKey) ?? "{}");
      all[terminalFolderKey(${task}.cwd)] = [{ id: "smoke", name: "스모크 검사", command: "Write-Output ok" }];
      localStorage.setItem(runProfilesKey, JSON.stringify(all)); return true; })()`);
    await choose('검증 실행');
    // 새 화면은 검증 결과를 머리줄 대신 실행 탭의 '병합까지'에 둔다.
    const verified = ui.next ? '[...document.querySelectorAll("#results-panel .rp-line")].find(line => line.textContent.includes("스모크 검사"))?.querySelector("[title]")' : header + '.querySelector(".review-task-verification")';
    if (ui.next) await evaluate('setReview("execution"); true');
    await waitFor(() => evaluate(verified + '?.textContent.startsWith("검증 · 스모크 검사 · ")'), 'verification shown');
    const recorded = await evaluate(task + '.verification');
    assert.ok(['통과', '실패', '판정 불가'].includes(recorded.result), JSON.stringify(recorded));
    assert.match(await evaluate(verified + '.textContent'), new RegExp('^검증 · 스모크 검사 · ' + recorded.result + ' · 방금$'));

    // 새 노트 → 처음 저장하면 작업에 연결되고 메뉴에 '노트 · 이름'이 생긴다.
    await openMenu();
    await choose('새 노트');
    await waitFor(() => evaluate('workAreaFor().current?.icon === "note"'), 'note opened');
    await evaluate(`(async () => { const tab = workAreaFor().current; await tab.setView("source", false);
      const ed = tab.host.querySelector(".note-source"); ed.value = "# 머리줄 노트\\n확인"; ed.dispatchEvent(new Event("input", { bubbles: true }));
      await tab.flushSave(); return true; })()`);
    await waitFor(() => evaluate(task + '.noteRefs?.length === 1'), 'note linked');
    assert.ok(fs.existsSync(await evaluate(task + '.noteRefs[0].file')));
    await evaluate(`(() => { const tab = sessionTabs.get(${task}.id); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); selectPane(tab.activePane, true); window.hermitReviewHeader.render(); return true; })()`);
    assert.ok((await openMenu()).some(label => label.startsWith('노트 · ')), '연결한 노트가 메뉴에 있다');
    await shot('9d-review-header');
    await evaluate('document.querySelector(".context-menu").hidePopover(); true');
  } finally {
    await evaluate(`(() => { const t = ${task}; delete t.verification; delete t.noteRefs; persist();
      if (${JSON.stringify(profiles)} === null) localStorage.removeItem(runProfilesKey); else localStorage.setItem(runProfilesKey, ${JSON.stringify(profiles)});
      return Promise.all([...noteTabs.values()].filter(tab => tab.file?.startsWith(${JSON.stringify(vault)})).map(tab => closeDocumentTab(tab))).then(() => true); })()`);
    try { fs.rmSync(vault, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
};
