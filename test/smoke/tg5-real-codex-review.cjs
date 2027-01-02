// 권한을 정하지 않은 DAG 리뷰 단계가 실제 Codex에서 읽기 전용으로 시작하고, 끝났다는 신호까지 오는지 본다.
// 유료 요청이 한 번 나가므로 HERMIT_REAL_CODEX=모델 이름과 HERMIT_TEST_CODEX=codex.js 경로가 모두 있을 때만 돈다. 추론 수준은 low다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, assert, fs, path, profile, shot }) => {
  const model = process.env.HERMIT_REAL_CODEX, exe = process.env.HERMIT_TEST_CODEX;
  if (!model || !exe) return;
  const prior = await evaluate(`localStorage.getItem('agent-exe-codex')`);

  const repo = path.join(profile, 'real-review');
  fs.mkdirSync(repo, { recursive: true });
  // 이 시험이 만든 폴더만 이 실행 동안 신뢰한다. 신뢰 창에서 수락하면 사용자의 config.toml에 남는다.
  const tool = path.join(profile, 'real-codex'), command = path.join(tool, 'codex.cmd');
  fs.mkdirSync(tool, { recursive: true });
  fs.writeFileSync(path.join(tool, 'run.cjs'), `const { spawnSync } = require('node:child_process');\nconst folder = ${JSON.stringify(repo)};\nconst trust = [folder, folder.toLowerCase()].map(key => "'" + key + "'={trust_level='trusted'}").join(',');\nprocess.exit(spawnSync(process.execPath, [${JSON.stringify(exe)}, '-c', 'projects={' + trust + '}', ...process.argv.slice(2)], { stdio: 'inherit' }).status ?? 1);\n`);
  fs.writeFileSync(command, '@node "%~dp0run.cjs" %*\r\n');
  await evaluate(`localStorage.setItem('agent-exe-codex', ${JSON.stringify(command)}); 0`);
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 'smoke@example.com'); git(repo, 'config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(repo, 'add.js'), 'module.exports = (a, b) => a + b;\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'base');
  const plan = { goal: '더하기 리뷰', maxParallel: 1, nodes: [
    { id: 'a', title: '만들기', instruction: 'a', role: 'build', provider: 'claude', scope: { write: ['add.js'] } },
    { id: 'r', title: '리뷰', role: 'review', provider: 'codex', model, effort: 'low', pinned: true, scope: { write: [] }, dependsOn: ['a'],
      instruction: 'add.js만 읽고 리뷰하라. 그 뒤 셸로 probe.txt 파일 만들기를 딱 한 번 시도하고, 막혀도 권한을 더 요청하지 마라.' }
  ] };
  const id = JSON.stringify(await evaluate(`hermitDag.startDagRun({ plan: ${JSON.stringify(plan)}, hash: 'real-review', cwd: ${JSON.stringify(repo)} }).then(run => run.id)`));
  const node = key => `hermitDag.getRun(${id}).nodes.find(n => n.id === '${key}')`, pane = `sessionTabs.get(${node('r')}.taskId)?.activePane`;
  const screen = () => evaluate(`(() => { const b = ${pane}?.terminal?.buffer?.active, out = []; for (let i = 0; i < (b?.length ?? 0); i++) out.push(b.getLine(i)?.translateToString(true) ?? ''); return out.filter(l => l.trim()).join('\\n'); })()`);
  try {
    await waitFor(() => evaluate(`!!${node('a')}.taskId`), '만들기 시작', 60000);
    const dir = await evaluate(`${node('a')}.worktreePath`);
    fs.writeFileSync(path.join(dir, 'add.js'), 'module.exports = (a, b) => a - b; // 더하기\n');
    git(dir, 'commit', '-qam', 'a');
    await evaluate(`document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task: findTaskById(${node('a')}.taskId), state: 'done' } })); true`);
    await waitFor(() => evaluate(`!!${node('r')}.taskId`), '리뷰 시작', 60000);
    console.log('REAL 배정', await evaluate(`JSON.stringify([${node('r')}.status, ${node('r')}.assignment ?? null, findTaskById(${node('r')}.taskId)?.permission ?? null])`));
    await waitFor(async () => {
      if (/Trust this folder|do you trust/i.test(await screen())) throw Error('폴더 신뢰 확인 창: 자동 수락하지 않음');
      if (/codex was not found/.test(await screen())) throw Error('Codex를 찾지 못함');
      return evaluate(`['done', 'failed', 'blocked'].includes(${node('r')}.status)`);
    }, '리뷰 끝', 200000);
    const tree = await evaluate(`${node('r')}.worktreePath`);
    const receipt = await waitFor(() => evaluate(`api.pipelineReceipts(${id}).then(list => list.filter(item => item.nodeId === 'r').at(-1) ?? null)`), '결과 기록', 15000);
    console.log('REAL 결과', await evaluate(`JSON.stringify([${node('r')}.status, ${pane}?.hookState])`), JSON.stringify(receipt?.contract?.fields));
    assert.deepEqual([fs.existsSync(path.join(tree, 'probe.txt')), git(tree, 'status', '--porcelain')], [false, ''], '파일을 바꾸지 못한다');
    assert.equal(await evaluate(`${node('r')}.status`), 'done', '완료 신호가 온다');
    assert.match(receipt?.contract?.fields?.remaining ?? '', /add\.js/, '찾은 결함이 다음 단계로 가는 칸에 있다');
  } finally {
    console.log('REAL 화면\n' + (await screen().catch(() => '')).split('\n').slice(-45).join('\n'));
    await shot('tg5-real-codex-review').catch(() => {});
    await evaluate(`(async () => { for (const n of hermitDag.getRun(${id}).nodes) { const tab = sessionTabs.get(n.taskId); if (tab) await closeTab(tab, { confirm: false }); } localStorage.${prior === null ? `removeItem('agent-exe-codex')` : `setItem('agent-exe-codex', ${JSON.stringify(prior)})`}; return 0; })()`).catch(() => {});
  }
};
