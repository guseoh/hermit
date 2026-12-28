// 변경 화면을 닫은 일반 폴더에서는 저장소가 새로 생겼는지만 가끔 확인한다.
export const quietMs = 8000;
export function changesPollMs(visible, watched, notRepo) {
  if (!visible) return Infinity;
  return watched || notRepo ? 30000 : 5000;
}
export function branchPollMs(info, watched, changesOpen) {
  return watched || (!changesOpen && info?.root === null) ? 30000 : quietMs;
}
