// DAG 조절: 새 단계 시작 멈추기·이어서, 도는 단계 하나 멈추기, 이번만 다르게 실행.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, assert, fs, path, profile, shot }) => {
  const repo = path.join(profile, 'dag-control');
  fs.mkdirSync(repo, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'smoke@example.com');
  git(repo, 'config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  const plan = { goal: '멈추고 이어 가기', maxParallel: 1, nodes: [
    { id: 'a', title: '만들기', instruction: 'a', role: 'build', provider: 'claude', scope: { write: ['a/**'] } },
    { id: 'b', title: '다듬기', instruction: 'b', role: 'build', provider: 'claude', scope: { write: ['b/**'] }, dependsOn: ['a'] }
  ] };
  const theme = await evaluate(`localStorage.getItem('hermit-theme')`);
  const runId = await evaluate(`hermitDag.startDagRun({ plan: ${JSON.stringify(plan)}, hash: 'smoke-control', cwd: ${JSON.stringify(repo)} }).then(run => run.id)`);
  const id = JSON.stringify(runId), run = `hermitDag.getRun(${id})`, node = key => `${run}.nodes.find(n => n.id === '${key}')`;
  const card = `document.querySelector('.dag-run[data-run-id="' + ${id} + '"]')`;
  const menu = async label => {
    await evaluate(`${card}.querySelector('[aria-haspopup=menu]').click(); true`);
    await waitFor(() => evaluate(`[...document.querySelectorAll('[popover]:popover-open button')].some(b => b.textContent.trim() === ${JSON.stringify(label)})`), '메뉴: ' + label);
    await evaluate(`[...document.querySelectorAll('[popover]:popover-open button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click(); true`);
  };
  const shots = async name => {
    for (const mode of ['light', 'dark']) { await evaluate(`hermitTheme.set('${mode}'); new Promise(r => setTimeout(r, 250))`); await shot?.(`${name}-${mode}`); }
  };
  try {
    await waitFor(() => evaluate(`!!${node('a')}.taskId`), 'a launched', 60000);
    await evaluate(`hermitDagView.show(${id}); true`);
    await waitFor(() => evaluate(`!!${card}`), 'run card');
    await menu('새 단계 시작 멈추기');
    await waitFor(() => evaluate(`/도는 단계 1개는 끝까지/.test(${card}.querySelector('.run-paused')?.textContent ?? '')`), '도는 단계 안내');
    await shots('t34-paused-live');

    const dir = await evaluate(`${node('a')}.worktreePath`);
    fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'a', 'x.txt'), 'a\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'a');
    await evaluate(`document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task: findTaskById(${node('a')}.taskId), state: 'done' } })); true`);
    await waitFor(() => evaluate(`${node('a')}.status === 'done'`), 'a done while paused', 30000);
    await evaluate('new Promise(r => setTimeout(r, 600))');
    assert.deepEqual(await evaluate(`[${node('b')}.attempt, ${node('b')}.taskId ?? null]`), [0, null], '멈춘 동안 다음 단계를 시작하지 않는다');
    await waitFor(() => evaluate(`api.pipelineList().then(list => Boolean(list.find(r => r.id === ${id})?.paused))`), '멈춤이 저장된다');
    await waitFor(() => evaluate(`${card}.querySelector('.run-paused')?.textContent.startsWith('새 단계 멈춤이어서')`), '도는 단계 없음');
    assert.match(await evaluate(`${card}.textContent`), /멈춤/);

    await evaluate(`[...${card}.querySelectorAll('.run-paused button')].find(b => b.textContent === '이어서').click(); true`);
    await waitFor(() => evaluate(`!!${node('b')}.taskId`), 'b launched after resume', 60000);
    const first = await evaluate(`${node('b')}.taskId`);
    await menu('다듬기: 이 단계 멈추기');
    await waitFor(() => evaluate(`${node('b')}.status === 'failed'`), 'b stopped');
    assert.deepEqual(await evaluate(`[${node('b')}.error, ${node('b')}.attempt, ${run}.nodes.length]`), ['중단됨', 1, 2], '멈춘 단계를 저절로 고치지 않는다');

    await menu('다듬기: 이번만 다르게 실행…');
    await waitFor(() => evaluate(`!!document.querySelector('#workbench-tools-dialog[open] select[aria-label="에이전트"]')`), '이번만 창');
    await evaluate(`(() => { const s = document.querySelector('#workbench-tools-dialog select[aria-label="에이전트"]'); s.value = 'codex'; s.dispatchEvent(new Event('change')); return true; })()`);
    await shots('t34-once');
    await evaluate(`[...document.querySelectorAll('#workbench-tools-dialog .tool-actions button')].find(b => b.textContent === '다시 실행').click(); true`);
    await waitFor(() => evaluate(`${node('b')}.attempt === 2 && !!${node('b')}.taskId`), 'b second attempt', 60000);
    assert.deepEqual(await evaluate(`[${node('b')}.assignment.provider, ${node('b')}.assignment.reason, ${node('b')}.provider, ${node('b')}.once ?? null]`), ['codex', 'once', 'claude', null], '계획의 담당은 그대로다');
    await evaluate(`(() => { const task = findTaskById(${JSON.stringify(first)}); if (task) document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task, state: 'done' } })); return true; })()`);
    assert.equal(await evaluate(`${node('b')}.status`), 'running', '멈춘 시도의 늦은 완료가 새 시도를 덮지 않는다');
    await waitFor(() => evaluate(`${card}?.textContent.includes('이번만') || ${run}.events.some(e => e.text.includes('이번만 Codex'))`), '이번만 기록');
  } finally {
    await evaluate(`document.getElementById('workbench-tools-dialog')?.close(); hermitDag.abortRun(${id}); hermitTheme.set(${JSON.stringify(theme)} === 'light' ? 'light' : 'dark'); true`);
  }
};
