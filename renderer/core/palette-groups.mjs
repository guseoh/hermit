// 새 화면의 명령 팔레트 묶음 여덟 개(설계 H-6). 명령 자체는 palette.js가 정하고, 여기서는 어디에 보일지만 정한다.
export const paletteGroups = Object.freeze(['작업', '에이전트', '터미널', '검토', 'Git', '열기', '보기', '설정']);

const byGroup = {
  '작업으로 이동': '작업', '새로 만들기': '열기', '채팅': '에이전트', '진단': '설정', '테마 / 룩 프리셋': '설정', '도구': '작업'
};
/** @type {[RegExp, string][]} */
const byLabel = [
  [/^(Git|GitHub|PR )|worktree/i, 'Git'],
  [/배치/, '보기'],
  [/^프리셋/, '설정'],
  [/^세션 현황/, '보기'],
  [/^작업 메모|^작업으로 이동/, '작업']
];

export function paletteGroup(command) {
  if (command.group === '최근' || command.group === '열린 탭') return command.group;
  if (['도구', '검토', '에이전트'].includes(command.group)) {
    const found = byLabel.find(([pattern]) => pattern.test(command.label));
    if (found) return found[1];
  }
  const group = byGroup[command.group] ?? command.group;
  return paletteGroups.includes(group) ? group : '열기';
}

// 묶음 차례로 늘어놓는다. 묶음 안의 순서는 그대로다.
export function groupPalette(commands) {
  const rank = group => (group === '최근' ? -1 : paletteGroups.indexOf(group));
  return commands.map(command => ({ ...command, origin: command.origin ?? command.group, group: paletteGroup(command) }))
    .sort((a, b) => rank(a.group) - rank(b.group));
}
if (typeof window !== 'undefined') window.hermitPaletteGroups = { paletteGroups, paletteGroup, groupPalette };
