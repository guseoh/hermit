// U6-A: 역할 정책. 고정한 담당이 한도 바닥이면 노드는 worktree 없이 막히고(바꾸지 않음),
// [다른 CLI로 시작]으로 고르면 그 CLI가 고정되어 시작한다. 고정하지 않은 역할은 대체되고 사유가 카드에 보인다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'policy-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'smoke@example.com');
  git('config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
  git('add', '.');
  git('commit', '-qm', 'base');

  // 앞 시나리오나 환경에서 agy 소진 상태가 남아 있으면 먼저 비운 뒤 테스트 사용량을 주입한다.
  await waitFor(() => evaluate('hermitAgentUsage.refresh({ providers: ["agy"], manual: true }).then(() => !hermitAgentUsage.state.agyExhausted)'), 'agyExhausted cleared', 15000);
  // 정책: implement는 claude 고정, review는 고정 없이 codex. 사용량: claude 0%, codex 5%, agy 80%.
  await evaluate(`localStorage.setItem('hermit-agent-policy-v1', JSON.stringify({ version: 1, roles: {
    implement: { provider: 'claude', pinned: true, permission: 'acceptEdits' }, review: { provider: 'codex' } } })); true`);
  await evaluate(`hermitAgentUsage.setDataForTest({ claude: { session: { usedPercent: 100 } }, codex: { session: { usedPercent: 95 } }, agy: { session: { usedPercent: 20 } } }); true`);

  const plan = { goal: 'policy smoke', nodes: [
    { id: 'impl', title: '구현', role: 'implement', instruction: 'x', scope: { write: ['src/**'] } },
    { id: 'rev', title: '리뷰', role: 'review', instruction: 'y', scope: { write: ['test/**'] } }
  ] };
  const runId = await evaluate(`hermitDag.startDagRun({ plan: ${JSON.stringify(plan)}, cwd: ${JSON.stringify(repo)} }).then(run => run.id)`);
  const node = id => `hermitDag.getRun(${JSON.stringify(runId)}).nodes.find(n => n.id === '${id}')`;

  await waitFor(() => evaluate(`${node('impl')}.blockedReason === 'provider-unavailable'`), 'pinned exhausted node blocked', 30000);
  assert.deepEqual(await evaluate(`[${node('impl')}.assignment.provider, ${node('impl')}.worktreePath, ${node('impl')}.error]`), ['claude', '', 'Claude 한도 소진'], '고정 담당은 바꾸지 않고 worktree도 만들지 않는다');
  await waitFor(() => evaluate(`!!${node('rev')}.taskId`), 'review node launched', 60000);
  assert.deepEqual(await evaluate(`[${node('rev')}.assignment.provider, ${node('rev')}.assignment.reason, ${node('rev')}.assignment.from]`), ['agy', 'fallback:quota', 'codex']);
  assert.equal(await evaluate(`findTaskById(${node('rev')}.taskId).provider`), 'agy');
  await evaluate(`hermitDagView.show(${JSON.stringify(runId)}); true`);
  const card = `document.querySelector('.dag-run[data-run-id="${runId}"]')`;
  await waitFor(() => evaluate(`/Codex 한도 5%로 대체/.test(${card}?.querySelector('.run-graph-node[data-node-id="rev"]')?.title ?? '')`), 'fallback on graph');
  await evaluate(`${card}.querySelector('.run-graph-node[data-node-id="rev"]').click(); 0`);
  await waitFor(() => evaluate(`/Antigravity|agy|Gemini/.test(${card}?.querySelector('.run-chip[data-node-id="rev"] .run-chip-model')?.textContent ?? '')`), 'fallback chip');
  assert.equal(await evaluate(`${card}.querySelector('.run-chip[data-node-id="rev"] .run-chip-detail').textContent`), 'Codex 한도 5%로 대체');
  assert.equal(await evaluate(`!!${card}.querySelector('.run-card-primary[data-action="reassign"]')`), true, '막힌 노드의 첫 동작이 주 동작');

  // 사용자가 다른 CLI(codex)를 고르면 고정되어 시작한다(여유 5%여도 고른 값이 먼저).
  assert.equal(await evaluate(`hermitDag.reassign(${JSON.stringify(runId)}, 'impl', 'codex').ok`), true);
  await waitFor(() => evaluate(`!!${node('impl')}.taskId`), 'reassigned node launched', 60000);
  assert.deepEqual(await evaluate(`[${node('impl')}.assignment.provider, ${node('impl')}.assignment.reason, ${node('impl')}.pinned]`), ['codex', 'pinned', true]);
  // U6-B: 정책 권한(implement → acceptEdits)이 작업과 시작하는 터미널에 실린다(CLI가 못 받으면 원한 권한으로 남는다).
  assert.equal(await evaluate(`findTaskById(${node('impl')}.taskId).permission`), 'acceptEdits');
  const implPane = `taskSessionInfo(${node('impl')}.taskId)?.pane`;
  await waitFor(() => evaluate(`(${implPane}?.launchPermission ?? ${implPane}?.wantedPermission) === 'acceptEdits'`), 'permission reaches the pane', 30000);

  await evaluate(`hermitDag.abortRun(${JSON.stringify(runId)}); localStorage.removeItem('hermit-agent-policy-v1'); hermitAgentUsage.setDataForTest({ claude: null, codex: null, agy: null }); true`);
  // 이 시험이 띄운 worktree 작업 탭을 탭만 닫는다. 남겨 두면 뒤 시나리오가 닫을 때 정리 확인 대화상자가 열려 멈춘다.
  await evaluate(`(async () => { const task = findTaskById(${node('impl')}.taskId); if (task && openTasks.has(task.id)) await closeWorkTab(task, { confirm: false }); return true; })()`);
};
