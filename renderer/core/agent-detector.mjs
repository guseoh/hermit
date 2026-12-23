// M2: 하이브리드 에이전트 상태 감지기 (OSC 9;4 진행률 + 선언적 Detection Manifest).
// 1순위 명시적 훅(agent-hook.ps1)이 없는 CLI(agy·opencode·aider·커스텀 TUI)에서
// xterm 마지막 15줄 패턴으로 입력 대기(권한 승인)·작업 중·실패를 자동 감지한다.
// 순수 함수(parseOscProgress, detectScreenState, normalizeManifests)는 node --test로 검증한다.

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const OSC_PROGRESS_RE = /\x1b\]9;4;([0-4])(?:;(\d{1,3}))?(?:\x07|\x1b\\)/g;

const oscStateMap = Object.freeze({
  '0': 'none',
  '1': 'normal',
  '2': 'error',
  '3': 'indeterminate',
  '4': 'paused'
});

export function parseOscProgress(chunk) {
  if (!chunk || typeof chunk !== 'string' || !chunk.includes(']9;4;')) return null;
  let last = null;
  OSC_PROGRESS_RE.lastIndex = 0;
  let m;
  while ((m = OSC_PROGRESS_RE.exec(chunk)) !== null) {
    const state = oscStateMap[m[1]] ?? 'none';
    const rawPct = m[2] !== undefined ? Number(m[2]) : null;
    const percent = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : null;
    last = { state, percent };
  }
  return last;
}

export const defaultManifests = Object.freeze([
  {
    id: 'builtin-permissions',
    agents: ['claude', 'codex', 'agy', 'custom'],
    ignore: [
      '^esc to (?:cancel|close|exit)\\b',
      '^\\? for shortcuts\\b',
      'shift\\+tab to cycle',
      'ctrl\\+o to expand',
      '^auto mode on\\b.*shift\\+tab',
      '^[─━═╭╮╰╯┌┐└┘\\s]+$'
    ],
    approval: [
      '(?:do you want to (?:proceed|continue|run|allow|make this edit|create|delete|overwrite)|allow (?:once|always)|approve this|press enter to confirm|confirm\\?|\\([yY]/[nN]\\)|\\[[yY]/[nN]\\])',
      '(?:권한.{0,12}(?:허용|승인|요청)|계속하시겠습니까|실행하시겠습니까|승인하시겠습니까)'
    ],
    question: [
      '(?:enter to select|↑↓ to navigate|space to toggle|choose an option|select an option|pick one of|어떤 방법을|선택해\\s*주세요|선택하세요)'
    ],
    waiting: [
      '(?:do you want to (?:proceed|continue|run|allow)|allow (?:once|always)|approve this|press enter to confirm|confirm\\?|\\([yY]/[nN]\\)|\\[[yY]/[nN]\\])',
      '(?:권한.{0,12}(?:허용|승인|요청)|계속하시겠습니까|실행하시겠습니까|승인하시겠습니까)',
      '(?:waiting for (?:input|user|response)|입력 대기)'
    ],
    working: [
      '[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]',
      '(?:^|\\s)(?:Thinking|Working|Generating|Running|Searching|Analyzing|Planning|Baking)\\.{2,3}(?:\\s|$)',
      '(?:생각 중|작업 중|생성 중|분석 중)…?'
    ],
    failed: [
      '(?:individual quota reached|rate limit exceeded|authentication failed|invalid api key|token expired)'
    ]
  }
]);

export function normalizeManifests(raw) {
  if (!Array.isArray(raw)) return defaultManifests.map(m => ({ ...m }));
  const compileList = list => (Array.isArray(list) ? list : [])
    .map(p => String(p ?? '').trim().slice(0, 240))
    .filter(p => { if (!p) return false; try { new RegExp(p, 'i'); return true; } catch { return false; } });
  return raw
    .filter(item => item && typeof item === 'object')
    .slice(0, 12)
    .map((item, idx) => ({
      id: String(item.id || 'custom-' + idx).slice(0, 40),
      agents: Array.isArray(item.agents) ? item.agents.map(a => String(a).toLowerCase()) : ['claude', 'codex', 'agy', 'custom'],
      ignore: compileList(item.ignore),
      approval: compileList(item.approval),
      question: compileList(item.question),
      waiting: compileList(item.waiting),
      working: compileList(item.working),
      failed: compileList(item.failed)
    }));
}

