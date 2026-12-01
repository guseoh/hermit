// 결과 비교의 파일 단위 선별 병합 API가 렌더러에 열려 있는지 확인한다(병합 동작은 test/compare-merge.test.cjs).
module.exports = async ({ evaluate, assert }) => {
  assert.equal(await evaluate('typeof workbench.compareMergeFiles'), 'function');
  assert.equal(await evaluate('typeof openCompare'), 'function');
};
