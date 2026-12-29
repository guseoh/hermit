// F2·F3: 막힌 까닭과 승인이 다르게 보이고, 끊긴 실행이 '기다리는 일'에 남았다가 닫으면 내려간다.
module.exports = async ({ evaluate, command, waitFor, shot, assert, fixtures }) => {
  const at = Date.now(), cwd = JSON.stringify(fixtures[0].cwd), task = JSON.stringify(fixtures[0].id);
  const cut = `pipe-${at}-cut`, stuck = `pipe-${at}-stuck`;
  const row = text => `[...document.querySelectorAll('.sn-need-row')].find(row => row.innerText.includes(${JSON.stringify(text)}))`;
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    // 두 시간 전에 끊긴 파이프라인(단계는 running으로 저장돼 있다)과, 충돌과 승인으로 막힌 DAG.
    await evaluate(`Promise.all([
      api.pipelineSave({ id: ${JSON.stringify(cut)}, goal: '끊긴 로그인 수정', cwd: ${cwd}, status: 'interrupted', currentIndex: 0, updatedAt: ${at - 7200000},
        steps: [{ id: 's1', title: '구현', kind: 'agent', provider: 'claude', status: 'running', attempts: 1, taskId: ${task} }] }),
      api.pipelineSave({ version: 3, kind: 'dag', id: ${JSON.stringify(stuck)}, goal: '결제 정리', cwd: ${cwd}, status: 'blocked', order: ['a', 'b'], levels: [['a', 'b']],
        nodes: [{ id: 'a', title: '충돌난 단계', instruction: 'x', scope: { write: ['a/**'] }, status: 'blocked', blockedReason: 'conflict', conflictFiles: ['a/1.js', 'a/2.js'], attempt: 1 },
          { id: 'b', title: '승인할 단계', instruction: 'x', scope: { write: ['b/**'] }, gate: true, status: 'blocked', blockedReason: 'gate' }] })
    ]).then(() => Promise.all([hermitOrchestrator.restore(), hermitDag.restore()])).then(() => { tasksSidebar(); return true; })`);
    await evaluate(`document.querySelector('.sn-need-more[aria-expanded=false]')?.click(); 0`);
    await waitFor(() => evaluate(`!!${row('끊긴 로그인 수정')} && !!${row('충돌난 단계')} && !!${row('승인할 단계')}`), 'three waiting rows');
    const text = name => evaluate(`${row(name)}.innerText`);
    const buttons = name => evaluate(`[...${row(name)}.querySelectorAll('button')].map(button => button.textContent.trim())`);
    assert.match(await text('충돌난 단계'), /충돌한 파일 2개/);
    assert.match(await text('충돌난 단계'), /worktree에서 충돌을 해결/);
    assert.doesNotMatch(await text('충돌난 단계'), /승인/);
    assert.ok(!(await buttons('충돌난 단계')).includes('시작 승인'));
    assert.ok((await buttons('승인할 단계')).includes('시작 승인'));
    assert.match(await text('끊긴 로그인 수정'), /끊김/);
    assert.ok((await buttons('끊긴 로그인 수정')).includes('닫기'));
    assert.match(await evaluate(`document.getElementById('status-attention').innerText`), /^확인 필요 \d+/);
    await shot('zz-run-attention');
    await evaluate(`hermitControl.open({ view: 'flow' }); 0`);
    await waitFor(() => evaluate(`document.querySelector('.ct-run')?.closest('.workspace-content, body').innerText.includes('끊긴 로그인 수정')`), 'interrupted run in control');
    await shot('zz-run-attention-control');

    await evaluate(`hermitControl.close(); 0`); // 관제가 열려 있는 동안 왼쪽은 한 줄이다
    await waitFor(() => evaluate(`!!${row('끊긴 로그인 수정')}`), 'rows back');
    await evaluate(`[...${row('끊긴 로그인 수정')}.querySelectorAll('button')].find(button => button.textContent.trim() === '닫기').click(); 0`);
    await waitFor(() => evaluate(`!${row('끊긴 로그인 수정')}`), 'dismissed row gone');
    await waitFor(() => evaluate(`api.pipelineList().then(list => { const run = list.find(item => item.id === ${JSON.stringify(cut)}); return run?.status === 'interrupted' && Boolean(run.dismissed); })`), 'dismissal saved, status kept');
  } finally {
    await evaluate(`Promise.resolve().then(() => hermitOrchestrator.removeRun(${JSON.stringify(cut)})).then(() => hermitDag.removeRun(${JSON.stringify(stuck)})).catch(() => {}).then(() => { tasksSidebar(); return true; })`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
