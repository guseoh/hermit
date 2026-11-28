// Stage D: 작업 고정·아카이브·태그 필터, 프리뷰 스크린샷 첨부 API, 예약 작업 UI 확인.
module.exports = async ({ evaluate, waitFor, assert }) => {
  // 1) D1: 작업 고정·태그·필터
  assert.equal(await evaluate('typeof window.hermitTaskMeta?.togglePin'), 'function');
  assert.equal(await evaluate('typeof window.cleanupMergedWorktrees'), 'function');
  const firstId = await evaluate('tasks[0]?.id');
  assert.ok(firstId);
  await evaluate(`hermitTaskMeta.togglePin(${JSON.stringify(firstId)}); hermitTaskMeta.setTags(${JSON.stringify(firstId)}, "stage-d, ux"); 0`);
  assert.deepEqual(await evaluate(`hermitTaskMeta.get(${JSON.stringify(firstId)})`), { pinned: true, archived: false, tags: ['stage-d', 'ux'] });
  assert.equal(await evaluate('!!document.getElementById("task-filter-bar")'), true);
  // 원복
  await evaluate(`hermitTaskMeta.togglePin(${JSON.stringify(firstId)}); hermitTaskMeta.setTags(${JSON.stringify(firstId)}, ""); 0`);

  // 2) D2: 프리뷰 스크린샷 첨부 API
  assert.equal(await evaluate('typeof workbench.previewCapture'), 'function');

  // 3) D3: 예약·반복 작업 UI
  assert.equal(await evaluate('typeof window.showSchedulerDialog'), 'function');
  assert.equal(await evaluate('typeof workbench.schedulerList'), 'function');
  await evaluate('showSchedulerDialog(tasks[0]?.cwd); 0');
  await waitFor(() => evaluate('!!byId("scheduler-add")'), 'scheduler dialog opened');
  await evaluate('byId("workbench-tools-dialog").close(); 0');
};
