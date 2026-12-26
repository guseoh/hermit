// T21 로컬 명령·사건 프로토콜.
// Electron 없이 도는 순수 모듈이다. 상태 파이프(v1, GUI 안)와 실행 서비스(v2, 사용자별 프로세스)가 함께 쓴다.
//  - 형식: 요청 {v:2,id,op,auth,scope,expect,data} / 응답 {v:2,re,ok,result|error:{code,message,retryable}} / 사건 {v:2,ev,sub,seq,epoch,data}
//  - 협상: hello에서 가장 높은 공통 버전을 고른다. v1(hermit.ps1)은 그대로 받는다.
//  - 분류: 읽기·보고·실행·GUI 전용. 검사 순서는 인증 → 버전 → 분류 → 범위 → 대상 세대 → 소유권(실행 함수는 맨 마지막).
const { randomUUID } = require('node:crypto');

const PROTOCOLS = Object.freeze([2, 1]);
// 대화 연결을 맡을 수 있다는 표시. v0.1.134~136의 서비스는 'links'라고 하지만 보내기 전에 권한을 맞추지 않으므로 맡기지 않는다.
const LINKS = 'links-2';
// 대화를 복사해서 열 줄 안다는 표시. 모르는 서비스(v0.1.137~138)는 fork를 버리고 빈 대화를 열므로 복사본을 맡기지 않는다.
const LINK_FORK = 'links-fork';
// Antigravity 대화를 맡을 수 있다는 표시. 모르는 서비스는 '대화로 쓸 수 없는 CLI'라고 거절한다.
const LINK_AGY = 'links-agy';
/** 이 대화를 맡으려면 서비스가 알려야 할 표시들. */
const linkFeatures = ({ provider = 'codex', fork = null } = {}) => [LINKS, ...(fork ? [LINK_FORK] : []), ...(provider === 'agy' ? [LINK_AGY] : [])];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 명령 분류. 새 명령은 여기에 넣어야 받는다(분류 없는 명령은 unknown-op).
const classes = Object.freeze({
  read: new Set(['hello', 'ping', 'status', 'resolve', 'wait', 'pipeline', 'spaces', 'runtime', 'runtime-events', 'runtime-negotiate',
    'tail', 'subscribe', 'unsubscribe', 'live', 'recovered', 'chat-live', 'chat-replay', 'jobs-state', 'output-read', 'inspect',
    'workflow-snapshot', 'workflow-subscribe', 'link-snapshot']),
  report: new Set(['run-start', 'run-end', 'ack']),
  exec: new Set(['input', 'prompt', 'send-keys', 'agent-start', 'close', 'runtime-command', 'pty-spawn', 'pty-input', 'pty-resize',
    'pty-close', 'claim', 'release', 'shutdown', 'chat-send', 'chat-abort', 'pty-launch',
    'workflow-start', 'workflow-pause', 'workflow-resume', 'workflow-retry', 'workflow-cancel', 'workflow-approve',
    'link-open', 'link-load', 'link-send', 'link-steer', 'link-answer', 'link-cancel', 'link-set', 'link-close']),
  gui: new Set(['focus', 'focus-direction', 'browser', 'layout', 'rename', 'spawn', 'pipeline-control'])
});
function classify(op) {
  for (const [name, set] of Object.entries(classes)) if (set.has(op)) return name;
  return null;
}

