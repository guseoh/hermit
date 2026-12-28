// 목록을 연 뒤 무시 대상이 된 새 파일은 백업에 포함되지 않는다.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const repo = fixtures[1].cwd;
  const exclude = path.join(repo, '.git', 'info', 'exclude');
  const original = fs.readFileSync(exclude);
  const file = 'guard-example.txt';
  const target = path.join(repo, file);
  fs.writeFileSync(target, 'keep\n');
  const id = await evaluate(`openWorkspace(${JSON.stringify(repo)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(id)})?.prompt`), '시험 셸 준비', 30000);
  await evaluate(`(async () => {
    const p = panes.get(${JSON.stringify(id)});
    activateWorkAreaTab(p.tab);
    focusWorkspacePanel(p.tab.workArea.panel);
    selectPane(p, true);
    hermitReviewPin.unpin();
    hermitReviewScope.setScope('uncommitted');
    openReview('changes');
    await refreshGit(true);
    return true;
  })()`);
  await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(repo)}`), '검토 저장소 일치');
  try {
    await waitFor(() => evaluate('!!document.querySelector(\'.change-file[data-file="guard-example.txt"]\')'), '폐기 대상 행');
    fs.appendFileSync(exclude, '\n/' + file + '\n');
    const checkBackup = async () => {
      const message = await evaluate('window.workbench.gitDiscard(' + JSON.stringify(repo) + ', "guard-example.txt", "new").then(() => "", e => { report(e); return e.message; })');
      assert.match(message, /백업/);
    };
    assert.equal(fs.readFileSync(target, 'utf8'), 'keep\n');
    await evaluate(`(async () => {
      const original = window.confirmAction;
      try {
        window.confirmAction = async () => true;
        await window.hermitChangesExtra.discardFile(${JSON.stringify(repo)}, 'guard-example.txt', 'new');
      } finally { window.confirmAction = original; }
    })()`);
    await waitFor(() => evaluate('document.querySelector(".discard-state button")?.textContent === "다시 확인"'), '행에서 새 대조 가능');
    assert.equal(fs.readFileSync(target, 'utf8'), 'keep\n');
    await shot('ga-discard-protected');
    await checkBackup();
    await waitFor(() => evaluate('byId("toasts").textContent.includes("백업")'), '백업 실패 안내');
    assert.equal(fs.readFileSync(target, 'utf8'), 'keep\n');
  } finally {
    fs.writeFileSync(exclude, original);
    fs.rmSync(target, { force: true });
    await evaluate(`closeTab(panes.get(${JSON.stringify(id)}).tab, {confirm:false}).then(() => 0)`);
  }
};
