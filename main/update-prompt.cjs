// 받아 둔 업데이트가 있을 때 앱을 끄면 설치가 조용히(/S) 진행돼 사용자가 알아차리지 못한다.
// 종료 직전에 "설치하고 다시 시작 / 설치하고 종료 / 취소"를 물어 설치가 일어난다는 것을 보여 준다.
// Electron에 의존하지 않는 판단·문구·릴리스 내역 정리를 여기에 두고 단위 테스트한다.

// 종료를 물어볼지: 받아 둔 버전이 있고, 이미 정하지 않았고, Windows 종료·로그오프 중이 아닐 때만.
function askOnQuit({ pending, available, decided, systemEnding } = {}) {
  return !!(available && typeof pending === 'string' && pending && !decided && !systemEnding);
}

// cancelable: 창이 아직 있어 종료를 취소할 수 있는지(창이 이미 닫혔으면 취소는 의미가 없다).
function quitDialog(version, cancelable = true) {
  const label = version ? 'v' + version : '새 버전';
  const buttons = ['설치하고 다시 시작', '설치하고 종료'];
  const choices = ['restart', 'install'];
  if (cancelable) { buttons.push('취소'); choices.push('cancel'); }
  return {
    options: {
      type: 'info',
      title: 'Hermit 업데이트',
      message: label + ' 업데이트를 받아 두었습니다.',
      detail: '종료하면 업데이트를 설치합니다. 설치에는 몇 초에서 1분쯤 걸리고 진행 창은 따로 뜨지 않습니다.\n'
        + '"설치하고 다시 시작"을 고르면 설치가 끝난 뒤 Hermit을 새 버전으로 다시 엽니다.',
      buttons,
      defaultId: 0,
      cancelId: cancelable ? buttons.length - 1 : 1,
      noLink: true
    },
    choices
  };
}

function choiceAt(dialog, response) {
  return dialog.choices[response] ?? (dialog.choices.includes('cancel') ? 'cancel' : 'install');
}

// ── 유휴 자동 설치·확인 주기 ──────────────────────────────────────────────
// 예전에는 PC 전체 유휴 시간(getSystemIdleTime)만 봐서, 다른 앱을 계속 쓰면 설치가 영영 일어나지 않았다.
// 이제는 "Hermit을 쓰지 않은 시간"을 본다. 창에 포커스가 있으면 PC 유휴 시간이 곧 Hermit 유휴 시간이고,
// 포커스가 없으면(다른 앱 사용·트레이로 숨김) 마지막으로 Hermit을 쓴 때부터 센다.
const IDLE_INSTALL_SECONDS = 10 * 60;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;      // 정기 확인 1시간
const CHECK_MIN_GAP_MS = 15 * 60 * 1000;       // 창 포커스·절전 해제 때 확인은 15분에 한 번까지
const MAX_NOTES_LENGTH = 2000;                 // 릴리스 내역 최대 보관·표시 길이
const PREVIEW_MAX_LINES = 4;
const PREVIEW_MAX_CHARS = 240;

// focused: 창이 보이고 포커스가 있음, systemIdle: 초, lastUsedAt·now: ms
function hermitIdleSeconds({ focused, systemIdle = 0, lastUsedAt = 0, now = Date.now() } = {}) {
  if (focused) return Math.max(0, Number(systemIdle) || 0);
  return Math.max(0, Math.floor((now - (Number(lastUsedAt) || 0)) / 1000));
}

// working·waiting: 에이전트 턴과 승인·입력 대기, busy: 다시 시작하면 끊기는 일(셸 명령·턴 신호 없는 CLI·진행 중인 파이프라인).
function shouldIdleInstall({ enabled = true, pending, working = 0, waiting = 0, busy = 0, idleSeconds = 0 } = {}) {
  return !!(enabled && typeof pending === 'string' && pending && !working && !waiting && !busy && idleSeconds >= IDLE_INSTALL_SECONDS);
}

