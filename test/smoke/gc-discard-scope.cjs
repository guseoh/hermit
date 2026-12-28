// 변경 화면의 한 파일 복구는 나중에 생긴 다른 파일을 건드리지 않는다.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  // 앞 시험의 커밋·스테이징 상태에 영향을 받지 않는 변경 한 건을 만든다.
  const root = fs.mkdtempSync(path.join(profile, 'discard-'));
  const source = path.join(root, 'calc.js'), next = path.join(root, 'later.txt');
  const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: root, windowsHide: true });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(source, 'const a = 1;\n');
  git('add', 'calc.js');
  git('-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', 'commit', '-qm', 'base');
  const original = 'const a = 10;\n';
  fs.writeFileSync(source, original);
  const id = await evaluate(`openWorkspace(${JSON.stringify(root)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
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
  await waitFor(() => evaluate(`reviewCwd() === ${JSON.stringify(root)}`), '검토 저장소 일치');
  await waitFor(() => evaluate('reviewCwd() === ' + JSON.stringify(root) + ' && !!document.querySelector(\'.change-file[data-file="calc.js"]\')'), '변경 목록');
  assert.ok(await evaluate("document.querySelector('#changes-list button.change-group').offsetHeight >= 24"));
  await shot('gc-change-groups');
  await evaluate(`document.querySelector('.change-file[data-file="calc.js"]').closest('.change-row').querySelector('.diff-preview').click();0`);
  await waitFor(() => evaluate('chosenPatch?.name === "calc.js" && !!document.querySelector(".hunk-action") && !gitBusyFor'), '계산식 미리보기');
  const open = async () => {
    await evaluate(`document.querySelector('.hunk-action[data-stage-action="discard"]').click();0`);
    await waitFor(() => evaluate('byId("confirm-dialog").open'), '변경 묶음 확인');
    assert.equal(await evaluate('document.activeElement.id'), 'confirm-cancel');
  };
  await open();
  await evaluate('byId("confirm-cancel").click();0');
  assert.equal(fs.readFileSync(source, 'utf8'), original);
  await open();
  await shot('gc-hunk-confirm');
  await evaluate('byId("confirm-accept").click();0');
  const undo = '[...document.querySelectorAll(".toast-action")].find(n => n.textContent === "이 파일 복구")';
  await waitFor(() => evaluate('!!' + undo), '한 파일 복구', 15000);
  fs.writeFileSync(next, 'other');
  await evaluate(undo + '.click();0');
  await waitFor(() => evaluate('byId("toasts").textContent.includes("calc.js 변경을 복원했습니다")'), '복구 완료 안내', 15000);
  assert.equal(fs.readFileSync(source, 'utf8'), original, '계산식 원문 복구');
  assert.equal(fs.readFileSync(next, 'utf8'), 'other');
  fs.unlinkSync(next);
  await evaluate(`closeTab(panes.get(${JSON.stringify(id)}).tab, {confirm:false}).then(() => 0)`);
};
