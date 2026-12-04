// 왼쪽 패널 2단계: 작업을 닫으면 터미널 목록에서 빠지고 `기록`에 남는다. 기록에서 다시 열면 같은 세션 ID로 열리고 목록으로 돌아간다.
// 8일 지난 닫은 작업은 자동 아카이브로 간다(고정하지 않은 경우).
module.exports = async ({ evaluate, waitFor, shot, assert, fixtures }) => {
  const id = fixtures[1].id;
  const I = JSON.stringify(id);
  const sessionBefore = await evaluate('tasks.find(t => t.id === ' + I + ').sessionId');
  await evaluate('closeWorkTab(tasks.find(t => t.id === ' + I + '), { confirm: false }).then(() => true)');
  await waitFor(() => evaluate('![...terminalItems()].some(item => item.task?.id === ' + I + ')'), 'closed task leaves the terminal list');

  await evaluate('byId("show-history").click(); 0');
  await waitFor(() => evaluate('!byId("history-panel").hidden && byId("terminal-view").hidden && byId("history-list").querySelector("[data-task-row=\\"' + id + '\\"]")?.dataset.dormant === "true"'), 'dormant row in history');
  assert.equal(await evaluate('byId("show-history").getAttribute("aria-pressed")'), 'true');
  assert.equal(await evaluate('!!byId("history-filter-host").querySelector("#task-filter-bar")'), true, '고정·아카이브 필터는 기록에 있다');
  await shot('91-sidebar-history');

  await evaluate(`(() => {
    const t = tasks.find(x => x.id === ${I});
    t.closedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
    window.hermitTaskMeta.autoArchiveOldClosedTasks();
    return true;
  })()`);
  assert.equal(await evaluate('window.hermitTaskMeta.get(' + I + ').archived'), true, '7일 지난 닫은 작업은 자동 아카이브');
  assert.equal(await evaluate('byId("history-list").querySelector("[data-task-row=\\"' + id + '\\"]").hidden'), true, '기본 보기에서 아카이브는 숨긴다');

  await evaluate('window.hermitTaskMeta.toggleArchive(' + I + '); 0');
  await evaluate('byId("history-list").querySelector("[data-task-row=\\"' + id + '\\"] .terminal-row-main").click(); 0');
  await waitFor(() => evaluate('!!sessionTabs.get(' + I + ')?.activePane'), 'reopened from history');
  assert.equal(await evaluate('tasks.find(t => t.id === ' + I + ').sessionId'), sessionBefore);
  await waitFor(() => evaluate('!byId("terminal-view").hidden && byId("history-panel").hidden'), 'back to the terminal list');
};