// main의 실행 기록(main/runs.cjs)으로 한 번 더 막는다: Hermit 터미널(paneId 있음)에서 턴이 돌거나 승인·입력을 기다리는 실행 수.
// 렌더러가 보낸 개수가 늦거나 빠져도 이 값이 있으면 설치하지 않는다. 앱 밖 셸의 실행(source 'shell')은 다시 시작해도 끊기지 않는다.
function activeTurnRuns(list = []) {
  if (!Array.isArray(list)) return 0;
  return list.filter(run => run && run.paneId && run.source !== 'shell' && (run.status === 'working' || run.status === 'waiting')).length;
}

// 정기 확인(1시간)이든 포커스·절전 해제 같은 계기든, 마지막 확인에서 15분은 지났을 때만 다시 묻는다.
// 사용자가 "지금 확인"을 누른 경우(manual: true)에는 15분 제한을 우회한다.
function shouldCheck({ lastCheckAt = 0, now = Date.now(), manual = false } = {}) {
  if (manual) return true;
  return !lastCheckAt || now - lastCheckAt >= CHECK_MIN_GAP_MS;
}

// ── 릴리스 내역 정리(HTML·배열 → 안전한 일반 텍스트) ─────────────────────────
const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
};

function decodeHtmlEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (Object.hasOwn(NAMED_ENTITIES, lower)) return NAMED_ENTITIES[lower];
    if (lower.startsWith('#x')) {
      const num = parseInt(lower.slice(2), 16);
      if (Number.isFinite(num) && num > 0 && num <= 0x10ffff) return String.fromCodePoint(num);
    } else if (lower.startsWith('#')) {
      const num = parseInt(lower.slice(1), 10);
      if (Number.isFinite(num) && num > 0 && num <= 0x10ffff) return String.fromCodePoint(num);
    }
    return match;
  });
}

