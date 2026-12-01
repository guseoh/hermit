// 커밋 상자(renderer/git/commit-box.mjs): 변경 검토 패널에서 모두 스테이지 → 메시지 입력 → 커밋까지.
// 기본 흐름이 만든 Claude 예제 작업의 저장소(fixtures[1].cwd)를 쓰고, 끝나면 커밋을 남긴 채 둔다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const repo = fixtures[1].cwd;
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(repo, 'commit-smoke.txt'), 'commit box\n');
  const id = JSON.stringify(fixtures[1].id);
  await evaluate('(() => { const task = tasks.find(item => item.id === ' + id + '); const tab = sessionTabs.get(task.id); '
    + 'activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); openReview("changes"); return true; })()');
  await waitFor(() => evaluate('reviewCwd() === ' + JSON.stringify(repo) + ' && !byId("commit-box").hidden'
    + ' && !!byId("changes-list").querySelector(".change-file[data-file=\\"commit-smoke.txt\\"]")'), 'commit box for the repo');

  // 스테이지한 것이 없으면 커밋할 수 없고(주 버튼은 원격 없는 브랜치라 "브랜치 게시"), 단계는 "변경 검토"다.
  assert.deepEqual(await evaluate('[byId("stage-all").disabled, byId("commit-button").disabled, byId("commit-primary").dataset.action, byId("git-workflow-step").textContent]'),
    [false, true, 'push', '현재 단계 · 1. 변경 검토']);
  await evaluate('byId("stage-all").click(); 0');
  await waitFor(() => evaluate('byId("commit-status").textContent === "모든 변경을 스테이지했습니다." && byId("git-workflow-step").textContent.endsWith("2. 커밋")'), 'staged');
  assert.match(git('diff', '--cached', '--name-only'), /commit-smoke\.txt/);
  assert.deepEqual(await evaluate('[byId("commit-primary").dataset.action, byId("commit-primary").disabled]'), ['commit', true], '메시지가 없으면 커밋 버튼은 꺼져 있다');

  await evaluate('byId("commit-message").value = "smoke: commit box"; byId("commit-message").dispatchEvent(new Event("input")); 0');
  assert.deepEqual(await evaluate('[byId("commit-primary").disabled, byId("commit-primary").dataset.action]'), [false, 'commit']);
  await shot('80-commit-box');
  await evaluate('byId("commit-primary").click(); 0');
  await waitFor(() => evaluate('byId("commit-status").textContent.startsWith("커밋했습니다:")'), 'committed');
  assert.equal(git('log', '-1', '--format=%s'), 'smoke: commit box');
  assert.equal(await evaluate('byId("commit-message").value'), '', '커밋하면 메시지 칸을 비운다');
  assert.equal(git('status', '--porcelain', '--', 'commit-smoke.txt'), '');
};
