// 앱 로그: 오류와 주요 사건을 userData/logs/hermit.log에 남긴다(1 MB에서 .1로 돌림). 밖으로 보내지 않는다.
// 터미널 출력·입력한 글은 적지 않는다. 오류 문구에 섞인 토큰·이메일·홈 폴더 이름은 적기 전에 가린다.
// 같은 문구가 되풀이되면 10초에 한 번만 적고 건너뛴 수를 남긴다(오류 폭주로 디스크를 채우지 않게).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LIMIT = 1024 * 1024;
const REPEAT_MS = 10000;
const MAX_KEYS = 200;
const LEVELS = new Set(['info', 'warn', 'error']);

/** @type {Array<[RegExp, string]>} */
const secrets = [
  [/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[a-z]-[A-Za-z0-9-]{10,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,})/g, '<토큰>'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '<토큰>'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 <토큰>'],
  [/((?:api[_-]?key|token|secret|password|passwd)["']?\s*[=:]\s*["']?)[^\s"'&,;]{6,}/gi, '$1<가림>'],
  [/(\w+:\/\/)[^\s/:@]+:[^\s/@]+@/g, '$1<가림>@'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '<이메일>']
];
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 홈 폴더는 ~로. C:\Users\이름, C:/Users/이름, file:///C:/Users/이름, JSON 안의 C:\\Users\\이름을 모두 잡는다.
function redact(text, { home = os.homedir() } = {}) {
  let out = String(text ?? '');
  if (home) {
    const forms = home.split(/[\\/]+/).filter(Boolean).flatMap(part => part === encodeURIComponent(part) ? [[part]] : [[part, encodeURIComponent(part)]]);
    const pattern = forms.map(names => '(?:' + names.map(escapeRegExp).join('|') + ')').join('[\\\\/]+');
    out = out.replace(new RegExp((home.startsWith('/') ? '/' : '') + pattern + '(?![A-Za-z0-9_-])', 'gi'), '~');
  }
  for (const [pattern, replacement] of secrets) out = out.replace(pattern, replacement);
  return out;
}

function describe(value) {
  if (value instanceof Error || (value && typeof value === 'object' && typeof value.stack === 'string')) {
    const message = String(value.message ?? '');
    const stack = String(value.stack ?? '');
    return (value.code ? '[' + value.code + '] ' : '') + (stack.includes(message) ? stack || message : message + '\n' + stack);
  }
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

function createAppLog({ directory = undefined, limit = LIMIT, now = Date.now, home = undefined } = {}) {
  const file = path.join(directory, 'hermit.log');
  const seen = new Map();
  let ready = false;

  function write(level, source, value) {
    const text = redact(describe(value), { home }).slice(0, 4000);
    const at = now();
    const key = source + '|' + text.slice(0, 300);
    const last = seen.get(key);
    if (last && at - last.at < REPEAT_MS) { last.skipped++; return false; }
    seen.delete(key);
    seen.set(key, { at, skipped: 0 });
    if (seen.size > MAX_KEYS) seen.delete(seen.keys().next().value);
    const repeated = last?.skipped ? ' (같은 내용 ' + last.skipped + '번 생략)' : '';
    const line = new Date(at).toISOString() + ' ' + (LEVELS.has(level) ? level : 'info').padEnd(5) + ' [' + String(source).slice(0, 40) + '] ' +
      text.trimEnd().replace(/\r?\n/g, '\n    ') + repeated + '\n';
    try {
      if (!ready) { fs.mkdirSync(directory, { recursive: true }); ready = true; }
      try { if (fs.statSync(file).size > limit) fs.renameSync(file, file + '.1'); } catch { /* 아직 파일이 없음 */ }
      fs.appendFileSync(file, line, { mode: 0o600 });
      return true;
    } catch { ready = false; return false; } // 로그를 못 남긴다고 앱이 멈추면 안 된다.
  }

  // 마지막 max글자(돌린 파일까지 거슬러). 잘린 첫 줄은 버린다.
  function tail(max = 64 * 1024) {
    let text = '';
    for (const name of [file + '.1', file]) try { text += fs.readFileSync(name, 'utf8'); } catch { /* 없으면 건너뜀 */ }
    if (text.length <= max) return text;
    const cut = text.slice(-max);
    return cut.slice(cut.indexOf('\n') + 1);
  }

  return {
    file, directory, tail, write,
    info: (source, value) => write('info', source, value),
    warn: (source, value) => write('warn', source, value),
    error: (source, value) => write('error', source, value)
  };
}

module.exports = { createAppLog, redact };
