// Stage C 순차 1단계: Antigravity(agy) 선택·이어받기 UI 확인.
module.exports = async ({ evaluate, waitFor, assert }) => {
  // 1) 터미널 열기에서 Antigravity를 고를 수 있다.
  await evaluate('openLaunchDialog(); 0');
  await waitFor(() => evaluate('byId("launch-dialog").open === true'), 'launch dialog opened');
  assert.equal(await evaluate('[...byId("launch-kind").options].some(o => o.value === "agy")'), true);
  await evaluate('byId("launch-dialog").close(); 0');

  // 2) 이어받기 대화상자에서 나머지 2개 에이전트를 모두 선택할 수 있다.
  assert.deepEqual(await evaluate('otherProviders("codex")'), ['claude', 'agy']);
  assert.deepEqual(await evaluate('otherProviders("agy")'), ['codex', 'claude']);
  assert.equal(await evaluate('agentName({ provider: "agy" })'), 'Antigravity');
};