// 오류 코드표. retryable: 같은 요청 ID로 다시 보내도 안전하고 의미가 있는가.
// exit: 새 CLI 명령(6단계 §3.4)의 종료 코드. 0 성공 · 1 실패 · 2 사용법 · 3 결과 미확인 · 4 연결 없음 · 5 거절 · 6 충돌 · 124 시간 초과.
const errors = Object.freeze({
  unauthorized: { retryable: false, exit: 5, message: '토큰이 맞지 않습니다.' },
  'cap-denied': { retryable: false, exit: 5, message: '이 능력 토큰으로는 할 수 없습니다.' },
  'token-denied': { retryable: false, exit: 5, message: '이 범위 토큰으로는 할 수 없습니다.' },
  'unsupported-version': { retryable: false, exit: 4, message: '지원하지 않는 프로토콜 버전입니다.' },
  invalid: { retryable: false, exit: 2, message: '요청 형식이 맞지 않습니다.' },
  usage: { retryable: false, exit: 2, message: '명령 사용법이 맞지 않습니다.' },
  'unknown-op': { retryable: false, exit: 2, message: '알 수 없는 명령입니다.' },
  'out-of-scope': { retryable: false, exit: 5, message: '다른 프로젝트의 대상입니다.' },
  'stale-target': { retryable: false, exit: 6, message: '대상 실행이 바뀌었습니다.' },
  'unknown-target': { retryable: false, exit: 1, message: '대상을 찾을 수 없습니다.' },
  busy: { retryable: true, exit: 6, message: '다른 곳이 입력 소유권을 가지고 있습니다.' },
  'not-owner': { retryable: false, exit: 5, message: '입력 소유권이 없습니다.' },
  'bad-sequence': { retryable: false, exit: 6, message: '요청 순서가 맞지 않습니다.' },
  'no-gui': { retryable: true, exit: 4, message: '연결된 창이 없습니다.' },
  unsupported: { retryable: false, exit: 2, message: '지원하지 않는 동작입니다.' },
  'not-ready': { retryable: true, exit: 6, message: '지금 상태에서는 할 수 없습니다.' },
  offline: { retryable: true, exit: 4, message: 'Hermit 창과 실행 서비스가 모두 꺼져 있습니다.' },
  'control-off': { retryable: false, exit: 5, message: '외부 제어가 꺼져 있습니다.' },
  'pane-denied': { retryable: false, exit: 5, message: '이 터미널은 외부 제어를 차단했습니다.' },
  expired: { retryable: false, exit: 5, message: '권한이 만료됐습니다.' },
  duplicate: { retryable: false, exit: 6, message: '이미 같은 대상이 실행 중입니다.' },
  uncertain: { retryable: false, exit: 3, message: '결과를 확인하지 못했습니다. 다시 실행하지 않았습니다.' },
  'service-lost': { retryable: false, exit: 3, message: '실행 서비스가 끝나 결과를 확인하지 못했습니다.' },
  timeout: { retryable: true, exit: 124, message: '시간 안에 끝나지 않았습니다.' },
  'disk-full': { retryable: true, exit: 1, message: '저장 공간이 부족합니다.' },
  'service-starting': { retryable: true, exit: 4, message: '실행 서비스가 시작하는 중입니다.' },
  'version-mismatch': { retryable: false, exit: 4, message: '서비스와 창의 버전이 맞지 않습니다.' },
  failed: { retryable: false, exit: 1, message: '실행하지 못했습니다.' }
});
// 상태 파이프 v1의 오류 이름 → 표의 코드(같은 뜻을 한 이름으로).
const aliases = Object.freeze({ 'control-disabled': 'control-off', 'unknown-pane': 'unknown-target', 'unknown-pipeline': 'unknown-target', ambiguous: 'usage', 'cap-unknown': 'expired',
  'cap-required': 'usage', 'agent-pane': 'pane-denied', 'unknown-key': 'usage', disconnected: 'offline', 'bad-response': 'failed', 'response-limit': 'failed' });
function canonical(code) { return errors[code] ? code : aliases[code] ?? 'failed'; }
function error(code, extra = {}) {
  const name = canonical(code);
  const known = errors[name];
  return { code: name, message: extra.message ?? known.message, retryable: known.retryable, exit: known.exit,
    ...(name !== code && code ? { original: String(code).slice(0, 40) } : {}), ...(extra.detail ? { detail: extra.detail } : {}) };
}
function exitCode(code) { return errors[canonical(code)].exit; }
function reply(id, result) { return { v: 2, re: id, ok: true, result: result ?? null }; }
function fail(id, code, extra) { return { v: 2, re: id ?? null, ok: false, error: error(code, extra) }; }
function event(ev, data, { sub = null, seq = null, epoch = null } = {}) { return { v: 2, ev, sub, seq, epoch, data }; }

// hello: 가장 높은 공통 버전. 없으면 null(호출한 쪽이 unsupported-version과 지원 목록을 돌려준다).
function negotiate(versions, supported = PROTOCOLS) {
  if (!Array.isArray(versions)) return null;
  const wanted = new Set(versions.filter(Number.isSafeInteger));
  return supported.find(v => wanted.has(v)) ?? null;
}

// 프로젝트 키: 드라이브 문자·구분자·대소문자·끝 구분자를 맞춘다(Windows 경로는 대소문자를 가리지 않는다).
function projectKey(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024) return null;
  let key = value.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  if (/^[a-z]:$/i.test(key)) key += '\\';
  return key.toLowerCase();
}
function sameProject(a, b) {
  const x = projectKey(a), y = projectKey(b);
  return !!x && x === y;
}

