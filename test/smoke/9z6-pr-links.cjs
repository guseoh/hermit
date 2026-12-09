// U7-C: 통합 ready 카드의 세 버튼([기준 브랜치에 병합] [PR 만들기] [브랜치만 남기기])과 PR 줄 리드 배지·[리뷰 스레드] 버튼 확인.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'pr-links-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'smoke@example.com');
  git(repo, 'config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');

  const plan = {
    goal: 'PR 연결 스모크 실행',
    nodes: [{ id: 'work', title: '작업', instruction: '파일 추가', scope: { write: ['work/**'] } }]
  };
  const runId = await evaluate(`hermitDag.startDagRun({ plan: ${JSON.stringify(plan)}, cwd: ${JSON.stringify(repo)} }).then(r => r.id)`);
  const runExpr = `hermitDag.getRun(${JSON.stringify(runId)})`;

  await waitFor(() => evaluate(`!!${runExpr}.nodes[0].taskId`), 'pr-links node launched', 60000);
  const wtDir = await evaluate(`${runExpr}.nodes[0].worktreePath`);
  fs.mkdirSync(path.join(wtDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(wtDir, 'work', 'a.txt'), 'done\n');
  git(wtDir, 'add', '-A');
  git(wtDir, 'commit', '-qm', 'work done');

  await evaluate(`(() => { const n = ${runExpr}.nodes[0]; document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task: findTaskById(n.taskId), state: 'done' } })); return true; })()`);
  await waitFor(() => evaluate(`${runExpr}.integration?.status === 'ready'`), 'integration ready', 45000);

  // 오케스트레이션 화면 통합 ready 카드: 세 버튼 확인 및 캡처(누르지는 않는다 — gh·push 필요).
  await evaluate(`hermitDagView.show(${JSON.stringify(runId)}); true`);
  const card = `document.querySelector('.dag-run[data-run-id="${runId}"]')`;
  // O4: 주 동작은 [기준 브랜치에 병합] 하나, PR 만들기·브랜치만 남기기는 ⋯ 메뉴.
  await waitFor(() => evaluate(`!!${card}?.querySelector('.run-card-primary[data-action="merge-base"]')`), 'integration ready card buttons', 20000);
  assert.equal(await evaluate(`${card}.querySelector('.run-card-primary').textContent`), '기준 브랜치에 병합');
  const menuTexts = await evaluate(`(() => { ${card}.querySelector('.run-card-more').click(); const texts = [...contextMenu.querySelectorAll('button')].map(b => b.textContent); contextMenu.hidePopover(); return texts; })()`);
  assert.ok(menuTexts.includes('PR 만들기') && menuTexts.includes('브랜치만 남기기'), JSON.stringify(menuTexts));
  await shot('u7-integration-ready-buttons');

  // PR 목록에 통합 브랜치 이름과 일치하는 가짜 PR을 넣어 리드 배지와 [리뷰 스레드] 버튼 확인.
  const integBranch = await evaluate(`${runExpr}.integration.branch`);
  const integSha = await evaluate(`${runExpr}.integration.headSha`);
  const fakePulls = {
    repository: 'guseoh/hermit-smoke',
    pulls: [
      {
        number: 77,
        title: '통합 브랜치 PR 테스트',
        headRefName: integBranch,
        headRefOid: integSha,
        state: 'OPEN',
        isDraft: false,
        author: { login: 'guseoh' },
        reviewDecision: '',
        updatedAt: new Date().toISOString()
      },
      {
        number: 78,
        title: '외부 PR 리뷰 대상',
        headRefName: 'feature/other',
        headRefOid: 'b'.repeat(40),
        state: 'OPEN',
        isDraft: false,
        author: { login: 'reviewer' },
        reviewDecision: 'REVIEW_REQUIRED',
        updatedAt: new Date().toISOString()
      }
    ]
  };

  await evaluate(`hermitPrLinks.setDataForTest(${JSON.stringify(fakePulls)}); openReview('github'); hermitIssues.setView('pr'); true`);
  await waitFor(() => evaluate(`document.querySelectorAll('#github-pulls .github-pr-item').length === 2`), 'pr items rendered', 20000);
  assert.equal(
    await evaluate(`document.querySelector('.github-pr-item[data-pr-number="77"] .github-pr-lead-badge')?.textContent`),
    '리드: PR 연결 스모크 실행'
  );
  assert.equal(
    await evaluate(`document.querySelector('.github-pr-item[data-pr-number="77"] .github-pr-lead-badge')?.dataset.runId`),
    runId
  );
  assert.equal(
    await evaluate(`!!document.querySelector('.github-pr-item[data-pr-number="78"] .github-pr-lead-badge')`),
    false,
    '브랜치가 다른 PR에는 리드 배지가 없다'
  );
  assert.equal(
    await evaluate(`document.querySelector('.github-pr-item[data-pr-number="78"] .github-pr-review-btn')?.textContent`),
    '리뷰 스레드'
  );
  await shot('u7-pr-lead-badge');

  // 원복.
  await evaluate(`hermitPrLinks.setDataForTest(null); hermitDag.keepBranch(${JSON.stringify(runId)}); true`);
};
