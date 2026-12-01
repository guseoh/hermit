// Stage C 순차 1단계: Antigravity(agy) 3자 선택·비교·이어받기 UI 확인.
module.exports = async ({ evaluate, waitFor, assert }) => {
  // 1) 새 작업 런처에 Codex·Claude·Antigravity 3개 선택지와 3자 비교 체크박스가 있다.
  await evaluate('newTask("agy", fixtures[0]?.cwd ?? undefined, undefined, ""); 0').catch(() => {});
  await evaluate('newTask("agy", tasks[0]?.cwd, undefined, ""); 0');
  await waitFor(() => evaluate('byId("task-dialog").open === true'), 'task dialog opened for agy');
  const providers = await evaluate('[...byId("task-dialog").querySelectorAll("input[name=task-provider]")].map(el => el.value)');
  assert.deepEqual(providers, ['codex', 'claude', 'agy', 'shell']);
  assert.equal(await evaluate('byId("task-dialog").querySelector("form").elements["task-provider"].value'), 'agy');
  await evaluate('byId("task-compare").checked = true; byId("task-compare").dispatchEvent(new Event("change")); 0');
  assert.equal(await evaluate('byId("task-roles").hidden'), false);
  assert.equal(await evaluate('!!byId("task-compare-agy") && !!byId("task-agy-role")'), true);
  await evaluate('byId("task-dialog").close(); 0');

  // 2) 이어받기 대화상자에서 나머지 2개 에이전트를 모두 선택할 수 있다.
  assert.deepEqual(await evaluate('otherProviders("codex")'), ['claude', 'agy']);
  assert.deepEqual(await evaluate('otherProviders("agy")'), ['codex', 'claude']);
  assert.equal(await evaluate('agentName({ provider: "agy" })'), 'Antigravity');
};
