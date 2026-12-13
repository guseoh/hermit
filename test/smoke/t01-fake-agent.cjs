// T01: 가짜 에이전트 CLI가 실제 PTY·prompt.ps1·훅 파이프를 거쳐 동작하는지(다른 시나리오의 기반).
const { setupFakeAgent } = require('../fake-agent.cjs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

module.exports = async ({ evaluate, waitFor, assert, profile }) => {
  const fake = setupFakeAgent(profile, 'fake-t01');
  const cwd = JSON.stringify(profile);
  const paneId = await evaluate(`openWorkspace(${cwd}, 'claude', undefined, ${JSON.stringify(fake.executable('claude'))}).then(pane => pane.id)`);
  await waitFor(() => fake.events('ready').length === 1, 'fake claude ready', 30000);
  const start = fake.events('start')[0];
  assert.equal(start.pane, paneId, '앱이 준 패인 ID가 CLI 환경에 있다');
  assert.match(start.run ?? '', /^[0-9a-f-]{36}$/, 'prompt.ps1이 실행 ID를 준다');
  assert.ok(start.args.includes('--settings'), 'Claude 훅 설정 인수가 붙는다');
  await waitFor(() => evaluate(`panes.get(${JSON.stringify(paneId)})?.runId === ${JSON.stringify(start.run)}`), 'pane run id matches CLI run', 15000);

  // 붙여넣기 + 제출이 정확히 한 번 CLI에 들어가고, 훅으로 턴 시작·끝이 돌아온다.
  await evaluate(`window.ptyBridge.pasteToActiveTerminal('가짜 CLI 한 줄', { pane: panes.get(${JSON.stringify(paneId)}), submit: true, label: '시험' })`);
  try { await waitFor(() => fake.submits().length === 1, 'fake submit', 15000); }
  catch (error) { console.log(JSON.stringify(fake.log(), null, 1)); console.log(await evaluate(`(() => { const p = panes.get(${JSON.stringify(paneId)}); const b = p.terminal.buffer.active; let out = []; for (let i = Math.max(0, b.length - 15); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true)); return out.join('\\n'); })()`)); throw error; }
  assert.deepEqual(fake.submits(), ['가짜 CLI 한 줄']);
  await waitFor(() => fake.events('hook').filter(entry => entry.hook === 'claude-stop' && entry.sent).length === 1, 'stop hook sent', 15000);
  await waitFor(() => evaluate(`panes.get(${JSON.stringify(paneId)})?.hookState === 'done'`), 'hook state done', 10000);

  // T02: 실행 기록에 턴이 따로 남고, PTY 실행 세대(hermit runtime)에 같은 실행 ID가 적힌다.
  const run = (await evaluate('api.runsList()')).find(item => item.id === start.run);
  assert.ok(run, '실행 기록');
  assert.equal(run.executionId, start.run);
  assert.deepEqual(run.turns.map(turn => [turn.index, turn.status]), [[1, 'done']]);
  const info = await evaluate('api.statusInfo()');
  const runtimeOut = await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', info.script, 'runtime', '-Json'],
    { encoding: 'utf8', env: { ...process.env, HERMIT_STATUS_FILE: info.file } });
  const snapshot = JSON.parse(runtimeOut.stdout.replace(/^\uFEFF/, ''));
  const lease = snapshot.executions.find(entry => entry.kind === 'pty' && entry.id === paneId);
  assert.equal(lease?.executionId, start.run, 'PTY 실행 세대에 에이전트 실행 ID');
  assert.equal(lease?.turnId, run.turns[0].turnId);

  // /exit → CLI 종료, 셸은 남는다(returned).
  await evaluate(`window.ptyBridge.pasteToActiveTerminal('/exit', { pane: panes.get(${JSON.stringify(paneId)}), submit: true, label: '종료' })`);
  await waitFor(() => fake.events('exit').length === 1, 'fake exit', 15000);
  await waitFor(() => evaluate(`panes.get(${JSON.stringify(paneId)})?.agentState === 'returned'`), 'agent returned to shell', 15000);
  await evaluate(`closeTab(panes.get(${JSON.stringify(paneId)}).tab, { confirm: false }).then(() => true)`);
};