// v2 요청 형식 검사. 실행·GUI 명령은 범위(scope.project)가 꼭 있어야 한다(읽기·보고는 선택).
function validate(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return 'invalid';
  if (message.v !== 2) return 'unsupported-version';
  if (typeof message.id !== 'string' || !uuid.test(message.id)) return 'invalid';
  if (typeof message.op !== 'string' || message.op.length > 40) return 'invalid';
  const kind = classify(message.op);
  if (!kind) return 'unknown-op';
  if (message.data != null && (typeof message.data !== 'object' || Array.isArray(message.data))) return 'invalid';
  if (message.scope != null && (typeof message.scope !== 'object' || Array.isArray(message.scope))) return 'invalid';
  if ((kind === 'exec' || kind === 'gui') && !['hello', 'shutdown'].includes(message.op) && !projectKey(message.scope?.project)) return 'invalid';
  if (message.expect != null) {
    const { generation, seq } = message.expect;
    if (generation != null && (typeof generation !== 'string' || generation.length > 80)) return 'invalid';
    if (seq != null && !Number.isSafeInteger(seq)) return 'invalid';
  }
  return null;
}

// 요청 ID 응답 캐시: 같은 ID가 다시 오면 다시 실행하지 않고 같은 응답을 돌려준다(작업자에 닿았을 수 있는 요청의 재전송 대비).
function createReplayCache({ max = 1024, ttl = 10 * 60 * 1000, now = Date.now } = {}) {
  const map = new Map();
  function prune() {
    const time = now();
    for (const [key, value] of map) { if (value.until > time && map.size <= max) break; map.delete(key); }
  }
  return {
    get(id) { prune(); return map.get(id)?.response ?? null; },
    set(id, response) { map.delete(id); map.set(id, { response, until: now() + ttl }); prune(); return response; },
    get size() { return map.size; }
  };
}

// 단일 입력 소유권: 실행 세대마다 소유자 하나. 만료가 지나면 풀린다. 넘겨받기는 takeover(사용자 허용)로만.
function createLeases({ now = Date.now, leaseMs = 30000 } = {}) {
  const owners = new Map();
  const live = generation => {
    const held = owners.get(generation);
    if (held && held.until <= now()) { owners.delete(generation); return null; }
    return held ?? null;
  };
  return {
    // ttl: 이 소유권의 길이(기본 leaseMs). 창이 입력하며 저절로 잡는 소유권은 짧게(T24: 3초) 잡고 입력마다 늘린다.
    claim(generation, owner, { takeover = false, ttl = leaseMs } = {}) {
      if (typeof generation !== 'string' || typeof owner !== 'string' || !owner) return { ok: false, code: 'invalid' };
      const held = live(generation);
      if (held && held.owner !== owner && !takeover) return { ok: false, code: 'busy', owner: held.owner };
      const until = now() + ttl;
      owners.set(generation, { owner, until, last: held?.owner === owner ? held.last : 0 });
      return { ok: true, until };
    },
    // 가진 소유권을 적어도 ttl만큼 늘린다(이미 더 길면 그대로).
    renew(generation, owner, ttl) {
      const held = live(generation);
      if (!held || held.owner !== owner) return false;
      held.until = Math.max(held.until, now() + ttl);
      return true;
    },
    check(generation, owner) {
      const held = live(generation);
      if (!held) return { ok: true, free: true };
      return held.owner === owner ? { ok: true } : { ok: false, code: 'busy', owner: held.owner };
    },
    release(generation, owner) {
      const held = live(generation);
      if (!held) return true;
      if (held.owner !== owner) return false;
      owners.delete(generation);
      return true;
    },
    // 연결이 끊긴 소유자의 소유권을 모두 푼다.
    drop(owner) { for (const [generation, held] of owners) if (held.owner === owner) owners.delete(generation); },
    owner: generation => live(generation)?.owner ?? null
  };
}

// 줄 단위 JSON 읽기(한 줄 상한). 상한을 넘으면 onOverflow.
function lineReader(onLine, { maxLine = 1024 * 1024, onOverflow = () => {} } = {}) {
  let buffer = '';
  return chunk => {
    buffer += chunk;
    if (buffer.length > maxLine && !buffer.includes('\n')) { buffer = ''; onOverflow(); return; }
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/^﻿/, '').trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message = null;
      try { message = JSON.parse(line); } catch {}
      onLine(message, line);
    }
  };
}

module.exports = {
  PROTOCOLS, LINKS, LINK_FORK, LINK_AGY, linkFeatures, classes, classify, errors, error, exitCode, canonical, reply, fail, event, negotiate, projectKey, sameProject, validate,
  createReplayCache, createLeases, lineReader, newId: randomUUID, uuid
};
