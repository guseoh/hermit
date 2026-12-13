// hermit 새 명령의 실행 진입점(6단계 §2). hermit.ps1이 Hermit.exe(개발 중 electron.exe)를 ELECTRON_RUN_AS_NODE=1로 띄워 부른다.
// 사용자 PC에 Node.js가 없어도 된다. 출력: 기본은 사람이 읽는 글, --json이면 local-api 응답을 그대로 한 줄 JSON.
// 종료 코드(새 명령): 0 성공 · 1 실패 · 2 사용법 · 3 결과 미확인 · 4 연결 없음 · 5 거절 · 6 충돌 · 124 시간 초과.
// hermit job …은 예전 종료 코드를 그대로 쓴다(main/background.cjs runCli).
//   hermit-cli.cjs [--root <데이터 폴더>] [--json] control [show] | control set <항목> on|off | doctor | api schema [명령] | job …
const path = require('node:path');

function parse(argv) {
  const out = { json: false, root: null, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') out.json = true;
    else if (arg === '--root') out.root = argv[++i] ?? null;
    else out.rest.push(arg);
  }
  return out;
}

function resolveRoot(explicit, env = process.env) {
  if (explicit) return path.resolve(explicit);
  if (env.HERMIT_ROOT) return path.resolve(env.HERMIT_ROOT);
  if (env.HERMIT_STATUS_FILE) return path.dirname(path.dirname(path.resolve(env.HERMIT_STATUS_FILE)));
  return path.join(env.APPDATA ?? '', 'powershell-workbench');
}

const stateMark = { ok: '✓', warn: '!', fail: '✗', info: '·' };

function human(command, value) {
  if (!value.ok) return '오류(' + value.error.code + '): ' + value.error.message;
  if (command === 'doctor') {
    return value.checks.map(check => stateMark[check.state] + ' ' + check.label.padEnd(10) + ' ' + check.detail).join('\n') +
      '\n' + (value.healthy ? '문제 없음' : '문제가 있습니다');
  }
  if (command === 'control') {
    const { ITEMS } = require('./main/control-store.cjs');
    const { values, stored, reasons } = value.control;
    return ['읽기                 켬(늘)'].concat(Object.entries(ITEMS).map(([key, item]) =>
      (item.label + ' (' + key + ')').padEnd(20) + ' ' + (values[key] ? '켬' : '끔') + (reasons[key] ? '  ← ' + reasons[key] + (stored[key] ? '(설정은 켬)' : '') : ''))).join('\n');
  }
  return JSON.stringify(value, null, 1);
}

async function main(argv, { write = line => process.stdout.write(line + '\n'), env = process.env } = {}) {
  const opts = parse(argv);
  const root = resolveRoot(opts.root, env);
  const [command, sub, ...rest] = opts.rest;
  if (command === 'job') return require('./main/background.cjs').runCli(root, [sub, ...rest], write);
  const { createLocalApi, fail } = require('./main/local-api.cjs');
  const api = createLocalApi({ root, env, origin: 'cli' });
  let value;
  if (command === 'control') {
    if (!sub || sub === 'show') value = api.control.get();
    else if (sub === 'set' && rest.length === 2 && ['on', 'off'].includes(rest[1])) value = api.control.set({ [rest[0]]: rest[1] === 'on' });
    else value = fail('local', 'usage', '사용: hermit control [show] | hermit control set <항목> on|off');
  } else if (command === 'doctor') value = await api.doctor();
  else if (command === 'api' && sub === 'schema') value = api.apiSchema(rest[0]);
  else value = fail('local', 'usage', '사용: hermit control | doctor | api schema [명령] | job …');
  write(opts.json ? JSON.stringify(value) : human(command, value));
  if (!value.ok) return value.error.exit;
  if (command === 'doctor' && !value.healthy) return 1;
  return 0;
}

module.exports = { main, parse, resolveRoot };
if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    process.stdout.write(JSON.stringify({ ok: false, via: 'local', error: { code: 'failed', message: String(error?.message ?? error), retryable: false, exit: 1 } }) + '\n');
    process.exitCode = 1;
  });
}
