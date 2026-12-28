// 기능 1차(G1·G2·G4·N2) 스모크 검증: 상태바 Git 칩·브랜치 팝오버·동기화 팝오버·stash·변경 버리기+되돌리기·Ctrl+Shift+T.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const repo = fixtures[1].cwd;
  // 키보드 포커스까지 이 탭으로 옮긴다. 패널만 바꾸고 포커스를 앞 시나리오의 다른 패널 터미널에 두면, 아래 팝오버가 닫힐 때
  // 브라우저가 그 터미널로 포커스를 되돌려 포커스 패널(검토 대상 폴더)이 다른 패널로 넘어간다.
  await evaluate('(() => { const tab = sessionTabs.get(' + JSON.stringify(fixtures[1].id) + '); if (tab?.workArea) { activateWorkAreaTab(tab); focusWorkspacePanel(tab.workArea.panel); } return true; })()');
  await evaluate('window.hermitGitStatusbar.refresh(true).then(() => true)');
  await waitFor(() => evaluate('!byId("git-status-chip").hidden && byId("git-status-chip").querySelector(".git-chip-label").textContent.length > 0'), 'git status chip visible');

  // G1: 브랜치 팝오버 열기·검색·닫기
  await evaluate('window.hermitGitStatusbar.openBranchMenu(); 0');
  await waitFor(() => evaluate('byId("git-branch-popover").matches(":popover-open")'), 'branch popover open');
  await shot('88-git-branch-popover');
  await evaluate('byId("git-branch-popover").hidePopover(); 0');

  // G2: 동기화 팝오버 열기·닫기
  await evaluate('window.hermitGitStatusbar.openSyncMenu(); 0');
  await waitFor(() => evaluate('byId("git-sync-popover").matches(":popover-open")'), 'sync popover open');
  await evaluate('byId("git-sync-popover").hidePopover(); 0');

  // G4: 파일 수정 → 변경 버리기(자동 백업) → 되돌리기 토스트로 복원
  const targetFile = path.join(repo, 'discard-smoke.txt');
  fs.writeFileSync(targetFile, 'temp discard content\n');
  await evaluate('openReview("changes"); refreshGit(true); 0');
  await waitFor(() => evaluate('!!byId("changes-list").querySelector(".change-file[data-file=\\"discard-smoke.txt\\"]")'), 'discard file listed');
  await evaluate('byId("changes-list").querySelector(".change-file[data-file=\\"discard-smoke.txt\\"]").closest(".change-row").querySelector(".change-discard").click(); 0');
  await evaluate('[...document.querySelectorAll(".context-menu button")].find(b => b.textContent === "새 파일 삭제…").click(); 0');
  await waitFor(() => evaluate('byId("confirm-dialog").open'), '삭제 전 확인');
  assert.ok(fs.existsSync(targetFile));
  assert.ok(await evaluate('document.activeElement === byId("confirm-cancel")'));
  await shot('88-confirm-discard');
  await evaluate('byId("confirm-accept").click(); 0');
  await waitFor(() => !fs.existsSync(targetFile), 'file discarded', 15000);
  await waitFor(() => evaluate('[...byId("toasts").querySelectorAll(".toast-action")].some(b => b.textContent === "이 파일 복구")'), 'undo toast');
  await evaluate('[...byId("toasts").querySelectorAll(".toast-action")].filter(b => b.textContent === "이 파일 복구").at(-1).click(); 0');
  await waitFor(() => fs.existsSync(targetFile), 'file restored by undo toast');
  fs.rmSync(targetFile, { force: true });

  // N2: 셸 하나 열고 닫은 뒤 reopenLastClosedTab()으로 복원
  const beforeCount = await evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length');
  await evaluate('newShellTab(' + JSON.stringify(repo) + ', workAreaFor()).then(() => true)');
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length === ' + (beforeCount + 1)), 'shell opened');
  await evaluate('closeWorkAreaItem(orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).at(-1)).then(() => true)');
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length === ' + beforeCount), 'shell closed');
  await evaluate('window.reopenLastClosedTab().then(() => true)');
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length === ' + (beforeCount + 1)), 'shell reopened');
  // 정리
  await evaluate('closeTab(orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).at(-1), { confirm: false }).then(() => true)');
};
