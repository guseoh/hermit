// UI 13단계-7: 사이드바 휴면 행·자동 아카이브(§4 + P1) 스모크 검증.
module.exports = async ({ evaluate, waitFor, shot, assert, fixtures }) => {
  // <details>, '닫은 작업 (', '기본 체크아웃'이 사이드바에 없다.
  const clean = await evaluate(`(() => {
    const text = byId("task-list").textContent;
    return {
      details: byId("task-list").querySelectorAll("details").length,
      closedLabel: text.includes("닫은 작업 ("),
      defaultCheckout: text.includes("기본 체크아웃")
    };
  })()`);
  assert.deepEqual(clean, { details: 0, closedLabel: false, defaultCheckout: false });

  // 작업을 닫으면 같은 자리에서 흐린 휴면 행(data-dormant=true)이 되고, ↩ 클릭 시 같은 세션 ID로 다시 열린다.
  const id = fixtures[1].id;
  const sessionBefore = await evaluate('tasks.find(t => t.id === ' + JSON.stringify(id) + ').sessionId');
  await evaluate('closeWorkTab(tasks.find(t => t.id === ' + JSON.stringify(id) + '), { confirm: false }).then(() => true)');
  await waitFor(() => evaluate('byId("task-list").querySelector("[data-task-row=\\"' + id + '\\"]")?.dataset.dormant === "true"'), 'dormant row');
  await shot('91-sidebar-dormant');

  // 8일 지난 닫은 작업은 자동 아카이브로 이동한다(고정하지 않은 경우).
  await evaluate(`(() => {
    const t = tasks.find(x => x.id === ${JSON.stringify(id)});
    t.closedAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
    window.hermitTaskMeta.autoArchiveOldClosedTasks();
    return true;
  })()`);
  assert.equal(await evaluate('window.hermitTaskMeta.get(' + JSON.stringify(id) + ').archived'), true, '7일 지난 닫은 작업은 자동 아카이브');

  // 아카이브 해제 후 다시 열기 → 같은 세션 ID 유지
  await evaluate('window.hermitTaskMeta.toggleArchive(' + JSON.stringify(id) + '); 0');
  await evaluate('byId("task-list").querySelector("[data-task-row=\\"' + id + '\\"] .task-dormant-actions button:first-child").click(); 0');
  await waitFor(() => evaluate('!!sessionTabs.get(' + JSON.stringify(id) + ')?.activePane'), 'reopened from dormant');
  assert.equal(await evaluate('tasks.find(t => t.id === ' + JSON.stringify(id) + ').sessionId'), sessionBefore);
};
