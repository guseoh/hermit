// 승인하기 전에 무엇을 허용하는지 정한다(재설계 6.2). DOM 없이 시험한다.
//  - 원문 전체를 확실히 아는 때만 complete다. 화면에서 읽은 글은 잘렸을 수 있어 근거로만 쓴다.
//  - 여러 줄이거나, 길거나, 되돌리기 어려운 명령은 상세 창에서 본 뒤에만 허용한다.
const LONG = 100;

// 되돌리기 어려운 명령. 빠뜨려도 원문은 그대로 보이므로, 확실한 것만 넣는다.
/** @type {[RegExp, string][]} */
const DESTRUCTIVE = [
  [/\bgit\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*push\b[^\n;&|]*(?:\s--force\b|\s-f\b|\s--force-with-lease\b|\s--delete\b|\s--mirror\b)/i, '원격 이력을 덮거나 지웁니다'],
  [/\bgit\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*(?:reset\b[^\n;&|]*--hard|clean\b[^\n;&|]*\s-\w*f|checkout\s+(?:--\s|\.)|restore\s)/i, '커밋하지 않은 변경을 지웁니다'],
  [/\bgit\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*(?:branch\s+-D\b|stash\s+(?:drop|clear)\b|worktree\s+remove\b[^\n;&|]*--force)/i, '브랜치나 보관한 변경을 지웁니다'],
  [/(?:^|[\s;&|(])(?:rm\s+(?:-\S+\s+)*-\w*[rf]|rmdir\s+\/s|rd\s+\/s|del\s+(?:\/\w\s+)*\/[sq])/i, '파일을 지웁니다'],
  [/\b(?:Remove-Item|ri)\b[^\n;|]*-(?:Recurse|Force|r\b|fo\b)/i, '파일을 지웁니다'],
  [/\b(?:Format-Volume|Clear-Disk|diskpart|mkfs(?:\.\w+)?|dd\s+if=)/i, '디스크를 지웁니다'],
  [/\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i, '데이터베이스를 지웁니다'],
  [/\b(?:curl|wget|iwr|Invoke-WebRequest|irm|Invoke-RestMethod)\b[^\n]*\|\s*(?:ba|z)?(?:sh|iex|Invoke-Expression)\b/i, '내려받은 스크립트를 바로 실행합니다'],
  [/\b(?:npm|pnpm|yarn)\s+publish\b|\bgh\s+(?:release\s+(?:create|delete)|repo\s+delete|pr\s+merge)\b/i, '밖에 공개하거나 병합합니다']
];
const EVERY = DESTRUCTIVE.map(([pattern, reason]) => /** @type {[RegExp, string]} */ ([new RegExp(pattern.source, pattern.flags + 'g'), reason]));
// 셸에 글로 넘긴 명령(pwsh -Command '…', bash -lc "…"). 여는 따옴표 바로 뒤가 명령의 시작이다. Codex는 명령을 늘 이렇게 감싼다.
const SHELL_TEXT = /\b(?:pwsh|powershell|bash|zsh|sh|cmd)(?:\.exe)?["']?\s+(?:(?:--?[\w-]+|\/\w)\s+(?:[\w.]+\s+)?)+["']/gi;

/**
 * 되돌리기 어려운 자리 모두. 이어 붙인 명령에는 까닭이 여럿일 수 있어 처음 맞은 것에서 멈추지 않는다. 명령에 나온 순서다.
 * @returns {{ from: number, to: number, reason: string }[]}
 */
export function dangerMarks(command) {
  const text = String(command ?? '').replace(SHELL_TEXT, open => open.slice(0, -1) + ' '); // 길이가 같아 자리가 밀리지 않는다
  return EVERY.flatMap(([pattern, reason]) => [...text.matchAll(pattern)].map(match => {
    const lead = match[0].length - match[0].replace(/^[\s;&|(]+/, '').length;
    return { from: match.index + lead, to: match.index + match[0].length, reason };
  })).sort((a, b) => a.from - b.from);
}
const reasonsOf = marks => [...new Set(marks.map(mark => mark.reason))];
export const destructiveReason = command => reasonsOf(dangerMarks(command)).join(' · ');

const flat = text => String(text ?? '').replace(/\\/g, '/').replace(/[\s…]+/g, '').toLowerCase();

// tools: 대화 기록의 도구(끝나지 않은 것만 본다). screen: 화면의 승인 창에서 읽은 대상.
export function approvalRequest({ tools = [], screen = '', detail = '' } = {}) {
  const open = tools.filter(tool => !tool.done);
  const matching = screen ? open.filter(tool => flat(tool.request?.text).includes(flat(screen))) : open;
  const tool = matching.length === 1 ? matching[0] : null;
  const request = tool?.request ?? null;
  const base = { tool: tool?.name ?? '', source: request ? 'record' : screen ? 'screen' : detail ? 'hook' : 'none' };
  let problem = '';
  if (!open.length) problem = screen || detail ? '요약만 읽었습니다. 터미널에서 전체 내용을 확인하세요.' : '무엇을 허용하는지 읽지 못했습니다. 터미널에서 확인하세요.';
  else if (!matching.length) problem = '화면의 요청과 대화 기록이 다릅니다. 터미널에서 확인하세요.';
  else if (matching.length > 1) problem = `동시에 온 요청이 ${matching.length}건이라 어느 것인지 가릴 수 없습니다. 터미널에서 확인하세요.`;
  else if (!request) problem = '요청의 원문이 기록에 없습니다. 터미널에서 확인하세요.';
  else if (request.hidden) problem = '비밀 값처럼 보이는 내용이 있어 가렸습니다. 터미널에서 확인하세요.';
  else if (request.cut) problem = '너무 길어 일부만 읽었습니다. 터미널에서 전체 내용을 확인하세요.';
  const text = request && !request.hidden ? request.text : screen || detail || '';
  const marks = dangerMarks(text), dangers = reasonsOf(marks), danger = dangers.join(' · ');
  const complete = !problem;
  return { ...base, text, marks, dangers, danger, complete, problem, review: !complete || Boolean(danger) || text.includes('\n') || text.length > LONG, key: [tool?.id ?? '', text, problem].join('\u0000') };
}
