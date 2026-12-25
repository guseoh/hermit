// 왼쪽 패널 2단계: 작업을 닫으면 터미널 목록에서 빠지고 기록 화면의 '닫은 작업'에 남는다. 거기서 다시 열면 같은 세션 ID로 열리고 목록으로 돌아간다.
// 8일 지난 닫은 작업은 자동 아카이브로 간다(고정하지 않은 경우).
module.exports = async ({ evaluate, waitFor, shot, assert, fixtures }) => {
  const id = fixtures[1].id;
  const I = JSON.stringify(id);
  const sessionBefore = await evaluate('tasks.find(t => t.id === ' + I + ').sessionId');
  await evaluate('closeWorkTab(tasks.find(t => t.id === ' + I + '), { confirm: false }).then(() => true)');
  await waitFor(() => evaluate('![...terminalItems()].some(item => item.task?.id === ' + I + ')'), 'closed task leaves the terminal list');

  const rows = '[...document.querySelectorAll(".rc-row")].map(row => row.dataset.key)', key = 'task:' + id;
  const listed = () => evaluate(rows + '.includes(' + JSON.stringify(key) + ')');
  await evaluate('hermitRecords.open({ kind: "task" }); 0');
  await waitFor(listed, 'closed task in records');
  await shot('91-records-closed');

  await evaluate(`(() => {
    const t = tasks.find(x => x.id === ${I});
    t.closedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
    window.hermitTaskMeta.autoArchiveOldClosedTasks();
    return true;
  })()`);
  assert.equal(await evaluate('window.hermitTaskMeta.get(' + I + ').archived'), true, '7일 지난 닫은 작업은 자동 아카이브');
  await evaluate('hermitRecords.open({ kind: "task" }); 0');
  await waitFor(async () => !(await listed()), '기본 보기에서 아카이브는 숨긴다');

  await evaluate('window.hermitTaskMeta.toggleArchive(' + I + '); hermitRecords.open({ kind: "task" }); 0');
  await waitFor(listed, 'unarchived task is back');
  await evaluate('[...document.querySelectorAll(".rc-row")].find(row => row.dataset.key === ' + JSON.stringify(key) + ').click(); 0');
  await waitFor(() => evaluate('[...document.querySelectorAll("button")].some(node => node.textContent === "다시 열기" && node.getClientRects().length)'), 'reopen button');
  await evaluate('[...document.querySelectorAll("button")].find(node => node.textContent === "다시 열기" && node.getClientRects().length).click(); 0');
  await waitFor(() => evaluate('!!sessionTabs.get(' + I + ')?.activePane'), 'reopened from records');
  assert.equal(await evaluate('tasks.find(t => t.id === ' + I + ').sessionId'), sessionBefore);
  await waitFor(() => evaluate('[...terminalItems()].some(item => item.task?.id === ' + I + ')'), 'back in the terminal list');
};