const QUOTED_OR_CODE_PREFIX_RE = /^(?:(?:>|&gt;)\s+|[+-]{1,3}\s+|\/\/|\/\*|\*\s+|#\s+|(?:const|let|var|function|return|import|export)\s+|(?:assert|expect|test|it)\s*[.(]|\d+[:|]\s+)/i;
const WRAPPED_QUOTE_RE = /["'`][^"'`]*["'`]/g;
const NUMBERED_CHOICE_RE = /^(?:[❯›>]\s*)?[1-4][.)]\s+\S/;
const QUESTION_LINE_RE = /\?\s*$/;

export function isQuotedLine(line, matchText = '') {
  const s = String(line ?? '').trim();
  if (!s) return false;
  if (QUOTED_OR_CODE_PREFIX_RE.test(s)) return true;
  if (/^["'`].*["'`][,;.]?$/.test(s)) return true;
  if (matchText) {
    const lowerMatch = matchText.toLowerCase();
    WRAPPED_QUOTE_RE.lastIndex = 0;
    let q;
    while ((q = WRAPPED_QUOTE_RE.exec(s)) !== null) {
      if (q[0].toLowerCase().includes(lowerMatch)) return true;
    }
    // 정규식 리터럴(/Do you want to proceed/i) 안에 들어 있으면 코드로 본다.
    const slashRe = /\/[^/\n]+\/[gimsuy]*/g;
    let r;
    while ((r = slashRe.exec(s)) !== null) {
      if (r[0].toLowerCase().includes(lowerMatch)) return true;
    }
  }
  return false;
}

export function filterIgnoredLines(lines, manifests = defaultManifests, agent = 'custom') {
  const agentKey = String(agent || 'custom').toLowerCase();
  const applicable = manifests.filter(m => !m.agents?.length || m.agents.includes(agentKey) || m.agents.includes('*'));
  const ignoreRes = [];
  for (const manifest of applicable) {
    for (const pat of manifest.ignore ?? []) {
      try { ignoreRes.push(new RegExp(pat, 'i')); } catch {}
    }
  }
  return (Array.isArray(lines) ? lines : [])
    .map(line => String(line ?? '').replace(ANSI_RE, '').trim())
    .filter(line => Boolean(line) && !ignoreRes.some(re => re.test(line)));
}

const TRUST_PROMPT_RE = /\bTrust this folder\?|\bYes, I trust this folder\b|^(?:[›❯>]\s*)?1\.\s*Trust and continue\b/i;

export const TRUST_SUMMARY = '폴더 신뢰 확인';
// Codex는 신뢰 질문을 화면 위쪽에 그리고 아래를 빈 줄로 채우므로, 감지 루프가 화면 전체로 한 번 더 부른다.
export function detectTrustPrompt(lines, agent) {
  if (agent !== 'claude' && agent !== 'codex') return null;
  const hit = (Array.isArray(lines) ? lines : []).some(raw => {
    const line = String(raw ?? '').replace(ANSI_RE, '').trim();
    return line && TRUST_PROMPT_RE.test(line) && !isQuotedLine(line);
  });
  return hit ? { state: 'waiting', waitKind: 'question', summary: TRUST_SUMMARY } : null;
}

// 승인 창에서 실제로 물어보는 것(명령·파일)을 꺼낸다. "Do you want to proceed?"만 보고는 허용할지 정할 수 없다.
// 확인된 모양만 읽는다: "Bash command" 같은 제목 아래 줄, "Bash(…)" 한 줄, Codex의 "$ …". 없으면 빈 글자.
export function approvalTarget(lines) {
  const clean = lines.map(line => String(line ?? '').replace(/^[\s│|]+|[\s│|]+$/g, ''));
  let ask = -1;
  clean.forEach((line, index) => { if (/^(?:Do you want|Would you like)\b/i.test(line)) ask = index; });
  for (let i = (ask < 0 ? clean.length : ask) - 1; i >= 0; i--) {
    if (/^(?:(?:Bash|PowerShell|Shell) command|(?:Edit|Write|Create|Read|Overwrite) file|Fetch|Web ?Fetch)$/i.test(clean[i])) {
      const rest = clean.slice(i + 1, ask < 0 ? undefined : ask);
      const from = rest.findIndex(Boolean);
      if (from < 0) return '';
      const to = rest.findIndex((line, index) => index > from && !line);
      return rest.slice(from, to < 0 ? undefined : to).slice(0, 4).join('').slice(0, 300);
    }
    const call = /^[●•⏺]?\s*(?:Bash|PowerShell|Edit|Write|Read|Update|Fetch)\((.+)\)$/.exec(clean[i]);
    if (call) return call[1].slice(0, 300);
  }
  const shell = clean.slice(ask < 0 ? 0 : ask).find(line => /^\$ \S/.test(line));
  return shell ? shell.slice(2, 302) : '';
}

// B9: 프롬프트 위 마지막 12줄만 근거로 삼고, 인용된 승인 문구를 무시하며, 대기를 approval/question/waiting 3종으로 나눈다.
// Codex·agy는 실측 전까지 'waiting'(확인 필요)으로만 표시한다(T-D5).
export function detectScreenState(lines, { agent = 'custom', manifests = defaultManifests } = {}) {
  const agentKey = String(agent || 'custom').toLowerCase();
  const applicable = manifests.filter(m => !m.agents?.length || m.agents.includes(agentKey) || m.agents.includes('*'));
  const cleanLines = filterIgnoredLines(lines, manifests, agentKey).slice(-12);
  if (!cleanLines.length) return { state: null, waitKind: null, summary: '' };

  const matchGroup = (kind, { rejectQuoted = false } = {}) => {
    for (const manifest of applicable) {
      for (const pat of manifest[kind] ?? []) {
        let re;
        try { re = new RegExp(pat, 'i'); } catch { continue; }
        for (let i = cleanLines.length - 1; i >= 0; i--) {
          const line = cleanLines[i];
          const hit = re.exec(line);
          if (!hit) continue;
          if (rejectQuoted && isQuotedLine(line, hit[0])) continue;
          return { line: line.slice(0, 96), index: i };
        }
      }
    }
    return null;
  };

  // Claude 선택형 질문 UI: 질문 줄(?) + 번호 선택지 2개 이상(권한 문구 아님)
  const detectClaudeQuestionUi = () => {
    const choiceLines = cleanLines.filter(l => NUMBERED_CHOICE_RE.test(l) && !isQuotedLine(l));
    const qUiHit = matchGroup('question', { rejectQuoted: true });
    if (qUiHit) {
      // 바로 위쪽의 질문 줄(?)이 있으면 요약으로 뽑는다.
      for (let i = qUiHit.index - 1; i >= 0; i--) {
        if (QUESTION_LINE_RE.test(cleanLines[i]) && !isQuotedLine(cleanLines[i])) {
          return cleanLines[i].slice(0, 96);
        }
      }
      return qUiHit.line;
    }
    if (choiceLines.length >= 2) {
      // "1. Yes" / "2. No" 계열의 권한 선택지는 승인으로 처리하므로 여기서는 일반 질문만 잡는다.
      const looksLikeYesNo = choiceLines.some(l => /\b(?:yes|allow|approve|허용|승인)\b/i.test(l))
        && choiceLines.some(l => /\b(?:no|deny|cancel|거부|취소)\b/i.test(l));
      if (!looksLikeYesNo) {
        for (let i = cleanLines.length - 1; i >= 0; i--) {
          if (QUESTION_LINE_RE.test(cleanLines[i]) && !isQuotedLine(cleanLines[i])) {
            return cleanLines[i].slice(0, 96);
          }
        }
      }
    }
    return null;
  };

  // B11: 새 폴더에서 처음 열 때 Claude·Codex가 묻는 '이 폴더를 신뢰하시겠습니까?'(둘 다 실측). 사용자가 골라야 하는 화면이다.
  const trust = detectTrustPrompt(cleanLines, agentKey);
  if (trust) return trust;

  // 우선순위: 입력 대기(승인 > 질문 > 확인 필요) > 실패 > 작업 중
  if (agentKey === 'claude') {
    const approvalHit = matchGroup('approval', { rejectQuoted: true });
    if (approvalHit) return { state: 'waiting', waitKind: 'approval', summary: approvalHit.line };
    const questionSummary = detectClaudeQuestionUi();
    if (questionSummary) return { state: 'waiting', waitKind: 'question', summary: questionSummary };
    const waitHit = matchGroup('waiting', { rejectQuoted: true });
    if (waitHit) return { state: 'waiting', waitKind: 'waiting', summary: waitHit.line };
  } else {
    // T-D5: Codex·agy는 실측 전까지 'waiting'(확인 필요)으로만 표시한다.
    const waitHit = matchGroup('waiting', { rejectQuoted: true })
      ?? matchGroup('approval', { rejectQuoted: true })
      ?? matchGroup('question', { rejectQuoted: true });
    if (waitHit) return { state: 'waiting', waitKind: 'waiting', summary: waitHit.line };
  }

  const failHit = matchGroup('failed', { rejectQuoted: true });
  if (failHit) return { state: 'failed', waitKind: null, summary: failHit.line };
  const workHit = matchGroup('working');
  if (workHit) return { state: 'working', waitKind: null, summary: workHit.line };
  return { state: null, waitKind: null, summary: '' };
}

// v2 D1: 상태와 따로 읽는 두 신호. 마지막 몇 줄에서만, 인용·코드 줄은 빼고 본다.
//   interrupted: 사용자가 진행 중인 턴을 끊었다(Claude 'Interrupted', Codex 'Conversation interrupted').
//   background:  에이전트가 입력을 받는 동안 뒤에서 도는 작업 수(Claude 바닥줄 'N background task(s)/shell(s)').
// 실패도 대기도 아니므로 정렬 상태는 바꾸지 않고, 목록 글자만 정직하게 바꾼다.
const INTERRUPTED_RE = /^(?:[⎿└│]\s*)?(?:Interrupted(?:\s+by user)?\b|■?\s*Conversation interrupted\b)/i;
// B12·B13: 'esc to interrupt'는 Claude·Codex가 턴이 도는 동안에만 바닥에 보이는 문구다(둘 다 실측).
const BUSY_RE = /\besc to interrupt\b/i;
const BACKGROUND_RE = /\b(\d{1,3})\s+(?:background\s+(?:tasks?|shells?|jobs?)|bash(?:es)?\s+running|shells?\s+running)\b/i;
export function detectScreenSignals(lines) {
  const tail = (Array.isArray(lines) ? lines : []).map(line => String(line ?? '').replace(ANSI_RE, '').trim()).filter(Boolean).slice(-8);
  let interrupted = false;
  let background = 0;
  let busy = false;
  for (const line of tail) {
    if (isQuotedLine(line)) continue;
    if (INTERRUPTED_RE.test(line)) interrupted = true;
    if (BUSY_RE.test(line)) busy = true;
    const m = BACKGROUND_RE.exec(line);
    if (m) background = Math.max(background, Number(m[1]) || 0);
  }
  return { interrupted, background, busy };
}

// 화면 행을 논리 줄로 합친다. rows: [{ text, wrapped }] — wrapped는 xterm의 isWrapped(앞 행이 폭에 걸려 이어진 행).
// 좁은 패인에서 승인 질문이 두 행으로 접히면 행마다 따로 맞춰 승인 문구를 놓치므로(B9) 합친 줄로 판정한다.
export function joinWrappedRows(rows) {
  const out = [];
  for (const row of rows ?? []) {
    const text = String(row?.text ?? '');
    if (row?.wrapped && out.length) out[out.length - 1] += text;
    else out.push(text);
  }
  return out.map(line => line.trimEnd());
}

// B9: 유휴 확정 히스테리시스(100ms 간격 3회 확인, 상한 700ms). 프로세스 종료에는 적용하지 않는다.
export function createIdleHysteresis({ intervalMs = 100, confirmCount = 3, maxWaitMs = 700 } = {}) {
  let committed = { state: null, waitKind: null, summary: '', waitingSince: null };
  let pendingIdle = null; // { firstAt, count, lastCheckAt }

  return {
    get state() { return { ...committed }; },
    reset() {
      committed = { state: null, waitKind: null, summary: '', waitingSince: null };
      pendingIdle = null;
    },
    update(detected, { now = Date.now(), exited = false } = {}) {
      const nextState = detected?.state ?? null;
      const nextKind = nextState === 'waiting' ? (detected?.waitKind ?? 'waiting') : null;
      const nextSummary = detected?.summary ?? '';

      if (exited) {
        const changed = committed.state !== null || committed.summary !== '';
        pendingIdle = null;
        committed = { state: null, waitKind: null, summary: '', waitingSince: null };
        return { committed: { ...committed }, changed, needsRecheckInMs: 0 };
      }

      if (nextState !== null) {
        pendingIdle = null;
        const waitingSince = nextState === 'waiting'
          ? (committed.state === 'waiting' && committed.waitingSince ? committed.waitingSince : now)
          : null;
        const changed = committed.state !== nextState || committed.waitKind !== nextKind || committed.summary !== nextSummary;
        committed = { state: nextState, waitKind: nextKind, summary: nextSummary, waitingSince };
        return { committed: { ...committed }, changed, needsRecheckInMs: 0 };
      }

      // 유휴 후보(nextState === null)
      if (committed.state === null) {
        pendingIdle = null;
        return { committed: { ...committed }, changed: false, needsRecheckInMs: 0 };
      }

      if (!pendingIdle) {
        pendingIdle = { firstAt: now, count: 1, lastCheckAt: now };
        return { committed: { ...committed }, changed: false, needsRecheckInMs: intervalMs };
      }

      if (now - pendingIdle.lastCheckAt >= intervalMs) {
        pendingIdle.count += 1;
        pendingIdle.lastCheckAt = now;
      }

      const elapsed = now - pendingIdle.firstAt;
      if (pendingIdle.count >= confirmCount || elapsed >= maxWaitMs) {
        pendingIdle = null;
        committed = { state: null, waitKind: null, summary: '', waitingSince: null };
        return { committed: { ...committed }, changed: true, needsRecheckInMs: 0 };
      }

      const remain = Math.max(1, maxWaitMs - elapsed);
      return { committed: { ...committed }, changed: false, needsRecheckInMs: Math.min(intervalMs, remain) };
    }
  };
}

const EFFORT_NORMALIZE = Object.freeze({
  low: 'low',
  medium: 'medium',
  high: 'high',
  'very high': 'xhigh',
  'extra high': 'xhigh',
  xhigh: 'xhigh',
  max: 'max',
  minimal: 'low',
  낮음: 'low',
  중간: 'medium',
  높음: 'high',
  '매우 높음': 'xhigh',
  최대: 'max'
});

const AGY_BANNER_RE = /^([A-Za-z][A-Za-z0-9 ._/-]{1,48}?)\s*\((Low|Medium|High|Very High|Extra High|xhigh|Max|Minimal|낮음|중간|높음|매우 높음|최대)\)$/;
const AGY_BOTTOM_RE = /^[^·•|]{1,32}\s*[·•]\s*([A-Za-z][A-Za-z0-9 ._/-]{1,48}?)\s*[·•]\s*(Low|Medium|High|Very High|Extra High|xhigh|Max|Minimal|낮음|중간|높음|매우 높음|최대)(?:\s*(?:[·•|]\s*.*)|\s{2,}.*)?$/i;
// Claude /model 출력: "Set model to Opus 5.5 (…)", "Set model to `Sonnet 5.5` and saved as your default…", "Set model to `claude-opus-5-5`".
// main/session-info.cjs의 같은 이름 정규식과 맞춘다.
const CLAUDE_SET_MODEL_RE = /\bSet model to\s+(?:`([^`\r\n]{2,64})`|([A-Za-z0-9._\-[\] ]{2,48}?)(?=\s+and saved\b|\s*\(|\s*,|…|\.(?:\s|$)|\r|\n|$))/i;

export function normalizeEffortName(raw) {
  const key = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return EFFORT_NORMALIZE[key] ?? null;
}

// A5: agy는 세션 기록이 없으므로 시작 배너와 하단 줄(마지막 12줄 영역 제한)에서 모델·추론을 읽는다.
export function detectAgyScreenModel(lines, { bannerLines = null } = {}) {
  const tail12 = (Array.isArray(lines) ? lines : [])
    .map(line => String(line ?? '').replace(ANSI_RE, '').trim())
    .filter(Boolean)
    .slice(-12);

  for (let i = tail12.length - 1; i >= 0; i--) {
    const m = AGY_BOTTOM_RE.exec(tail12[i]);
    if (m) {
      return { model: m[1].trim(), effort: normalizeEffortName(m[2]), source: 'screen', from: 'bottom' };
    }
  }
  for (let i = tail12.length - 1; i >= 0; i--) {
    const m = AGY_BANNER_RE.exec(tail12[i]);
    if (m) {
      return { model: m[1].trim(), effort: normalizeEffortName(m[2]), source: 'screen', from: 'banner' };
    }
  }
  const head = (Array.isArray(bannerLines) ? bannerLines : [])
    .map(line => String(line ?? '').replace(ANSI_RE, '').trim())
    .filter(Boolean)
    .slice(0, 24);
  for (const line of head) {
    const m = AGY_BANNER_RE.exec(line);
    if (m) {
      return { model: m[1].trim(), effort: normalizeEffortName(m[2]), source: 'screen', from: 'banner' };
    }
  }
  return null;
}

export function detectModelSwitchOutput(text) {
  const clean = String(text ?? '').replace(ANSI_RE, '');
  const m = CLAUDE_SET_MODEL_RE.exec(clean);
  if (!m) return null;
  return (m[1] ?? m[2]).trim() || null;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const storageKey = 'hermit-agent-manifests-v1';
  let customManifests = [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) customManifests = normalizeManifests(JSON.parse(raw));
  } catch {}
  const allManifests = () => [...defaultManifests, ...customManifests];

  const scanTimers = new Map();
  const hysteresisByPane = new Map();

  function hysteresisOf(paneId) {
    let h = hysteresisByPane.get(paneId);
    if (!h) {
      h = createIdleHysteresis();
      hysteresisByPane.set(paneId, h);
    }
    return h;
  }

  function renderOscBar(pane, progress) {
    if (!pane?.section) return;
    let bar = pane.section.querySelector(':scope > .pane-osc-progress');
    if (!progress || progress.state === 'none') {
      if (bar) bar.hidden = true;
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'pane-osc-progress';
      const fill = document.createElement('span');
      fill.className = 'pane-osc-progress-fill';
      bar.append(fill);
      pane.section.prepend(bar);
    }
    bar.hidden = false;
    bar.dataset.state = progress.state;
    const fill = bar.firstElementChild;
    if (fill) {
      fill.style.width = progress.state === 'indeterminate' ? '35%' : ((progress.percent ?? 100) + '%');
    }
  }

  function readLastBufferLines(pane, count = 15) {
    const buffer = pane?.terminal?.buffer?.active;
    if (!buffer) return [];
    const end = buffer.baseY + buffer.cursorY;
    let start = Math.max(0, end - count + 1);
    // 첫 행이 앞 행에서 이어진 것이면 그 줄의 시작까지(최대 8행) 거슬러 올라간다.
    for (let guard = 0; guard < 8 && start > 0 && buffer.getLine(start)?.isWrapped; guard++) start--;
    const rows = [];
    for (let i = start; i <= end; i++) {
      const line = buffer.getLine(i);
      if (line) rows.push({ text: line.translateToString(false), wrapped: line.isWrapped && rows.length > 0 });
    }
    return joinWrappedRows(rows);
  }

  // B12·B13: Claude는 커서를 입력줄에 두고 그 아래에 상태줄('… · esc to interrupt')을 그린다.
  // 커서까지만 읽는 readLastBufferLines로는 그 줄을 못 보므로, 신호는 화면 맨 아래까지 읽는다.
  function readBottomBufferLines(pane, count = 12) {
    const buffer = pane?.terminal?.buffer?.active;
    if (!buffer) return [];
    const out = [];
    for (let i = Math.max(0, buffer.length - count); i < buffer.length; i++) {
      const line = buffer.getLine(i);
      if (line) out.push(line.translateToString(true));
    }
    return out;
  }

  function readHeadBufferLines(pane, count = 24) {
    const buffer = pane?.terminal?.buffer?.active;
    if (!buffer) return [];
    const limit = Math.min(buffer.length, count);
    const out = [];
    for (let i = 0; i < limit; i++) {
      const line = buffer.getLine(i);
      if (line) out.push(line.translateToString(true));
    }
    return out;
  }

  // 화면에서 읽은 상태가 바뀌면 그 상태를 보이는 곳을 함께 다시 그린다(하나라도 빠지면 옛 상태가 남는다).
  function reportScreen(pane) {
    window.hermitWork?.signal(pane.id, { kind: 'screen-state', source: 'screen', screen: {
      state: pane.detectedState ?? null, waitKind: pane.detectedWaitKind ?? null, waitingSince: pane.detectedWaitingSince ?? null,
      busy: Boolean(pane.screenBusy), interrupted: Boolean(pane.screenInterrupted), background: pane.screenBackground ?? 0
    } });
  }

  function screenStateChanged(pane) {
    reportScreen(pane);
    window.scheduleTerminalList?.();
    window.hermitApprovalDock?.sync?.();
    window.hermitRecapBar?.syncPane?.(pane);
    window.hermitComposerDock?.onStateChange?.(pane);
  }

  function scanPane(pane) {
    if (!pane) return;
    if (!pane.running || pane.exited) {
      // 프로세스 종료에는 유휴 히스테리시스를 적용하지 않고 즉시 비운다(B9).
      const h = hysteresisByPane.get(pane.id);
      if (h) h.update(null, { exited: true });
      if (pane.detectedState || pane.detectedWaitKind || pane.detectedWaitingSince) {
        pane.detectedState = undefined;
        pane.detectedWaitKind = null;
        pane.detectedWaitingSince = null;
        pane.detectedSummary = '';
        pane.screenInterrupted = false;
        pane.screenBackground = 0;
        pane.screenBusy = false;
        screenStateChanged(pane);
      }
      return;
    }
    // 에이전트 CLI가 실행 중이 아닌 순수 PowerShell 프롬프트는 스캔하지 않는다.
    const isAgent = window.hermitTerminalConfig?.isAgentTerminal?.(pane) ?? (pane.launcher && pane.launcher !== 'shell' && pane.launcher !== 'pwsh');
    if (!isAgent) {
      hysteresisByPane.delete(pane.id);
      if (pane.detectedState) {
        pane.detectedState = undefined;
        pane.detectedWaitKind = null;
        pane.detectedWaitingSince = null;
        pane.detectedSummary = '';
        pane.screenInterrupted = false;
        pane.screenBackground = 0;
        pane.screenBusy = false;
        screenStateChanged(pane);
      }
      return;
    }
    const agent = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher ?? 'custom';
    // TUI 안내 문구를 제외한 마지막 12줄을 충분히 확보하기 위해 20줄 읽어 영역 제한(12줄)을 적용한다.
    const lines = readLastBufferLines(pane, 20);
    let detected = detectScreenState(lines, { agent, manifests: allManifests() });
    if (detected.state !== 'waiting') detected = detectTrustPrompt(readBottomBufferLines(pane, pane.terminal?.rows ?? 40), agent) ?? detected;
    const { committed, changed, needsRecheckInMs } = hysteresisOf(pane.id).update(detected, { now: Date.now(), exited: false });

    const paneChanged = changed
      || pane.detectedState !== (committed.state ?? undefined)
      || pane.detectedWaitKind !== committed.waitKind
      || pane.detectedSummary !== committed.summary
      || pane.detectedWaitingSince !== committed.waitingSince;

    // v2 D1: 끊김·백그라운드 신호. 작업 중·대기 중이면 끊김 표시는 지난 일이므로 버린다.
    const bottom = detectScreenSignals(readBottomBufferLines(pane));
    const signals = { ...detectScreenSignals(lines), busy: bottom.busy };
    const interrupted = signals.interrupted && committed.state !== 'working' && committed.state !== 'waiting';
    const busyChanged = Boolean(pane.screenBusy) !== signals.busy;
    const signalChanged = Boolean(pane.screenInterrupted) !== interrupted || (pane.screenBackground ?? 0) !== signals.background || busyChanged;
    pane.screenInterrupted = interrupted;
    pane.screenBackground = signals.background;
    pane.screenBusy = signals.busy;
    if (busyChanged) pane.screenBusySince = Date.now();
    window.hermitScreenBusy?.(pane, busyChanged);

    pane.detectedAt = Date.now();
    pane.detectedState = committed.state ?? undefined;
    pane.detectedWaitKind = committed.waitKind;
    pane.detectedWaitingSince = committed.waitingSince;
    pane.detectedSummary = committed.summary;
    pane.detectedCommand = committed.state === 'waiting' ? approvalTarget(readBottomBufferLines(pane, pane.terminal?.rows ?? 40)) : '';

    if (needsRecheckInMs > 0 && !scanTimers.has(pane.id)) {
      scanTimers.set(pane.id, setTimeout(() => {
        scanTimers.delete(pane.id);
        scanPane(pane);
      }, needsRecheckInMs));
    }

    if (agent === 'agy') {
      const agyModel = detectAgyScreenModel(lines.slice(-12), { bannerLines: readHeadBufferLines(pane, 24) });
      if (agyModel && (pane.screenModel?.model !== agyModel.model || pane.screenModel?.effort !== agyModel.effort)) {
        pane.screenModel = agyModel;
        window.hermitSessions?.setScreenModel?.(pane.id, 'agy', agyModel);
      }
    }

    if (paneChanged || signalChanged) screenStateChanged(pane);
  }

  function feed(pane, chunk) {
    if (!pane || !chunk) return;
    const osc = parseOscProgress(chunk);
    if (osc) {
      pane.oscProgress = osc;
      renderOscBar(pane, osc);
    }
    // Claude /model 결과("Set model to Opus 5.5…")를 보면 즉시 모델 표시를 갱신한다.
    const switched = detectModelSwitchOutput(chunk);
    if (switched) {
      const agent = window.hermitTerminalConfig?.runningAgent?.(pane) ?? pane.launcher;
      if (agent === 'claude') {
        window.hermitSessions?.recordLiveModel?.(pane.id, 'claude', switched, pane.tab?.task?.model ?? pane.nextModel ?? null);
      }
    }
    if (scanTimers.has(pane.id)) clearTimeout(scanTimers.get(pane.id));
    scanTimers.set(pane.id, setTimeout(() => {
      scanTimers.delete(pane.id);
      scanPane(pane);
    }, 350));
  }

  function clear(pane) {
    if (!pane) return;
    if (scanTimers.has(pane.id)) { clearTimeout(scanTimers.get(pane.id)); scanTimers.delete(pane.id); }
    hysteresisByPane.delete(pane.id);
    pane.detectedState = undefined;
    pane.detectedWaitKind = null;
    pane.detectedWaitingSince = null;
    pane.detectedSummary = '';
    pane.detectedCommand = '';
    pane.screenModel = null;
    pane.oscProgress = null;
    renderOscBar(pane, null);
    reportScreen(pane);
  }

  window.hermitAgentDetector = {
    feed,
    clear,
    scanPane,
    parseOscProgress,
    detectScreenState,
    createIdleHysteresis,
    isQuotedLine,
    filterIgnoredLines,
    detectAgyScreenModel,
    detectModelSwitchOutput,
    defaultManifests
  };
}
