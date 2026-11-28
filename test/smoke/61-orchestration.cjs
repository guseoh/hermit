// Stage C 순차 2단계: 멀티 에이전트 오케스트레이션 파이프라인 UI & 파일 단위 선별 병합 API 확인.
module.exports = async ({ evaluate, waitFor, assert }) => {
  assert.equal(await evaluate('typeof window.showPipelineDialog'), 'function');
  assert.equal(await evaluate('typeof workbench.compareMergeFiles'), 'function');
  await evaluate('showPipelineDialog(tasks[0]?.cwd); 0');
  await waitFor(() => evaluate('!!byId("pipeline-preset") && !!byId("pipeline-start")'), 'pipeline dialog opened');
  assert.equal(await evaluate('byId("pipeline-preset").options.length'), 3);
  assert.equal(await evaluate('byId("pipeline-steps-config").querySelectorAll(".pipeline-config-row").length'), 4);
  await evaluate('byId("pipeline-preset").value = "three-agent-review"; byId("pipeline-preset").dispatchEvent(new Event("change")); 0');
  assert.equal(await evaluate('byId("pipeline-steps-config").querySelectorAll(".pipeline-config-row").length'), 3);
  await evaluate('byId("workbench-tools-dialog").close(); 0');
};
