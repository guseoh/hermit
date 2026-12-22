// H2 범위 토큰(설계 6단계 §8): 스크립트·에이전트에 연결 토큰 전체 대신 좁은 권한만 넘긴다.
// 파일 userData/tokens.json에는 비밀값의 sha256만 둔다. 비밀값은 만들 때 한 번만 보인다.
// 주의: 같은 사용자 계정의 프로그램은 service.json의 연결 토큰도 읽을 수 있다. 범위 토큰은 실수로 넓게 건드리는 것을 막는
// 장치이지, 같은 계정의 악성 프로그램을 막는 보안 경계가 아니다(설계 §10에 적음).
// 비밀값 모양: hmt_<id 8자리>_<무작위 43자>. 쓰는 쪽은 환경 변수 HERMIT_TOKEN에 넣는다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ALLOW = Object.freeze(['read', 'input', 'start', 'cancel']);
const EXPIRES = Object.freeze({ '15m': 15 * 60e3, '1h': 60 * 60e3, '8h': 8 * 60 * 60e3, '24h': 24 * 60 * 60e3, '7d': 7 * 24 * 60 * 60e3, '30d': 30 * 24 * 60 * 60e3 });
const SECRET = /^hmt_([0-9a-f]{8})_([A-Za-z0-9_-]{43})$/;

function file(root) { return path.join(root, 'tokens.json'); }
const hash = secret => crypto.createHash('sha256').update(secret).digest('hex');

// 대상 폴더가 토큰 프로젝트 안(같거나 아래)인지. 윈도우는 대소문자를 가리지 않는다.
function within(parent, child) {
  if (!parent) return true;
  if (typeof child !== 'string' || !child) return false;
  const norm = p => { const r = path.resolve(p).replace(/[\\/]+$/, ''); return process.platform === 'win32' ? r.toLowerCase() : r; };
  const a = norm(parent), b = norm(child);
  return b === a || b.startsWith(a + path.sep);
}

function parseExpires(value) {
  if (value == null || value === '') return EXPIRES['1h'];
  if (EXPIRES[value]) return EXPIRES[value];
  const m = /^(\d{1,4})(m|h|d)$/.exec(String(value));
  if (!m) return null;
  const ms = Number(m[1]) * { m: 60e3, h: 60 * 60e3, d: 24 * 60 * 60e3 }[m[2]];
  return ms >= 60e3 && ms <= EXPIRES['30d'] ? ms : null;
}

function createTokenStore(root, { now = Date.now } = {}) {
  const target = file(root);
  function read() {
    try {
      const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
      return raw?.version === 1 && Array.isArray(raw.tokens) ? raw.tokens : [];
    } catch { return []; }
  }
  function write(tokens) {
    fs.mkdirSync(root, { recursive: true });
    const tmp = target + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeSync(fd, JSON.stringify({ version: 1, tokens }, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, target);
  }
  const status = t => t.revokedAt ? 'revoked' : t.expiresAt <= now() ? 'expired' : 'active';
  const view = t => ({ id: t.id, name: t.name, project: t.project, allow: t.allow, createdAt: t.createdAt, expiresAt: t.expiresAt,
    revokedAt: t.revokedAt ?? null, createdBy: t.createdBy ?? null, status: status(t) });

  return {
    file: target,
    // { name, project, allow:[...], expires:'1h' } → { token:보기, secret } 또는 { error:{code,message} }
    create({ name = undefined, project = null, allow = ['read'], expires = '1h', by = 'cli' } = {}) {
      const list = Array.isArray(allow) ? [...new Set(allow)] : [];
      if (!list.length || list.some(a => !ALLOW.includes(a))) return { error: { code: 'usage', message: '허용은 ' + ALLOW.join('·') + ' 중에서 고르세요.' } };
      if (project != null && (!path.isAbsolute(project) || !fs.existsSync(project) || !fs.statSync(project).isDirectory()))
        return { error: { code: 'usage', message: '프로젝트는 있는 폴더의 절대 경로여야 합니다.' } };
      const ms = parseExpires(expires);
      if (!ms) return { error: { code: 'usage', message: '만료는 15m·1h·8h·24h·7d·30d처럼 적으세요(최대 30일).' } };
      const tokens = read().filter(t => status(t) === 'active' || now() - (t.revokedAt ?? t.expiresAt) < 7 * 24 * 60 * 60e3);
      const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : null;
      if (label && tokens.some(t => t.name === label && status(t) === 'active')) return { error: { code: 'conflict', message: '같은 이름의 쓸 수 있는 토큰이 있습니다.' } };
      let id;
      do { id = crypto.randomBytes(4).toString('hex'); } while (tokens.some(t => t.id === id));
      const secret = 'hmt_' + id + '_' + crypto.randomBytes(32).toString('base64url');
      const record = { id, name: label ?? 'token-' + id, hash: hash(secret), project: project ? path.resolve(project) : null, allow: list,
        createdAt: now(), expiresAt: now() + ms, revokedAt: null, createdBy: String(by).slice(0, 20) };
      tokens.push(record);
      write(tokens);
      return { token: view(record), secret };
    },
    list() { return read().map(view); },
    // id 또는 이름(쓸 수 있는 토큰만, 이름이 같은 만료 토큰은 건너뜀). 돌려준 값: 회수한 토큰 보기 또는 null.
    revoke(key) {
      const tokens = read();
      const t = tokens.find(x => (x.id === key || x.name === key) && status(x) === 'active');
      if (!t) return null;
      t.revokedAt = now();
      write(tokens);
      return view(t);
    },
    // 비밀값 → 쓸 수 있는 토큰 보기 또는 null(모양 틀림·없음·만료·회수).
    verify(secret) {
      const m = SECRET.exec(String(secret ?? ''));
      if (!m) return null;
      const t = read().find(x => x.id === m[1]);
      if (!t || status(t) !== 'active') return null;
      const a = Buffer.from(t.hash, 'hex'), b = Buffer.from(hash(secret), 'hex');
      return a.length === b.length && crypto.timingSafeEqual(a, b) ? view(t) : null;
    }
  };
}

module.exports = { createTokenStore, within, parseExpires, ALLOW, file };
