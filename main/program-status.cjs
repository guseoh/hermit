// 터미널의 프로그램이 스스로 알리는 상태(OSC 7501, Program Status Protocol 0.4).
// Claude Code와 Antigravity는 먼저 물어보고 답이 늦으면 상태를 보내지 않으므로, PTY를 가진 프로세스가 출력을 받는 즉시 답한다.
//  - 터미널에 찍히는 글은 누구나 흉내 낼 수 있다. 표시에만 쓰고 승인·검증의 근거로 쓰지 않는다.
//  - 답은 정해진 글 하나다. 받은 글을 되돌려 쓰지 않는다.
//  - 끄기: HERMIT_PROGRAM_STATUS=0
const START = '\x1b]7501;';
const MAX = 4096;
const STATES = new Set(['idle', 'working', 'done', 'blocked', 'error', 'clear']);
const KINDS = new Set(['permission', 'question', 'auth']);
const REPLIES = { max: 5, ms: 10000 };
const REPORTS = { max: 30, ms: 1000 };
const segment = /^[A-Za-z0-9_.+-]{1,32}$/;

// 한 줄 설명. 규격의 크기를 넘거나 제어 문자가 있으면 신호를 통째로 버린다(undefined).
function decodeText(value, maxEncoded, maxBytes) {
  if (value.length > maxEncoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return undefined;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > maxBytes) return undefined;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return undefined; }
  if (/[\x00-\x1f\x7f-\x9f]/.test(text)) return undefined;
  return text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim();
}

// 신호 본문 하나. 쓸 수 없으면 null. 번호(id)가 붙은 하위 작업은 아직 쓰지 않는다.
function parseReport(body) {
  const pairs = new Map();
  for (const part of body.split(':')) {
    const cut = part.indexOf('=');
    if (cut < 0) continue;
    const key = part.slice(0, cut).trim(), value = part.slice(cut + 1).trim();
    if (key.length > 16) return null;
    if (/^[a-z]+$/.test(key) && /^[A-Za-z0-9_.,+/=-]*$/.test(value)) pairs.set(key, value);
  }
  const state = pairs.get('state'), app = pairs.get('app') ?? '';
  if (!STATES.has(state) || pairs.has('id') || app.length > 32) return null;
  const message = decodeText(pairs.get('msg') ?? '', 2732, 2048);
  if (message === undefined || decodeText(pairs.get('title') ?? '', 256, 192) === undefined) return null;
  const kind = pairs.get('kind');
  return { state, kind: state === 'blocked' && KINDS.has(kind) ? kind : null, app: segment.test(app) ? app : null, message: message || null };
}

// 시스템 ConPTY는 날것으로 쓴 OSC를 프로그램에 넘기지 않는다. 글자마다 키 입력(win32-input-mode)으로 바꾸면 도착한다.
const asKeys = text => [...text].map(ch => '\x1b[0;0;' + ch.charCodeAt(0) + ';1;0;1_').join('');
// 시스템 ConPTY는 그 형식을 한 번 받으면 뒤에 홀로 온 ESC를 넘기지 않고 붙잡아 둔다. 그 터미널에는 Esc도 키 입력(누름·뗌)으로 보낸다.
const ESC_KEY = '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_';

// 조각의 끝이 신호의 앞부분이면 그 자리, 아니면 -1. 출력마다 부르므로 앞부분이 들어갈 만큼의 끝만 본다.
function partialStart(text) {
  const tail = text.slice(1 - START.length), at = tail.lastIndexOf('\x1b');
  return at >= 0 && START.startsWith(tail.slice(at)) ? text.length - tail.length + at : -1;
}

/** 터미널 하나. feed로 출력을 흘려 넣는다. onState에는 { state, kind, app, message, at }가 온다(state 'clear'는 지움). */
function createProgramStatus({ write, onState = () => {}, now = Date.now, platform = process.platform, enabled = process.env.HERMIT_PROGRAM_STATUS !== '0',
  setTimer = (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; }, clearTimer = clearTimeout }) {
  let carry = '', current = null, last = '', timer = null, held = null, ended = false, sentKeys = false;
  const replied = [], reported = [];
  const allow = (times, limit) => {
    const at = now();
    while (times.length && at - times[0] >= limit.ms) times.shift();
    return times.length < limit.max && !!times.push(at);
  };

  function reply(end) {
    if (!allow(replied, REPLIES)) return;
    const text = START + '?' + end;
    const keys = platform === 'win32';
    try { write(keys ? asKeys(text) : text); sentKeys ||= keys; } catch { /* 이미 끝난 터미널 */ }
  }
  // 신호가 쏟아지면 잠시 모았다가 마지막 상태만 알린다.
  function announce(record) {
    if (timer === null && allow(reported, REPORTS)) { onState(record); return; }
    held = record;
    timer ??= setTimer(() => { timer = null; const next = held; held = null; if (next && !ended) announce(next); }, REPORTS.ms);
  }
  function handle(body, end) {
    if (body === '?') { reply(end); return; }
    const report = parseReport(body);
    if (!report) return;
    const key = JSON.stringify(report);
    if (key === last) return;
    last = key;
    const record = { ...report, at: now() };
    current = report.state === 'clear' ? null : record;
    announce(record);
  }

  return {
    feed(chunk) {
      if (!enabled || ended) return;
      if (!carry && !chunk.includes(START)) {
        const at = partialStart(chunk);
        if (at >= 0) carry = chunk.slice(at);
        return;
      }
      const text = carry + chunk;
      carry = '';
      let from = 0;
      for (;;) {
        const start = text.indexOf(START, from);
        if (start < 0) break;
        const body = start + START.length;
        let end = body;
        while (end < text.length && !'\x07\x1b\x18\x1a'.includes(text[end])) end++;
        // 끝이 아직 오지 않았다. 너무 길면 버린다.
        if (end >= text.length || (text[end] === '\x1b' && end + 1 >= text.length)) {
          if (text.length - start < MAX) { carry = text.slice(start); return; }
          from = end;
          break;
        }
        const st = text[end] === '\x07' ? '\x07' : text[end] === '\x1b' && text[end + 1] === '\\' ? '\x1b\\' : null;
        if (st && end + st.length - start <= MAX) handle(text.slice(body, end), st);
        from = st ? end + st.length : end; // 다른 제어 문자가 끼어들면 취소된 신호다.
      }
      const rest = text.slice(from), at = partialStart(rest);
      if (at >= 0) carry = rest.slice(at);
    },
    // 이 터미널에 보내는 입력은 모두 여기를 지난다. ESC로만 된 입력이 아니면 그대로 쓴다.
    input(text) { write(sentKeys && /^\x1b+$/.test(text) ? ESC_KEY.repeat(text.length) : text); },
    current: () => current,
    dispose() { ended = true; held = null; if (timer !== null) clearTimer(timer); timer = null; }
  };
}

module.exports = { createProgramStatus };
