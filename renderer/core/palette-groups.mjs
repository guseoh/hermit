// 명령 팔레트 묶음 여덟 개(설계 H-6). 명령 자체는 palette.js가 정하고, 여기서는 어디에 보일지만 정한다.
// 글자를 치기 전의 앞쪽 묶음. 갈 곳이 명령보다 먼저다.
export const firstGroups = Object.freeze(['기다리는 일', '최근 작업', '프로젝트', '최근']);
export const paletteGroups = Object.freeze(['작업', '에이전트', '터미널', '검토', 'Git', '열기', '보기', '설정']);

const byGroup = {
  '작업으로 이동': '작업', '새로 만들기': '열기', '채팅': '에이전트', '진단': '설정', '테마 / 룩 프리셋': '설정', '도구': '작업'
};
/** @type {[RegExp, string][]} */
const byLabel = [
  [/^(Git|GitHub|PR )|worktree/i, 'Git'],
  [/배치/, '보기'],
  [/^프리셋/, '설정'],
  [/^관제/, '보기'],
  [/^작업 메모|^작업으로 이동/, '작업']
];

export function paletteGroup(command) {
  if (firstGroups.includes(command.group) || command.group === '열린 탭') return command.group;
  if (['도구', '검토', '에이전트'].includes(command.group)) {
    const found = byLabel.find(([pattern]) => pattern.test(command.label));
    if (found) return found[1];
  }
  const group = byGroup[command.group] ?? command.group;
  return paletteGroups.includes(group) ? group : '열기';
}

// 묶음 차례로 늘어놓는다. 묶음 안의 순서는 그대로다.
export function groupPalette(commands) {
  const rank = group => (firstGroups.includes(group) ? firstGroups.indexOf(group) - firstGroups.length : paletteGroups.indexOf(group));
  return commands.map(command => ({ ...command, origin: command.origin ?? command.group, group: paletteGroup(command) }))
    .sort((a, b) => rank(a.group) - rank(b.group));
}
/**
 * 글자를 치기 전에 보일 최근 작업. 보고 있는 것(at)과 위의 '기다리는 일'에 이미 있는 것은 뺀다.
 * items: { id, at }. 때를 모르는 것은 뒤로 간다.
 */
export function recentJumps(items, needs = [], at = null, limit = 5) {
  const taken = new Set([at, ...needs.map(entry => entry.item?.id)]);
  return items.filter(item => !taken.has(item.id)).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, limit);
}
if (typeof window !== 'undefined') window.hermitPaletteGroups = { firstGroups, recentJumps, paletteGroups, paletteGroup, groupPalette };
