// 병렬 비교 파일 단위 선별 병합 IPC.
const { applyFileSelections } = require('../compare-merge.cjs');

module.exports = ({ handle }) => {
  handle('compare-merge-files', (targetCwd, selections) => applyFileSelections(targetCwd, selections));
};
