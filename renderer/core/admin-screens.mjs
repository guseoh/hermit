// A2: 에이전트 관리 화면(/usage, /status, /cost, /context, /permissions 등) 블록 판별과 제거.
// 순수 함수와 데이터 표만 둔다(DOM 없이 node --test로 검증).

const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

// 발화가 관리 명령 하나뿐인 턴만 판별한다("/usage 기능 고쳐줘" 같은 사용자 지시는 보존).
export const ADMIN_COMMAND_RE = /^\/(?:usage|status|cost|context|model|permissions|help|clear|compact|config|doctor)\s*$/i;

const PROMPT_WITH_TEXT_RE = /^\s*(?:[>❯›]|PS\s+[A-Za-z]:\\[^>]*>|(?:claude|codex|agy)>|[$%#])\s+(\S.*)$/;
const BARE_PROMPT_RE = /^\s*(?:[>❯›$%#]|PS\s+[A-Za-z]:\\[^>]*>|(?:claude|codex|agy)>)\s*$/;
const BOX_BORDER_RE = /^\s*[╭╮╰╯┌┐└┘─━═│┃├┤┬┴┼\s]+$/;
const TUI_HINT_RE = /^\s*(?:esc to (?:cancel|close|exit)|tab to cycle|\? for shortcuts|shift\+tab to cycle|ctrl\+o to expand|enter to confirm)\b/i;

export const ADMIN_SCREEN_SIGNATURES = Object.freeze([
  Object.freeze({
    id: 'claude-usage',
    start: [
      /\bCurrent session\b/i,
      /\bCurrent week\b/i,
      /\bSettings:\s+.*\bUsage\b/i
    ],
    confirm: [
      /\bCurrent session\b/i,
      /\bCurrent week\b/i,
      /\d+\s*%\s*used\b/i,
      /\bResets\b/i,
      /\bExtra usage\b/i
    ],
    minMatches: 2
  }),
  Object.freeze({
    id: 'claude-status',
    start: [
      /\bSettings:\s+.*\bStatus\b/i,
      /^\s*(?:[│┃]\s*)?Version:\s+\S/i,
      /^\s*(?:[│┃]\s*)?Session ID:\s+[0-9a-f-]{8,}/i
    ],
    confirm: [
      /\bVersion:\s+\S/i,
      /\bSession ID:\s+\S/i,
      /\bModel:\s+\S/i,
      /\bWorking directory:\s+\S/i,
      /\bAccount:\s+\S/i,
      /\bAuth(?:entication)?:\s+\S/i
    ],
    minMatches: 2
  }),
  Object.freeze({
    id: 'claude-cost',
    start: [
      /^\s*(?:[│┃]\s*)?Total cost:\s+\$/i
    ],
    confirm: [
      /\bTotal cost:\s+\$/i,
      /\bTotal duration \(API\):/i,
      /\bTotal duration \(wall\):/i,
      /\bTotal code changes:/i,
      /\bUsage by model:/i
    ],
    minMatches: 2
  }),
  Object.freeze({
    id: 'claude-context',
    start: [
      /^\s*(?:[│┃]\s*)?Context Usage\b/i
    ],
    confirm: [
      /\bContext Usage\b/i,
      /\bSystem prompt:/i,
      /\bSystem tools:/i,
      /\bMessages:/i,
      /\bFree space:/i,
      /\bAutocompact buffer:/i
    ],
    minMatches: 2
  }),
  Object.freeze({
    id: 'claude-permissions',
    start: [
      /\bPermissions\s*[–—-]\s*(?:Project|User|Local|Managed)\b/i,
      /^\s*(?:[│┃]\s*)?Permissions\s*$/i
    ],
    confirm: [
      /\bPermissions\s*[–—-]\s*(?:Project|User|Local|Managed)\b/i,
      /\b(?:allowlist|denylist|asklist)\b/i,
      /\bAllow\b.*\bAsk\b.*\bDeny\b/i,
      /\b(?:Allowed|Denied|Ask)\s+tools\b/i,
      /\bEnter to confirm\b|\bEsc to cancel\b/i
    ],
    minMatches: 2
  }),
  Object.freeze({
    id: 'codex-status',
    start: [
      /\b5h limit\b/i,
      /\bWeekly limit\b/i,
      /^\s*[╭┌]─+.*OpenAI Codex/i,
      /^\s*[│┃]\s*OpenAI Codex\b/i
    ],
    confirm: [
      /\b5h limit\b/i,
      /\bWeekly limit\b/i,
      /\bContext window\b/i,
      /\bModel:\s+\S/i,
      /\bReasoning effort:\s+\S/i
    ],
    minMatches: 2
  })
]);

function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_RE, '');
}

export function isAdminCommand(text) {
  return ADMIN_COMMAND_RE.test(String(text ?? '').trim());
}

function promptAdminCommand(cleanLine) {
  const m = PROMPT_WITH_TEXT_RE.exec(cleanLine);
  return Boolean(m && isAdminCommand(m[1]));
}

function isNextUserPrompt(cleanLine) {
  const m = PROMPT_WITH_TEXT_RE.exec(cleanLine);
  if (!m) return false;
  return !isAdminCommand(m[1]);
}

function matchSignatureAt(cleanLines, index) {
  const line = cleanLines[index];
  if (!line) return null;
  if (promptAdminCommand(line)) return 'prompt-admin-cmd';
  const windowText = cleanLines.slice(index, Math.min(cleanLines.length, index + 14)).join('\n');
  for (const sig of ADMIN_SCREEN_SIGNATURES) {
    if (!sig.start.some(re => re.test(line))) continue;
    let hits = 0;
    for (const re of sig.confirm) {
      if (re.test(windowText)) hits++;
    }
    if (hits >= sig.minMatches) return sig.id;
  }
  return null;
}

// 터미널 출력에서 관리 화면 블록(시작 서명 ~ 다음 입력 프롬프트 직전)을 잘라낸다.
export function stripAdminScreens(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return '';
  const rawLines = raw.replace(/\r\n/g, '\n').split('\n');
  const cleanLines = rawLines.map(line => stripAnsi(line));
  const keep = new Array(rawLines.length).fill(true);

  let i = 0;
  while (i < cleanLines.length) {
    const hit = matchSignatureAt(cleanLines, i);
    if (!hit) { i++; continue; }

    // 바로 앞의 상자 테두리·설정 탭 줄·관리 명령 프롬프트도 블록에 포함한다.
    let start = i;
    for (let back = 1; back <= 2 && start - 1 >= 0; back++) {
      const prev = cleanLines[start - 1];
      if (!prev.trim() || BOX_BORDER_RE.test(prev) || promptAdminCommand(prev) || /\bSettings:\s+.*(?:Status|Config|Usage)/i.test(prev)) {
        start--;
      } else {
        break;
      }
    }

    let end = i + 1;
    while (end < cleanLines.length) {
      if (isNextUserPrompt(cleanLines[end])) break;
      end++;
    }

    for (let k = start; k < end; k++) keep[k] = false;
    i = end;
  }

  const remaining = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    if (keep[idx]) remaining.push(rawLines[idx]);
  }

  // 남은 줄이 빈 프롬프트·테두리·안내 문구뿐이면 비어 있는 것으로 본다.
  const meaningful = remaining.some(line => {
    const c = stripAnsi(line).trim();
    return Boolean(c) && !BARE_PROMPT_RE.test(c) && !BOX_BORDER_RE.test(c) && !TUI_HINT_RE.test(c);
  });
  if (!meaningful) return '';

  return remaining.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// 대화 턴 목록에서 발화가 관리 명령 하나뿐인 턴과 그 응답을 뺀다.
export function filterAdminTurns(turns = []) {
  if (!Array.isArray(turns)) return [];
  const out = [];
  let skipAssistant = false;
  for (const turn of turns) {
    if (!turn || typeof turn !== 'object') continue;
    if (turn.role === 'user') {
      if (isAdminCommand(turn.text)) {
        skipAssistant = true;
        continue;
      }
      skipAssistant = false;
      out.push(turn);
    } else if (turn.role === 'assistant') {
      if (skipAssistant) continue;
      out.push(turn);
    } else {
      out.push(turn);
    }
  }
  return out;
}

if (typeof window !== 'undefined') {
  window.hermitAdminScreens = {
    ADMIN_COMMAND_RE,
    ADMIN_SCREEN_SIGNATURES,
    isAdminCommand,
    stripAdminScreens,
    filterAdminTurns
  };
}
