// T05: 대상별 알림·이력·이동·오류 상세·좁은 화면. (Windows 알림 클릭은 같은 경로인 hermitNotices.open으로 본다.)
module.exports = async ({ ui, evaluate, command, waitFor, sleep, shot, assert }) => {
  // 1) A·B 같은 오류: 대상이 달라 따로 모이고(A만 10회), 각각 제 대상으로 간다.
  const counts = await evaluate(`(() => {
    const [A, B] = tasks;
    for (let i = 0; i < 10; i++) toast('같은 오류 T05', { kind: 'error', target: { taskId: A.id } });
    toast('같은 오류 T05', { kind: 'error', target: { taskId: B.id } });
    return recentNotices.filter(n => n.text === '같은 오류 T05').map(n => [n.target.taskId === A.id ? 'A' : 'B', n.count, n.action?.label]);
  })()`);
  assert.deepEqual(counts.sort(), [['A', 10, '이동'], ['B', 1, '이동']]);
  await evaluate(`(() => { const item = recentNotices.find(n => n.text === '같은 오류 T05' && n.target.taskId === tasks[1].id); hermitNotices.open(item.id); return 0; })()`);
  await waitFor(() => evaluate(`sessionTabs.get(tasks[1].id)?.workArea?.current === sessionTabs.get(tasks[1].id)`), 'jump to task B', 15000);
  assert.equal(await evaluate(`recentNotices.find(n => n.text === '같은 오류 T05' && n.target.taskId === tasks[1].id).read`), true, '이동하면 읽음');
  await evaluate(`(() => { const item = recentNotices.find(n => n.text === '같은 오류 T05' && n.target.taskId === tasks[0].id); hermitNotices.open(item.id); return 0; })()`);
  await waitFor(() => evaluate(`sessionTabs.get(tasks[0].id)?.workArea?.current === sessionTabs.get(tasks[0].id)`), 'jump to task A', 15000);

  // 2) 알림 이력: 이동·해결 단추.
  const grouped = await evaluate(`(() => {
    for (let i=0; i<3; i++) toast('반복 안내 T05', {historyOnly:true});
    toast('반복 안내 T05', {kind:'error', historyOnly:true});
    return recentNotices.filter(n=>n.text==='반복 안내 T05').map(n=>[n.kind,n.count]);
  })()`);
  assert.deepEqual(grouped, [['error',1],['info',3]]);
  let rows = [];
  // 기록 화면의 '알림'에서 고르면 오른쪽에 같은 단추가 나온다.
  await evaluate('hermitRecords.open({ kind: "notice" }); 0');
  const listed = `[...hermitRecords.view.tab.host.querySelectorAll('.rc-row[data-key^="notice:"]')].filter(row => row.querySelector('.rc-title').textContent.startsWith('같은 오류 T05'))`;
  // 좁은 칸에서는 상세를 열면 가상 목록의 행이 사라진다.
  async function showNoticeList() {
    await evaluate(`(() => { const back = hermitRecords.view.tab.host.querySelector('.rc-back'); if (back?.checkVisibility()) back.click(); return 0; })()`);
    await waitFor(() => evaluate(`${listed}.filter(row => row.checkVisibility()).length === 2`), 'notice records');
  }
  await showNoticeList();
  await evaluate(`${listed}.find(row=>row.textContent.includes('×10')).click();0`);
  assert.match(await evaluate("hermitRecords.view.tab.host.querySelector('.rc-main').textContent"), /10회.*처음.*최근/);
  await shot('notice-repeat');
  await showNoticeList();
  assert.equal(await evaluate(`(() => {
    const row = ${listed}[0], item = hermitNotices.find(row.dataset.key.slice('notice:'.length));
    const id = item.target.taskId, wasClosed = closedTasks.has(id);
    closedTasks.add(id);
    try {
      row.click();
      return ![...hermitRecords.view.tab.host.querySelectorAll('.rc-acts button')].some(b => b.textContent === '이동');
    } finally { if (!wasClosed) closedTasks.delete(id); }
  })()`), true, '닫힌 작업을 알림에서 다시 시작하지 않는다');
  for (const index of [0, 1]) {
    await showNoticeList();
    rows.push(await evaluate(`(() => { ${listed}[${index}].click(); return [...hermitRecords.view.tab.host.querySelectorAll('.rc-acts button')].map(b => b.textContent); })()`));
  }
  // 좁은 칸에서는 목록과 자세히가 번갈아 보인다. 기록을 펼쳐 둔 채 알림 이력을 다시 열면 목록이 나온다.
  const shown = await evaluate(`(() => { const host = hermitRecords.view.tab.host; host.style.width = '480px'; const see = () => [host.querySelector('.rc-side'), host.querySelector('.rc-main')].map(node => getComputedStyle(node).display !== 'none');
    const reading = see(); hermitRecords.open({ kind: 'notice' }); const reopened = see(); host.style.width = ''; return { reading, reopened }; })()`);
  assert.deepEqual(shown, { reading: [false, true], reopened: [true, false] });
  await evaluate('closeWorkAreaItem(hermitRecords.view.tab).then(() => { activateWorkAreaTab(sessionTabs.get(tasks[0].id)); return 0; })');
  assert.equal(rows.length, 2);
  for (const buttons of rows) assert.deepEqual(buttons, ['이동', '해결']);

  // 3) 정책: 보고 있는 대상의 알림은 이력만, 보이지 않는 대상의 오류는 토스트(같은 사건 ID는 한 줄).
  // 이 정책은 창 포커스를 본다. 시험 중 사용자가 다른 창을 쓰면 '자리 비움'으로 판정되므로 이 확인 동안만 포커스를 흉내 낸다.
  await command('Emulation.setFocusEmulationEnabled', { enabled: true });
  const policy = await evaluate(`(async () => {
    const pane = tasks[0] && sessionTabs.get(tasks[0].id)?.activePane;
    const before = document.querySelectorAll('#toasts .toast').length;
    const quiet = await notifyEvent({ title: 'T05 보고 있음', kind: 'info', target: { paneId: pane.id }, eventKey: 't05-look', looking: true });
    const loud = await notifyEvent({ title: 'T05 오류', kind: 'error', target: { paneId: pane.id }, eventKey: 't05-err' });
    await notifyEvent({ title: 'T05 오류', kind: 'error', target: { paneId: pane.id }, eventKey: 't05-err' });
    const seen = await notifyEvent({ title: 'T05 보고 있는 오류', kind: 'error', target: { paneId: pane.id }, eventKey: 't05-seen', looking: true });
    return { quiet, loud, seen, inHistory: !!hermitNotices.find('t05-look'), errCount: hermitNotices.find('t05-err').count,
      toasts: [...document.querySelectorAll('#toasts .toast')].filter(n => n.dataset.noticeId === 't05-err').length };
  })()`);
  await command('Emulation.setFocusEmulationEnabled', { enabled: false });
  assert.deepEqual(policy.quiet, { native: false, toast: false });
  assert.equal(policy.loud.toast, true);
  assert.deepEqual(policy.seen, { native: false, toast: false }, '보고 있는 칸은 머리에 까닭과 단추가 있다');
  assert.equal(policy.inHistory, true);
  assert.equal(policy.errCount, 2);
  assert.equal(policy.toasts, 1, '같은 사건은 토스트 한 장(×2)');

  // 4) 앱 오류: 같은 문구는 한 사건, '상세 보기'로 전체 문구.
  const longMessage = '긴 오류 T05 ' + 'x'.repeat(600) + ' 끝';
  await evaluate(`report(new Error(${JSON.stringify(longMessage)})); report(new Error(${JSON.stringify(longMessage)})); 0`);
  const detail = await evaluate(`(() => {
    const node = [...document.querySelectorAll('#toasts .toast')].find(n => n.dataset.text.startsWith('긴 오류 T05'));
    const count = node.notice.count;
    node.querySelector('.toast-action').click();
    return { count, label: node.querySelector('.toast-action').textContent };
  })()`);
  assert.deepEqual(detail, { count: 2, label: '상세 보기' });
  await waitFor(() => evaluate(`document.querySelector('.error-detail')?.textContent.includes(' 끝') === true`), 'error detail dialog', 5000);
  await evaluate(`toolsDialog.close(); 0`);

  // 5) 좁은 화면(560px): 토스트가 화면 안, 서로 겹치지 않고, 긴 문구는 잘리되 전체는 툴팁, 닫기는 첫 줄·동작은 아래 줄.
  await command('Emulation.setDeviceMetricsOverride', { width: 560, height: 720, deviceScaleFactor: 1, mobile: false });
  try {
    await sleep(300);
    const layout = await evaluate(`(() => {
      document.querySelectorAll('#toasts .toast').forEach(n => n.remove());
      const long = '좁은 화면 알림 ' + '가나다라마바사 '.repeat(40);
      const acts = [{ label: '원본 열기', run: () => {} }, { label: '다시 인계', run: () => {} }];
      toast(long + '1', { kind: 'warn', eventKey: 't05-n1', action: acts[0], actions: [acts[1]] });
      toast(long + '2', { kind: 'warn', eventKey: 't05-n2', action: acts[0], actions: [acts[1]] });
      const nodes = [...document.querySelectorAll('#toasts .toast')];
      const r = nodes.map(n => n.getBoundingClientRect());
      const text = nodes[0].querySelector('.toast-text');
      const close = nodes[0].querySelector('.toast-close').getBoundingClientRect();
      const action = nodes[0].querySelector('.toast-action').getBoundingClientRect();
      return { count: nodes.length, inside: r.every(b => b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight),
        overlap: r[0].bottom > r[1].top, clamped: text.scrollHeight > text.clientHeight + 2, title: text.title.endsWith('1'),
        closeFirstRow: close.top < action.top, buttonsInside: [close, action].every(b => b.right <= r[0].right + 1), width: Math.round(r[0].width) };
    })()`);
    await shot('t05-notices-narrow');
    assert.equal(layout.count, 2);
    assert.ok(layout.inside, '화면 안');
    assert.equal(layout.overlap, false, '겹치지 않음');
    assert.ok(layout.clamped && layout.title, '긴 문구는 줄 수 제한, 전체는 툴팁');
    assert.ok(layout.closeFirstRow && layout.buttonsInside, '닫기 첫 줄, 단추는 토스트 안');
    assert.ok(layout.width >= 500, '좁은 화면에서는 가로를 다 쓴다');
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {});
    await evaluate(`document.querySelectorAll('#toasts .toast').forEach(n => n.remove()); recentNotices.length = 0; 0`);
  }
};
