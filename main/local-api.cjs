// T24 공통 로컬 API 클라이언트(설계 6단계 §3.2). CLI(hermit-cli.cjs)·MCP·스크립트가 같은 함수를 쓰고 같은 모양을 받는다.
// 경로 고르기: 실행 서비스(v2) → 창 상태 파이프(v1) → 파일(control.json·독립 작업 기록). 응답의 via에 고른 길을 적는다.
// 응답: 성공 {ok:true, via, …}, 실패 {ok:false, via, error:{code, message, retryable, exit}}(protocol.cjs 오류표).
const fs = require('node:fs');
const path = require('node:path');
const protocol = require('./service/protocol.cjs');
const serviceClient = require('./service/client.cjs');
const { createControlStore } = require('./control-store.cjs');
const schema = require('./api-schema.cjs');

const VERSION = require('../package.json').version;

function fail(via, code, message, detail) {
  return { ok: false, via, error: protocol.error(code, { ...(message ? { message } : {}), ...(detail ? { detail } : {}) }) };
}

function createLocalApi({ root, env = process.env, origin = 'cli', connectTimeoutMs = 3000, appDir = path.join(__dirname, '..') } = {}) {
  if (!root) throw Error('root가 필요합니다.');
  const control = createControlStore(root, { env });
  let v1 = null;
  const legacy = () => (v1 ??= require('./local-client.cjs').createClient(root));

  // 실행 서비스에 잠깐 붙어 fn을 부르고 닫는다. 서비스가 없으면 null.
  async function withService(fn) {
    const info = serviceClient.locate(root);
    if (!info) return null;
    let conn;
    try {
      conn = await serviceClient.connect(info, { kind: 'cli', version: VERSION, timeoutMs: connectTimeoutMs });
    } catch (error) {
      return { failed: error };
    }
    try { return { value: await fn(conn, info) }; }
    finally { conn.close(); }
  }

  async function guiHello() {
    try {
      const reply = await legacy().request({ op: 'hello', versions: [1] });
      return reply?.ok ? reply : null;
    } catch { return null; }
  }

  // 지금 쓸 수 있는 길. 서비스가 있으면 service, 창만 있으면 gui, 둘 다 없으면 file.
  async function route() {
    if (serviceClient.locate(root)) return 'service';
    return await guiHello() ? 'gui' : 'file';
  }

  function controlGet() {
    return { ok: true, via: 'file', control: control.get() };
  }
  function controlSet(patch) {
    try { return { ok: true, via: 'file', control: control.set(patch, origin) }; }
    catch (error) { return fail('file', error.code === 'invalid' ? 'invalid' : 'failed', error.message); }
  }

  // H4: 연결·서비스·제어·버전 진단. 아무것도 바꾸지 않는다.
  async function doctor() {
    const checks = [];
    const add = (id, label, state, detail, data) => checks.push({ id, label, state, detail, ...(data !== undefined ? { data } : {}) });
    add('root', '데이터 폴더', fs.existsSync(root) ? 'ok' : 'warn', root);
    const script = path.join(appDir, 'hermit.ps1');
    add('cli', 'CLI', fs.existsSync(script) ? 'ok' : 'warn', (process.versions.electron ? 'Hermit Node 모드' : 'Node.js ' + process.version) + ' · v' + VERSION);
    const gui = await guiHello();
    add('gui', 'Hermit 창', gui ? 'ok' : 'info', gui ? '연결됨(외부 제어 ' + (gui.control ? '켬' : '끔') + ')' : '꺼져 있음');
    const info = serviceClient.locate(root);
    if (!info) add('service', '실행 서비스', 'info', '꺼져 있음');
    else {
      const result = await withService(async conn => ({ hello: conn.hello, ping: await conn.request('ping', {}) }));
      if (!result || result.failed) add('service', '실행 서비스', 'fail', '연결 실패: ' + (result?.failed?.message ?? '알 수 없음'));
      else {
        const { hello, ping } = result.value;
        const same = hello.serviceVersion === VERSION;
        add('service', '실행 서비스', same ? 'ok' : 'warn', 'v' + hello.serviceVersion + ' · 프로토콜 ' + hello.version + (same ? '' : ' · CLI와 버전 다름(v' + VERSION + ')') + (ping?.disk ? ' · 기록 저장 실패' : ''),
          { pid: info.pid, epoch: info.epoch, protocol: hello.version });
      }
    }
    const state = control.get();
    const on = Object.entries(state.values).filter(([key, value]) => value && key !== 'read').map(([key]) => key);
    const forced = Object.entries(state.reasons).map(([key, why]) => key + '(' + why + ')');
    add('control', '외부 제어', 'info', (on.length ? '켬: ' + on.join(', ') : '읽기만') + (forced.length ? ' · 강제로 끔: ' + forced.join(', ') : ''), state.values);
    if (state.pendingLegacy && gui) add('control-migrate', '제어 설정 옮기기', 'warn', '창이 아직 예전 설정을 넘기지 않았습니다. 창을 다시 켜면 옮겨집니다.');
    return { ok: true, via: 'local', healthy: !checks.some(check => check.state === 'fail'), checks };
  }

  function apiSchema(op) {
    if (op && !schema.ops[op]) return fail('local', 'usage', '모르는 명령입니다: ' + op);
    return { ok: true, via: 'local', schema: op ? { op, ...schema.ops[op] } : { event: schema.event, failure: schema.failure, ops: schema.ops } };
  }

  return { route, withService, guiHello, control: { get: controlGet, set: controlSet }, doctor, apiSchema, store: control, legacy };
}

module.exports = { createLocalApi, fail };
