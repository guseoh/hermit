// 꾸미기 화면의 터미널 실시간 미리보기(꾸미기 2차 분석, C2 나머지).
// 지금 프롬프트 모양(prompt.ps1의 Format-HermitBuiltinPrompt와 같은 색 규칙)으로 몇 줄을 ANSI 글로 만든다.
// 화면은 settings-hub.mjs가 xterm 하나에 이 글을 써서 지금 스킴·글꼴·커서 설정 그대로 그린다. DOM 없이 시험한다.

const ESC = '\x1b[';
const reset = ESC + '0m';
const dim = ESC + '90m';
const cyan = ESC + '36m';
const magenta = ESC + '35m';
const green = ESC + '32m';
const red = ESC + '31m';
const yellow = ESC + '33m';
const bold = ESC + '1m';
const BRANCH_GLYPH = '\ue0a0';

// '#b69cff' → '38;2;182;156;255'. 형식이 틀리면 null.
export function truecolor(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `38;2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`;
}

// 프롬프트 한 벌(줄바꿈은 \r\n). succeeded=false면 실패 색(소라는 화살표만 빨강).
export function promptText({ promptTheme = 'sora', accent = [], path = '~\\work\\hermit', branch = 'main', succeeded = true, elapsed = '' } = {}) {
  const dur = elapsed ? ` ${dim}${elapsed}${reset}` : '';
  const arrow = succeeded ? green : red;
  if (promptTheme === 'sora') {
    const c1 = truecolor(accent[0]) ? ESC + truecolor(accent[0]) + 'm' : cyan;
    const c2 = truecolor(accent[1]) ? ESC + truecolor(accent[1]) + 'm' : magenta;
    const br = branch ? ` ${c2}${BRANCH_GLYPH} ${branch}${reset}` : '';
    return `${bold}${c1}${path}${reset}${br}${dur}\r\n${succeeded ? c1 : red}❯ ${reset}`;
  }
  if (promptTheme === 'compact') {
    const br = branch ? `:${magenta}${branch}${cyan}` : '';
    return `${dim}[${cyan}${path}${br}${dim}]${dur} ${arrow}> ${reset}`;
  }
  if (promptTheme === 'powerline') {
    const seg = branch ? ` ${ESC}45;30m ${branch} ${reset}` : '';
    return `${ESC}44;30m ${path} ${reset}${seg}${dur}\r\n${arrow}❯ ${reset}`;
  }
  if (promptTheme === 'profile') {
    // 사용자 프로필(Oh My Posh 등)의 프롬프트는 미리 알 수 없다. PowerShell 기본 모양으로 보인다.
    return `PS ${path.replace(/^~/, 'C:\\Users\\me')}> `;
  }
  // 'hermit'(두 줄)
  const br = branch ? ` ${magenta}${branch}${reset}` : '';
  return `${cyan}${path}${reset}${br}${dur}\r\n${arrow}❯ ${reset}`;
}

// 미리보기 전체: 성공한 명령 하나, 실패한 명령 하나, 마지막 빈 프롬프트(커서가 여기 선다).
export function previewText({ promptTheme = 'sora', accent = [] } = {}) {
  const p = opts => promptText({ promptTheme, accent, ...opts });
  return [
    p() + 'git status',
    `On branch main`,
    `  ${red}modified:${reset}   renderer/styles/shell.css`,
    `  ${red}new file:${reset}   docs/design/notes.md`,
    p({ elapsed: '1.2s' }) + 'npm test',
    `${green}✓${reset} 843 passed  ${yellow}⚠${reset} 2 skipped  ${red}✕${reset} 1 failed`,
    p({ succeeded: false })
  ].join('\r\n');
}

// 프롬프트 한 벌이 차지하는 줄 수(xterm 행 수 계산용).
export function previewRows(promptTheme = 'sora') {
  const promptLines = promptText({ promptTheme }).split('\r\n').length;
  return 7 + 3 * (promptLines - 1);
}
