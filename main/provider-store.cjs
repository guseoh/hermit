// T25 외부 공급자 등록 저장(설계 6단계 §4.3). 등록은 창 설정에서만 하고 IPC·CLI는 이름으로 고르기만 한다.
// userData/providers/<이름>.json에 명세, 자격 증명은 Electron safeStorage로 암호화해 <이름>.secret에 둔다(평문 저장 안 함).
// secrets: { available(), encrypt(text) → Buffer, decrypt(Buffer) → text } — 시험에서는 바꿔 끼운다.
const fs = require('node:fs');
const path = require('node:path');
const { CAPABILITY_KEYS, capabilitiesOf } = require('./provider-adapter.cjs');

const NAME = /^[a-z][a-z0-9-]{0,47}$/;
const RESERVED = new Set(['claude', 'codex', 'agy']);
const PLACEHOLDER = /\{[^}]*\}/g;
const ALLOWED_PLACEHOLDERS = new Set(['{prompt-file}', '{session}']);

function endpointOk(raw) {
  let url;
  try { url = new URL(raw); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

// 명세 검사. 돌려준 값: { spec } 또는 { error }.
function validate(input = {}) {
  const fail = message => ({ error: message });
  const name = String(input.name ?? '');
  if (!NAME.test(name) || RESERVED.has(name)) return fail('이름은 영문 소문자로 시작하는 a-z·0-9·- 48자 이하이고 claude·codex·agy는 쓸 수 없습니다.');
  const label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 40) : name;
  const declared = {};
  for (const key of CAPABILITY_KEYS) if (input.capabilities?.[key] === true) declared[key] = true;
  const base = { version: 1, name, label, skipConfirm: input.skipConfirm === true };
  if (input.kind === 'cli' || input.kind === 'acp') {
    const command = String(input.command ?? '');
    if (!path.isAbsolute(command) || !fs.existsSync(command) || !fs.statSync(command).isFile()) return fail('실행 파일은 있는 파일의 절대 경로여야 합니다.');
    // 셸을 거치지 않고 실행한다: .cmd·.bat·.ps1처럼 셸이 필요한 파일은 받지 않는다.
    if (/\.(cmd|bat|ps1|sh)$/i.test(command)) return fail('셸이 필요한 스크립트(.cmd·.bat·.ps1)는 쓸 수 없습니다. 실행 파일(.exe)을 고르세요.');
    const args = Array.isArray(input.args) ? input.args.map(String) : [];
    if (args.length > 20 || args.some(a => a.length > 200 || /[\0\r\n]/.test(a))) return fail('인수는 20개·각 200자 이하입니다.');
    if (input.kind === 'acp') {
      // 할 수 있는 일은 연결할 때 에이전트가 알려 준다. 여기서 선언하지 않는다.
      if (args.some(a => /\{(prompt-file|session)\}/.test(a))) return fail('ACP 에이전트의 인수에는 자리 표시자를 쓰지 않습니다. 요청은 연결로 보냅니다.');
      return { spec: { ...base, kind: 'acp', command, args, protocol: 'acp-v1', capabilities: capabilitiesOf({}) } };
    }
    const bad = args.flatMap(a => a.match(PLACEHOLDER) ?? []).find(p => !ALLOWED_PLACEHOLDERS.has(p));
    if (bad) return fail('쓸 수 있는 자리 표시자는 {prompt-file}·{session}뿐입니다: ' + bad);
    return { spec: { ...base, kind: 'cli', command, args, protocol: 'hermit-ndjson-v1', capabilities: capabilitiesOf({ ...declared, stream: true }) } };
  }
  if (input.kind === 'api') {
    if ((input.format ?? 'openai-compatible') !== 'openai-compatible') return fail('지금은 openai-compatible 형식만 됩니다.');
    const endpoint = String(input.endpoint ?? '').trim().replace(/\/+$/, '');
    if (!endpointOk(endpoint)) return fail('엔드포인트는 https만 됩니다(127.0.0.1·localhost는 http 허용, 주소에 계정 정보 금지).');
    const model = String(input.model ?? '').trim();
    if (!/^[\w.:/@-]{1,100}$/.test(model)) return fail('모델 이름을 확인하세요.');
    // API는 Hermit이 대화 기록을 보내므로 세션 재개는 없다. 스트림·취소·사용량은 늘 있다.
    return { spec: { ...base, kind: 'api', format: 'openai-compatible', endpoint, model, capabilities: capabilitiesOf({ ...declared, stream: true, cancel: true, usage: true, resume: false }) } };
  }
  return fail('종류는 cli, api, acp 가운데 하나입니다.');
}

function createProviderStore(root, { secrets = null } = {}) {
  const folder = path.join(root, 'providers');
  const file = name => path.join(folder, name + '.json');
  const secretFile = name => path.join(folder, name + '.secret');
  function write(target, data) {
    fs.mkdirSync(folder, { recursive: true });
    const tmp = target + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, target);
  }
  function read(name) {
    try { const got = validateStored(JSON.parse(fs.readFileSync(file(name), 'utf8'))); return got; } catch { return null; }
  }
  // 저장된 파일도 다시 검사한다(손으로 고친 파일이 규칙을 벗어나면 쓰지 않는다).
  function validateStored(raw) { const got = validate(raw); return got.spec ?? null; }
  return {
    folder,
    secure: () => !!secrets?.available?.(),
    list() {
      let names = [];
      try { names = fs.readdirSync(folder).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)); } catch {}
      return names.map(read).filter(Boolean).map(spec => ({ ...spec, hasSecret: fs.existsSync(secretFile(spec.name)) }));
    },
    get: read,
    // secret: undefined면 그대로, ''면 지움, 글이면 암호화해 저장(암호화를 못 쓰면 거절).
    save(input, { secret = undefined } = {}) {
      const got = validate(input);
      if (got.error) return got;
      if (typeof secret === 'string' && secret && !secrets?.available?.()) return { error: '이 PC에서 자격 증명 암호화(safeStorage)를 쓸 수 없어 키를 저장하지 않았습니다.' };
      write(file(got.spec.name), JSON.stringify(got.spec, null, 1));
      if (secret === '') fs.rmSync(secretFile(got.spec.name), { force: true });
      else if (typeof secret === 'string' && secret) write(secretFile(got.spec.name), secrets.encrypt(secret));
      return { spec: { ...got.spec, hasSecret: fs.existsSync(secretFile(got.spec.name)) } };
    },
    remove(name) {
      if (!NAME.test(String(name))) return false;
      const had = fs.existsSync(file(name));
      fs.rmSync(file(name), { force: true });
      fs.rmSync(secretFile(name), { force: true });
      return had;
    },
    secret(name) {
      if (!NAME.test(String(name)) || !secrets?.available?.()) return null;
      try { return secrets.decrypt(fs.readFileSync(secretFile(name))); } catch { return null; }
    }
  };
}

module.exports = { createProviderStore, validate, endpointOk };
