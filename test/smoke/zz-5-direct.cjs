// 설계 v3 §7.2: 셸 없이 띄운 에이전트. 시작·훅·종료가 PowerShell을 거친 실행과 같은 뜻으로 한 번씩만 처리되고,
// 끝난 칸에는 기록과 다시 시작·셸 열기가 남으며, 래퍼뿐인 CLI는 PowerShell로 되돌린다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, profile }) => {
  const fake = setupFakeAgent(profile, '직접 실행');
  const wrapper = setupFakeAgent(profile, 'fake-wrapper');
  // npm 설치본과 같은 모양: claude.cmd 옆 node_modules의 package.json이 진입점을 가리킨다.
  const pack = path.join(fake.dir, 'node_modules', '@anthropic-ai', 'claude-code');
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'package.json'), JSON.stringify({ bin: { claude: 'cli.js' } }));
  fs.writeFileSync(path.join(pack, 'cli.js'), "process.argv.splice(2, 0, 'claude'); require('../../../fake-agent.cjs');\n");
  const q = JSON.stringify;
  const pane = id => `panes.get(${q(id)})`;
  const open = (exe, session) => evaluate(`openWorkspace(${q(profile)}, 'claude', ${session ? q({ id: session }) : 'undefined'}, ${q(exe)}, workAreaFor()).then(pane => pane.id)`);
  const conversation = 'ec33ebf9-0cba-4100-8142-c61503f6c587';
  const type = (id, text) => evaluate(`window.ptyBridge.pasteToActiveTerminal(${q(text)}, { pane: ${pane(id)}, submit: true, label: '시험' })`);
  const run = async id => (await evaluate('api.runsList()')).find(item => item.id === id);
  const before = await evaluate(`({ tabs: [...tabs.keys()], exe: localStorage.getItem('agent-exe-claude'), ui: hermitUi.get() })`);
  try {
    await evaluate(`hermitUi.set('next'); hermitTerminalConfig.update({ directAgent: true }); localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))});
      window.__ends = []; api.onRunUpdate((run, change) => { if (run.status === 'ended') __ends.push([run.paneId, run.endReason, run.exitCode]); });
      window.__returned = []; document.addEventListener('workbench-agent-returned', window.__onReturned = event => __returned.push(event.detail)); 0`);

    // 1) 시작: 실행 ID·훅·패인 상태가 PowerShell을 거친 실행과 같다.
    const first = await open(fake.executable('claude'), conversation);
    await waitFor(() => fake.events('ready').length === 1, 'direct ready', 30000);
    const start = fake.events('start')[0];
    assert.equal(await evaluate(`${pane(first)}.direct`), start.run, '창과 CLI가 같은 실행 ID를 안다');
    assert.equal(await evaluate(`${pane(first)}.agentState`), 'started');
    assert.ok(start.args.includes('--settings'), '훅 설정 인자');
    await waitFor(() => evaluate(`${pane(first)}.runId === ${q(start.run)}`), 'run recorded', 15000);
    await type(first, '한글 "따옴표" 요청');
    await waitFor(() => evaluate(`${pane(first)}.hookState === 'done'`), 'turn done', 20000);
    assert.deepEqual(fake.submits(), ['한글 "따옴표" 요청']);

    // 2) 정상 종료: 기록이 남고, 끝 처리는 한 번이다.
    await type(first, '/exit');
    await waitFor(() => evaluate(`Boolean(${pane(first)}.section.querySelector('.pane-ended'))`), 'ended bar', 15000);
    await waitFor(async () => (await run(start.run))?.status === 'ended', 'run ended', 10000);
    const ended = await run(start.run);
    assert.deepEqual([ended.endReason, ended.exitCode], ['exited', 0]);
    assert.deepEqual(await evaluate(`__ends.filter(row => row[0] === ${q(first)})`), [[first, 'exited', 0]], '실행 기록의 끝은 한 번');
    assert.deepEqual(await evaluate(`__returned.filter(id => id === ${q(first)})`), [first], '복귀 처리는 한 번');
    assert.equal(await evaluate(`Boolean(${pane(first)}.failure)`), false, '정상 종료는 실패가 아니다');
    assert.equal(await evaluate(`terminalItems().find(item => item.id === ${q(first)}).agent`), 'claude', '셸이 없으므로 끝나도 에이전트 칸이다');
    assert.deepEqual(await evaluate(`[...${pane(first)}.section.querySelectorAll('.pane-ended button')].map(b => b.textContent)`), ['다시 시작', '셸 열기']);
    assert.ok(await evaluate(`paneHistoryText(${pane(first)}).includes('완료 1')`), '대화 기록이 화면에 남는다');
    await shot('zz-5-ended');

    // 3) 다시 시작: 같은 자리에 새 실행이 뜬다.
    await evaluate(`${pane(first)}.section.querySelector('.pane-ended button').click(); 0`);
    await waitFor(() => fake.events('ready').length === 2, 'restarted', 30000);
    const again = fake.events('start')[1];
    assert.notEqual(again.run, start.run);
    assert.equal(again.session, conversation, '같은 대화 ID로 다시 연다');
    await waitFor(() => evaluate(`!${pane(first)}`), 'old pane closed', 10000);
    const second = await evaluate(`[...panes.values()].find(pane => pane.direct === ${q(again.run)})?.id`);
    assert.ok(second);

    // 4) 강제로 닫기: 프로세스가 남지 않고, 완료로 적지 않는다.
    await waitFor(() => evaluate(`${pane(second)}.runId === ${q(again.run)}`), 'second run recorded', 15000);
    await evaluate(`closeTab(${pane(second)}.tab, { confirm: false }).then(() => true)`);
    await waitFor(async () => (await run(again.run))?.status === 'ended', 'killed run ended', 10000);
    assert.notEqual((await run(again.run)).endReason, 'exited');
    await waitFor(() => { try { process.kill(again.pid, 0); return false; } catch { return true; } }, 'process gone', 10000);

    // 5) 시작하자마자 실패: 종료 코드를 보이고 실패로 적는다.
    fake.config({ mode: 'fail-start' });
    const broken = await open(fake.executable('claude'));
    await waitFor(() => evaluate(`Boolean(${pane(broken)}?.section.querySelector('.pane-ended[data-tone=error]'))`), 'failed bar', 20000);
    assert.ok(await evaluate(`Boolean(${pane(broken)}.failure)`), '실패로 표시');
    // 대화 ID를 모르면 이어지는 것처럼 말하지 않는다.
    assert.match(await evaluate(`${pane(broken)}.section.querySelector('.pane-ended').textContent`), /종료 코드 2.*새로 시작/);
    await shot('zz-5-failed');

    // 6) 래퍼(.cmd)뿐이면 PowerShell로 열고 까닭을 알린다. 두 번 띄우지 않는다.
    const viaShell = await open(wrapper.executable('claude'));
    await waitFor(() => wrapper.events('ready').length === 1, 'wrapper ready', 30000);
    assert.equal(await evaluate(`Boolean(${pane(viaShell)}.direct)`), false);
    assert.ok(await evaluate(`recentNotices.some(notice => /PowerShell로 열었습니다/.test(notice.text))`), '까닭을 알린다');
    await type(viaShell, '/exit');
    await waitFor(() => evaluate(`${pane(viaShell)}.agentState === 'returned' && !${pane(viaShell)}.exited`), 'shell remains', 15000);
    assert.equal(wrapper.events('start').length, 1);
  } finally {
    await evaluate(`(async () => { document.removeEventListener('workbench-agent-returned', window.__onReturned); hermitTerminalConfig.update({ directAgent: false });
      ${before.exe === null ? `localStorage.removeItem('agent-exe-claude')` : `localStorage.setItem('agent-exe-claude', ${q(before.exe)})`};
      for (const [key, tab] of [...tabs]) if (!${q(before.tabs)}.includes(key)) await closeTab(tab, { confirm: false }); hermitUi.set(${q(before.ui)}); return true; })().catch(() => false)`);
  }
};