function stripHtmlToText(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  let text = raw.replace(/\r\n?/g, '\n');
  // 숨김 주석·스크립트·스타일 블록 제거
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  // 목록·줄바꿈·블록 태그를 일반 텍스트 줄 구조로 변환
  text = text.replace(/<li\b[^>]*>/gi, '\n- ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<hr\s*\/?>/gi, '\n');
  text = text.replace(/<\/(?:p|div|li|ul|ol|h[1-6]|tr|blockquote|pre|section|article)>/gi, '\n');
  // 나머지 모든 태그 제거
  text = text.replace(/<[^>]+>/g, '');
  text = decodeHtmlEntities(text);
  // 줄 단위 공백 정리 및 연속 빈 줄 축소
  const lines = text.split('\n').map(line => line.replace(/[ \t]+/g, ' ').trim());
  const cleaned = [];
  let blankRun = 0;
  for (const line of lines) {
    if (!line) {
      if (cleaned.length && blankRun === 0) cleaned.push('');
      blankRun++;
    } else {
      blankRun = 0;
      cleaned.push(line);
    }
  }
  while (cleaned.length && !cleaned[cleaned.length - 1]) cleaned.pop();
  return cleaned.join('\n');
}

function truncateText(text, maxLength = MAX_NOTES_LENGTH) {
  if (typeof text !== 'string') return '';
  const limit = Number.isInteger(maxLength) && maxLength > 1 ? maxLength : MAX_NOTES_LENGTH;
  if (text.length <= limit) return text;
  let cut = limit - 1;
  // 서로게이트 쌍(이모지 등) 중간에서 잘리지 않게 조정
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut--;
  return text.slice(0, Math.max(0, cut)).trimEnd() + '…';
}

// electron-updater의 releaseNotes(HTML 문자열 또는 { version, note } 배열)를 안전한 텍스트로 정규화한다.
function normalizeReleaseNotes(releaseNotes, { maxLength = MAX_NOTES_LENGTH } = {}) {
  if (!releaseNotes) return '';
  let combined = '';
  if (typeof releaseNotes === 'string') {
    combined = stripHtmlToText(releaseNotes);
  } else if (Array.isArray(releaseNotes)) {
    const items = [];
    for (const entry of releaseNotes) {
      if (typeof entry === 'string') {
        const body = stripHtmlToText(entry);
        if (body) items.push({ version: '', body });
      } else if (entry && typeof entry === 'object') {
        const version = typeof entry.version === 'string' ? entry.version.trim() : '';
        const body = stripHtmlToText(typeof entry.note === 'string' ? entry.note : '');
        if (body) items.push({ version, body });
      }
    }
    if (items.length === 1) {
      combined = items[0].body;
    } else if (items.length > 1) {
      combined = items
        .map(item => (item.version ? `v${item.version.replace(/^v/i, '')}\n${item.body}` : item.body))
        .join('\n\n');
    }
  }
  return truncateText(combined.trim(), maxLength);
}

// 설정 카드에서 긴 내역을 접어 보여 주기 위한 미리보기 계산.
function previewReleaseNotes(text, { maxLines = PREVIEW_MAX_LINES, maxChars = PREVIEW_MAX_CHARS } = {}) {
  if (typeof text !== 'string' || !text.trim()) return { preview: '', truncated: false };
  const lines = text.split('\n');
  let truncated = false;
  let sliced = text;
  if (lines.length > maxLines) {
    sliced = lines.slice(0, maxLines).join('\n');
    truncated = true;
  }
  if (sliced.length > maxChars) {
    sliced = truncateText(sliced, maxChars);
    truncated = true;
  } else if (truncated && !sliced.endsWith('…')) {
    sliced = sliced.trimEnd() + '…';
  }
  return { preview: sliced, truncated };
}

// 업데이트 뒤 첫 실행에서 "새 버전에서 바뀐 것"을 한 번만 보일지 판단한다.
function shouldShowWhatsNew({ currentVersion, record } = {}) {
  const current = typeof currentVersion === 'string' ? currentVersion.trim().replace(/^v/i, '') : '';
  if (!current || !record || typeof record !== 'object') return false;
  const saved = typeof record.version === 'string' ? record.version.trim().replace(/^v/i, '') : '';
  if (!saved || saved !== current) return false;
  if (record.shown === true) return false;
  return typeof record.notes === 'string' && record.notes.trim().length > 0;
}

function createUpdateNotesRecord({ version = '', notes = '', shown = false } = {}) {
  return {
    version: typeof version === 'string' ? version.trim().replace(/^v/i, '') : '',
    notes: normalizeReleaseNotes(notes),
    shown: shown === true
  };
}

function formatCheckError(error) {
  const raw = typeof error === 'string' ? error : (error?.message || '');
  const firstLine = String(raw).split(/\r?\n/)[0].trim();
  if (!firstLine) return '업데이트를 확인하지 못했습니다.';
  return '확인 실패: ' + truncateText(firstLine, 140);
}

// 받아 둔 버전과 업데이트 확인 상태(main.cjs가 갱신하고 main/ipc/updates.cjs가 렌더러에 알려 준다).
const state = {
  version: '',
  notes: '',
  lastCheckAt: 0,
  checkStatus: 'idle',
  checkMessage: '',
  whatsNew: null
};

module.exports = {
  askOnQuit, quitDialog, choiceAt, state,
  hermitIdleSeconds, shouldIdleInstall, activeTurnRuns, shouldCheck, IDLE_INSTALL_SECONDS, CHECK_INTERVAL_MS, CHECK_MIN_GAP_MS,
  MAX_NOTES_LENGTH, PREVIEW_MAX_LINES, PREVIEW_MAX_CHARS,
  stripHtmlToText, normalizeReleaseNotes, previewReleaseNotes,
  shouldShowWhatsNew, createUpdateNotesRecord, formatCheckError
};
