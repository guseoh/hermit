// 대표 상태(재설계 4.3): 같은 사실을 목록·탭·패널 머리·관제가 같은 이름과 기호로 보인다. 적용 규칙과 실행 프로필의 증거 요구도 본다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const before = await evaluate('[...tabs.keys()]');
  const cwd = JSON.stringify(fixtures[1].cwd), at = Date.now(), dag = `pipe-${at}-rules`;
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`toggleSidebar('workspaces-panel', false); 0`);
    const id = JSON.stringify(await evaluate(`newShellTab(${cwd}).then(pane => pane.id)`));
    await waitFor(() => evaluate(`!!panes.get(${id}).shellReady`), 'shell');
    await evaluate(`(() => { const p = panes.get(${id}); p.launcher = 'claude'; p.agentState = 'started'; p.agentName = 'claude'; p.runId = 'state-run'; delete p.tab.profileId; activateWorkAreaTab(p.tab); return 0; })()`);
    const show = async (hook, run = {}, pane = {}) => {
      await evaluate(`(() => { const p = panes.get(${id}); Object.assign(p, { hookState: ${JSON.stringify(hook)}, unseenDone: false }, ${JSON.stringify(pane)});
        liveRuns.set('state-run', { id: 'state-run', agent: 'claude', hook: true, status: ${JSON.stringify(hook ?? 'running')}, prompt: { text: '환불 재시도 넣기' }, tools: [], files: [], startedAt: Date.now() - 900000, turnStartedAt: Date.now() - 600000, lastEventAt: Date.now(), ...${JSON.stringify(run)} });
        tasksSidebar(); refreshTabGlyphs(); hermitPaneHead.schedule(); return 0; })()`);
      await sleep(250);
      return evaluate(`(() => { const p = panes.get(${id}), item = paneItem(p), glyph = node => [...(node?.querySelector('svg.status-svg, svg[class*=status-svg-]')?.classList ?? [])].find(name => name.startsWith('status-svg-'))?.slice(11) ?? null;
        const row = document.querySelector('.sn-row[data-id=' + JSON.stringify(p.id) + ']') ?? [...document.querySelectorAll('.sn-row')].find(node => node.textContent.includes('환불 재시도'));
        return { name: hermitWorkState.workStateText(item), row: glyph(row), tab: glyph(document.querySelector('.work-tab[data-pane-id=' + JSON.stringify(p.id) + ']')), head: p.tab.workArea.panel.querySelector('.ph-text')?.textContent, kind: p.tab.workArea.panel.querySelector('.pane-head').dataset.kind }; })()`);
    };
    const working = await show('working');
    assert.deepEqual([working.name, working.row, working.tab], ['작업 중', 'working', 'working'], JSON.stringify(working));
    const lost = await show('working', { lastEventAt: at - 7 * 60000 });
    assert.match(lost.name, /^확인 안 됨 · 마지막 신호 7분 전$/);
    assert.deepEqual([lost.row, lost.tab, lost.kind], ['unconfirmed', 'unconfirmed', 'unconfirmed'], JSON.stringify(lost));
    assert.match(lost.head, /마지막 신호/);
    await shot('zz-3-unconfirmed');
    const long = await show('working', { lastEventAt: at - 7 * 60000, tools: [{ id: 't', name: 'Bash', detail: 'npm test', at: at - 7 * 60000, done: false }] });
    assert.equal(long.row, 'working', '끝나지 않은 도구가 있으면 긴 시험이다: ' + JSON.stringify(long));

    // 관제도 같은 이름으로 센다.
    await show('working', { lastEventAt: at - 7 * 60000 });
    await evaluate(`hermitControl.open({ view: 'status' }); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('.ct-count[data-state=unconfirmed]')`), 'control counts unconfirmed');
    await shot('zz-3-control');

    // 적용 규칙: 실제로 강제하는 것과 아닌 것을 나눠 적는다.
    await evaluate(`api.pipelineSave({ version: 3, kind: 'dag', id: ${JSON.stringify(dag)}, goal: '결제 정리', cwd: ${cwd}, status: 'blocked', repairLimit: 3, order: ['a', 'b'], levels: [['a'], ['b']],
      nodes: [{ id: 'a', title: '환불 고치기', instruction: 'x', provider: 'claude', scope: { write: ['a/**'] }, verify: { profile: 'unit', required: true }, gate: true, status: 'blocked', blockedReason: 'gate' },
        { id: 'b', title: '문서 고치기', instruction: 'x', provider: 'codex', dependsOn: ['a'], status: 'pending' }] }).then(() => hermitDag.restore()).then(() => { window.openOrchestration(); return true; })`);
    await waitFor(() => evaluate(`!!document.querySelector('.run-rules')`), 'rules box');
    // 펼치거나 접은 직후, toggle 사건이 오기 전에 카드를 다시 그려도 방금 누른 대로 남는다.
    const pressThenRedraw = () => evaluate(`(async () => { const box = document.querySelector('.run-rules'); let toggled = false; box.addEventListener('toggle', () => { toggled = true; });
      box.querySelector('summary').click(); await null; hermitOrchestrationView.reveal(${JSON.stringify(dag)});
      const next = document.querySelector('.run-rules'); return { pressed: box.open, redrawn: next !== box, toggled, open: next.open }; })()`);
    assert.deepEqual(await pressThenRedraw(), { pressed: true, redrawn: true, toggled: false, open: true }, '펼친 직후 다시 그려도 펼친 채로');
    assert.deepEqual(await pressThenRedraw(), { pressed: false, redrawn: true, toggled: false, open: false }, '접은 직후 다시 그려도 접힌 채로');
    await evaluate(`(() => { const box = document.querySelector('.run-rules'); box.open = true; box.scrollIntoView({ block: 'center' }); return 0; })()`);
    const rules = await evaluate(`document.querySelector('.run-rules').innerText`);
    for (const text of [/지휘\s+Hermit/, /쓰기 범위\s+1단계 지정/, /끝난 뒤 확인/, /필수 검사\s+unit/, /자동 고침\s+0\/3번 씀/]) assert.match(rules, text);
    await shot('zz-3-rules');

    // 실행 프로필: 시험 건수까지 확인.
    await evaluate(`showRunProfiles(${cwd}); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('.tool-check input')`), 'needs check');
    const check = await evaluate(`(() => { const label = document.querySelector('.tool-check'), box = label.querySelector('input').getBoundingClientRect(), all = label.getBoundingClientRect(); return { box: Math.round(box.width), height: Math.round(all.height) }; })()`);
    assert.ok(check.box <= 16 && check.height <= 24, JSON.stringify(check));
    await shot('zz-3-profile');
    await evaluate('toolsDialog.close(); 0');
  } finally {
    await evaluate(`(async () => { document.querySelector('dialog[open]')?.close(); liveRuns.delete('state-run'); await hermitDag.removeRun(${JSON.stringify(dag)}); for (const [key, tab] of [...tabs]) if (!${JSON.stringify(before)}.includes(key)) await closeTab(tab, { confirm: false }); return true; })().catch(() => false)`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
