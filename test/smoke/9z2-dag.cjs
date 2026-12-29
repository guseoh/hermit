// U5: DAG 실행 끝에서 끝까지(가짜 에이전트). 노드 a·b를 동시에 열고, b는 커밋 안 한 변경으로 막혔다가 [Hermit이 커밋]으로 풀고,
// c(← a, b)는 두 결과를 받은 worktree에서 범위 밖 파일을 바꿔 막혔다가 받아들인다. 끝나면 통합 브랜치를 기준 브랜치에 fast-forward.
// 에이전트 CLI는 뜨지 않으므로(없는 실행 파일) 노드 완료는 작업 세션의 Stop 훅과 같은 hermit-agent-hook 이벤트로 흉내 낸다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ ui, evaluate, waitFor, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'dag-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'smoke@example.com');
  git(repo, 'config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');

  const plan = { goal: 'smoke DAG', maxParallel: 2, nodes: [
    { id: 'a', title: 'A', instruction: 'a 만들기', scope: { write: ['a/**'] } },
    { id: 'b', title: 'B', instruction: 'b 만들기', scope: { write: ['b/**'] } },
    { id: 'c', title: 'C', instruction: 'c 만들기', scope: { write: ['c/**'] }, dependsOn: ['a', 'b'] }
  ] };
  const runId = await evaluate(`hermitDag.startDagRun({ plan: ${JSON.stringify(plan)}, hash: 'smoke-dag', cwd: ${JSON.stringify(repo)} }).then(run => run.id)`);
  const run = `hermitDag.getRun(${JSON.stringify(runId)})`;
  const node = id => `${run}.nodes.find(n => n.id === ${JSON.stringify(id)})`;
  const done = id => evaluate(`(() => { const n = ${node(id)}; document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task: findTaskById(n.taskId), state: 'done' } })); return true; })()`);
  const write = async (id, file, text) => {
    const dir = await evaluate(`${node(id)}.worktreePath`);
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
    return dir;
  };

  await waitFor(() => evaluate(`!!(${node('a')}.taskId && ${node('b')}.taskId)`), 'a and b launched together', 60000);
  assert.equal(await evaluate(`${node('c')}.status`), 'pending', 'c는 a·b를 기다린다');
  assert.match(await evaluate(`findTaskById(${node('a')}.taskId).worktree.branch`), /^agent\//, '노드 작업 세션은 노드 worktree를 쓴다');

  // U5-F: 패널 머리의 단계, 왼쪽 리드 묶음(노드 터미널 두 줄), 오케스트레이션 DAG 칸.
  const id = JSON.stringify(runId);
  const flowOf = nodeId => evaluate(`(() => { const { tab } = taskSessionInfo(${node(nodeId)}.taskId), area = tab.workArea; if (area.current !== tab) activateWorkAreaTab(tab); hermitPaneHead.sync(area); const flow = area.panel.querySelector('.ph-flow'); return flow && !flow.hidden ? flow.textContent : null; })()`);
  await waitFor(async () => /^1\/3 A$/.test(await flowOf('a') ?? ''), '패널 머리의 단계(1/3 A)');
  const group = `document.querySelector('#side-next .sn-run[data-pipeline-group="' + ${id} + '"]')`;
  await waitFor(() => evaluate(`${group}?.querySelectorAll('.sn-stage[data-terminal-row]').length === 2`), 'left dag group with two threads');
  assert.match(await evaluate(`${group}.querySelector('.sn-steps').textContent`), /1\/3 A/, '몇 번째 단계인지');
  await evaluate(`hermitDagView.show(${id}); true`);
  const dagCard = `document.querySelector('.dag-run[data-run-id="' + ${id} + '"]')`;
  // 갈라지는 실행은 칩 줄 대신 흐름 그래프로 보인다. 단마다 한 줄이다.
  await waitFor(() => evaluate(`new Set([...${dagCard}?.querySelectorAll('.run-graph-node') ?? []].map(n => n.style.top)).size === 2`), 'orchestration dag graph with two levels');
  assert.deepEqual(await evaluate(`[...${dagCard}.querySelectorAll('.run-graph-node')].map(n => n.dataset.nodeId)`), ['a', 'b', 'c']);
  assert.equal(await evaluate(`${dagCard}.querySelectorAll('.run-graph-map > svg path').length`), await evaluate(`hermitDag.getRun(${id}).nodes.reduce((sum, n) => sum + (n.dependsOn?.length ?? 0), 0)`), '의존 관계마다 선 하나');
  assert.equal(await evaluate(`${dagCard}.querySelector('.run-card-kind').textContent`), '리드 계획');

  assert.deepEqual(await evaluate(`(() => {
    [...${dagCard}.querySelectorAll('button')].find(b => b.textContent.includes('의존 관계')).click();
    const map = document.querySelector('.exec-map-dialog');
    try {
      map.querySelector('.exec-map-detail button[data-id="c"]').click();
      const next = document.activeElement.dataset.id;
      map.querySelector('.exec-map-detail button[data-id="b"]').click();
      return [next, document.activeElement.dataset.id];
    } finally { map.close(); }
  })()`), ['c','b']);

  // 다음 노드가 저절로 시작돼도 보던 화면(실행 카드)과 포커스는 그대로다.
  await evaluate('window.__dagSeen = workAreaFor().current; 0');

  // a: 커밋하고 끝.
  const aDir = await write('a', 'a/x.txt', 'a\n');
  git(aDir, 'add', '-A');
  git(aDir, 'commit', '-qm', 'a');
  await done('a');
  await waitFor(() => evaluate(`${node('a')}.status === 'done'`), 'a done', 30000);

  // b: 커밋하지 않고 끝 → 막힘 → [Hermit이 커밋] → 완료.
  await write('b', 'b/x.txt', 'b\n');
  await done('b');
  await waitFor(() => evaluate(`${node('b')}.blockedReason === 'uncommitted'`), 'b blocked: uncommitted', 30000);
  assert.equal(await evaluate(`${run}.status`), 'blocked');
  // 실행 카드의 [Hermit이 커밋] 단추로 푼다.
  await waitFor(() => evaluate(`!!${dagCard}?.querySelector('[data-action="commit"]')`), 'commit button on card');
  await evaluate(`${dagCard}.querySelector('[data-action="commit"]').click(); true`);
  await waitFor(() => evaluate(`${node('b')}.status === 'done'`), 'b done after commit', 30000);

  // c: a·b 결과가 합쳐진 worktree. 범위 밖(README.md)도 바꿔 막힘 → 받아들이기 → 완료.
  await waitFor(() => evaluate(`!!${node('c')}.taskId`), 'c launched', 60000);
  assert.equal(await evaluate('workAreaFor().current === window.__dagSeen'), true, '저절로 시작한 노드가 보던 탭을 바꾸지 않는다');
  assert.equal(await evaluate('hermitControl.isOpen()'), true, '저절로 시작한 노드가 보던 관제를 닫지 않는다');
  assert.ok(await evaluate(`(() => { const { tab, pane } = taskSessionInfo(${node('c')}.taskId); const seen = tab.workArea.current?.activePane;
    return tab.host.hidden && pane.terminal.cols > 20 && (!seen || tab.workArea.current.panes.length > 1 || pane.terminal.cols === seen.terminal.cols); })()`), '뒤에서 연 터미널도 그 칸의 크기로 시작한다');
  const cDir = await evaluate(`${node('c')}.worktreePath`);
  assert.ok(fs.existsSync(path.join(cDir, 'a', 'x.txt')) && fs.existsSync(path.join(cDir, 'b', 'x.txt')), 'c worktree에 a·b 결과가 있다');
  await write('c', 'c/x.txt', 'c\n');
  fs.appendFileSync(path.join(cDir, 'README.md'), 'c\n');
  git(cDir, 'add', '-A');
  git(cDir, 'commit', '-qm', 'c');
  await done('c');
  await waitFor(() => evaluate(`${node('c')}.blockedReason === 'scope'`), 'c blocked: scope', 30000);
  assert.deepEqual(await evaluate(`${node('c')}.scopeViolations`), ['README.md']);
  assert.deepEqual(await evaluate(`${node('c')}.changed.slice().sort()`), ['README.md', 'c/x.txt'], 'a·b에서 합친 파일은 c의 변경이 아니다');
  // 오케스트레이션 카드의 [범위 밖 받아들이기] 단추로 푼다.
  const acceptBtn = `${dagCard}?.querySelector('.run-card-primary[data-action="accept-scope"]')`;
  await waitFor(() => evaluate(`!!${acceptBtn}`), 'accept scope button on card');
  await evaluate(`${acceptBtn}.click(); true`);
  await waitFor(() => evaluate(`${node('c')}.status === 'done'`), 'c done', 30000);

  // 통합 → 기준 브랜치 fast-forward.
  await waitFor(() => evaluate(`${run}.integration?.status === 'ready'`), 'integration ready', 60000);
  const merged = await evaluate(`hermitDag.mergeIntoBase(${JSON.stringify(runId)})`);
  assert.deepEqual([merged.ok, merged.mode], [true, 'ff']);
  for (const file of ['a/x.txt', 'b/x.txt', 'c/x.txt']) assert.ok(fs.existsSync(path.join(repo, file)), file + ' merged into main');
  assert.equal(await evaluate(`${run}.status`), 'completed');

  // 저장: v2 폴더 형식, 노드 결과 기록 3개(각 첫 시도).
  await waitFor(() => evaluate(`hermitDag.receipts(${JSON.stringify(runId)}).then(list => list.length === 3)`), 'three receipts');
  assert.deepEqual(await evaluate(`hermitDag.receipts(${JSON.stringify(runId)}).then(list => list.map(r => r.nodeId + ':' + r.result))`), ['a:ok', 'b:ok', 'c:ok']);
  await waitFor(() => evaluate(`api.pipelineList().then(list => list.some(r => r.id === ${JSON.stringify(runId)} && r.kind === 'dag' && r.status === 'completed'))`), 'saved dag run');
  assert.equal(await evaluate('hermitOrchestrator.getRuns().every(r => Array.isArray(r.steps))'), true, '단계형 목록에 DAG 실행이 섞이지 않는다');

};
