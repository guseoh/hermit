// hermit 새 명령의 실행 진입점(6단계 §2). hermit.ps1이 Hermit.exe(개발 중 electron.exe)를 ELECTRON_RUN_AS_NODE=1로 띄워 부른다.
// 사용자 PC에 Node.js가 없어도 된다. 출력: 기본은 사람이 읽는 글, --json이면 local-api 응답을 그대로 한 줄 JSON.
// 종료 코드(새 명령): 0 성공 · 1 실패 · 2 사용법 · 3 결과 미확인 · 4 연결 없음 · 5 거절 · 6 충돌 · 124 시간 초과.
// hermit job …은 예전 종료 코드를 그대로 쓴다(main/background.cjs runCli).
//   hermit-cli.cjs [--root <데이터 폴더>] [--json] control [show] | control set <항목> on|off | doctor | api schema [명령] | job …
//     | runs | run <ID> | run output <ID> [--after n] [--follow] | run result|wait|cancel <ID> | run input <ID> <글> [--no-submit]
//     | run start <shell|claude|codex|agy> --cwd <폴더> | events [--kinds pty,chat] [--output] [--id ID]
//     | token create [--name n] [--project 폴더] [--allow read,input,start,cancel] [--expires 1h] | token list | token revoke <ID|이름>
//     | audit [--last n] [--origin cli|mcp|cap] | pipeline cancel|approve|resume|pause <ID> [--node 노드] | focus <대상> [--open]
//     | mcp   (H3: stdio MCP 서버. Claude Code·Codex가 직접 띄운다. stdout에는 JSON-RPC만)
const path = require('node:path');

const VALUE_OPTIONS = new Set(['after', 'until', 'timeout', 'cwd', 'kinds', 'id', 'name', 'project', 'allow', 'expires', 'last', 'origin', 'node', 'text-b64']);
const FLAG_OPTIONS = new Set(['follow', 'no-submit', 'output', 'open']);
// 명령마다 받는 옵션. 여기 없으면 무시하지 않고 사용 오류로 멈춘다(고른 모델이 빠진 채 시작하는 일을 막는다).
const ACCEPTS = {
  'run output': ['after', 'follow'], 'run wait': ['until', 'timeout'], 'run input': ['no-submit', 'text-b64'], 'run start': ['cwd'],
  events: ['kinds', 'output', 'id'], 'token create': ['name', 'project', 'allow', 'expires'], audit: ['last', 'origin'], pipeline: ['node'], focus: ['open']
};
// '--' 뒤는 옵션이 아니라 글이다. job의 뒤는 그 프로그램의 인수라 그대로 둔다.
function parse(argv) {
  const out = { json: false, root: null, rest: [], opts: {}, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i], name = arg.slice(2);
    if (arg === '--' || (arg === 'job' && !out.rest.length)) { out.rest.push(...argv.slice(arg === '--' ? i + 1 : i)); break; }
    if (arg === '--json') out.json = true;
    else if (arg === '--root') out.root = argv[++i] ?? null;
    else if (arg.startsWith('--') && VALUE_OPTIONS.has(name)) out.opts[name] = argv[++i] ?? '';
    else if (arg.startsWith('--') && FLAG_OPTIONS.has(name)) out.opts[name] = true;
    else if (/^-+[A-Za-z]/.test(arg)) out.unknown.push(arg);
    else out.rest.push(arg);
  }
  return out;
}
// 이 명령이 받지 않는 옵션들.
function refused({ rest: [command, sub], opts, unknown }) {
  const accepts = ACCEPTS[command + ' ' + sub] ?? ACCEPTS[command] ?? [];
  return [...unknown, ...Object.keys(opts).filter(name => !accepts.includes(name)).map(name => '--' + name)];
}
const list = value => typeof value === 'string' && value ? value.split(',').map(x => x.trim()).filter(Boolean) : null;
const folder = value => value ? String(value).split(/[\\/]/).filter(Boolean).at(-1) ?? value : '-';

function resolveRoot(explicit, env = process.env) {
  if (explicit) return path.resolve(explicit);
  if (env.HERMIT_ROOT) return path.resolve(env.HERMIT_ROOT);
  if (env.HERMIT_STATUS_FILE) return path.dirname(path.dirname(path.resolve(env.HERMIT_STATUS_FILE)));
  return path.join(env.APPDATA ?? '', 'powershell-workbench');
}

// 터미널에서 차지하는 칸 수(한글은 두 칸). 창 너비는 hermit.ps1이 넘긴다. 모르면(파일·파이프로 보낼 때) 넓은 한 줄로 쓴다.
const cells = text => [...text].reduce((sum, ch) => sum + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
function clip(text, width) {
  if (cells(text) <= width) return text;
  let out = '';
  for (const ch of text) { if (cells(out + ch) > width - 1) break; out += ch; }
  return out + '…';
}
const stateMark = { ok: '✓', warn: '!', fail: '✗', info: '·' };

function human(command, value, width = 0) {
  if (!value.ok) return '오류(' + value.error.code + '): ' + value.error.message;
  if (command === 'doctor') {
    return value.checks.map(check => stateMark[check.state] + ' ' + check.label.padEnd(10) + ' ' + check.detail).join('\n') +
      '\n' + (value.healthy ? '문제 없음' : '문제가 있습니다');
  }
  if (command === 'runs') {
    if (!value.executions.length) return '실행 없음 (' + value.via + ')';
    const cols = e => [e.id.padEnd(38), e.kind.padEnd(5), String(e.meta?.hook?.state ?? e.state).padEnd(10), e.owner.padEnd(8), (e.label ?? '').padEnd(7), folder(e.cwd)].join(' ');
    const wide = value.executions.map(cols), tail = '\n(' + value.via + ')';
    // 한 줄이 창보다 길면 꺾이지 않게 둘로 나눈다. ID는 다음 명령에 쓰므로 자르지 않는다.
    if (!width || wide.every(line => cells(line) < width)) return wide.join('\n') + tail;
    return value.executions.map(e => clip([e.meta?.hook?.state ?? e.state, e.kind, e.label, folder(e.cwd)].filter(Boolean).join(' · '), width - 1) + '\n  ' + e.id).join('\n') + tail;
  }
  if (command === 'run' && value.execution) {
    const e = value.execution;
    return e ? [e.id, e.kind, e.meta?.hook?.state ?? e.state, e.owner, e.cwd ?? ''].join('  ') : '시작을 창에 맡겼습니다(창이 새 탭을 엽니다).';
  }
  if (command === 'run' && 'text' in value) return value.text;
  if (command === 'run' && 'timedOut' in value) return value.timedOut ? '시간 초과 (' + value.state + ')' : value.state;
  if (command === 'run' && 'exitCode' in value) return value.state + (value.exitCode != null ? ' (종료 코드 ' + value.exitCode + ')' : '');
  if (command === 'run' && value.pending) return '시작을 창에 맡겼습니다(창이 새 탭을 엽니다).';
  if (command === 'run') return 'ok';
  if (command === 'token' && value.secret) {
    const t = value.token;
    return ['범위 토큰을 만들었습니다. 이 값은 다시 볼 수 없습니다:', '  ' + value.secret,
      '이름 ' + t.name + ' · 허용 ' + t.allow.join(',') + ' · 프로젝트 ' + (t.project ?? '(모두)') + ' · 만료 ' + new Date(t.expiresAt).toLocaleString('ko-KR', { hour12: false }),
      "쓰는 법: $env:HERMIT_TOKEN = '<값>' 뒤에 hermit run …(이 셸에서만 좁은 권한)"].join('\n');
  }
  if (command === 'token' && value.tokens) {
    if (!value.tokens.length) return '범위 토큰 없음';
    const mark = { active: '쓸 수 있음', expired: '만료', revoked: '회수' };
    return value.tokens.map(t => [t.id, t.name.padEnd(16), mark[t.status].padEnd(6), t.allow.join(',').padEnd(22), folder(t.project ?? '(모두)'),
      new Date(t.expiresAt).toLocaleString('ko-KR', { hour12: false })].join('  ')).join('\n');
  }
  if (command === 'token' && value.revoked) return '회수했습니다: ' + value.revoked.name;
  if (command === 'audit') {
    if (!value.entries.length) return '제어 기록 없음';
    return value.entries.map(e => [new Date(e.at).toLocaleString('ko-KR', { hour12: false }), (e.origin + (e.token ? '(' + e.token + ')' : '')).padEnd(14), e.op.padEnd(16),
      String(e.target ?? '-').slice(0, 38).padEnd(38), e.ok ? 'ok' : '✗ ' + (e.code ?? '')].join(' ')).join('\n');
  }
  if (command === 'pipeline') return value.id + ' ' + value.action + ' 받아들임(hermit pipeline ' + value.id + '로 반영 확인)';
  if (command === 'focus') return '창에서 보였습니다: ' + value.target + (value.opened ? ' (Hermit을 띄움)' : '');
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
  const { createLocalApi, fail } = require('./main/local-api.cjs');
  // 범위 토큰(HERMIT_TOKEN)으로는 토큰 만들기·회수, 제어 설정 바꾸기, 독립 작업을 할 수 없다.
  if (env.HERMIT_TOKEN && (command === 'token' || command === 'job' || (command === 'control' && sub === 'set'))) {
    const value = fail('local', 'token-denied', '범위 토큰(HERMIT_TOKEN)이 있는 셸에서는 ' + command + (sub ? ' ' + sub : '') + '을(를) 할 수 없습니다.');
    write(opts.json ? JSON.stringify(value) : human(command, value));
    return value.error.exit;
  }
  const wrong = refused(opts);
  if (wrong.length) {
    const value = fail('local', 'usage', '받지 않는 옵션이라 실행하지 않았습니다: ' + wrong.join(' ') + (command === 'run' && sub === 'input' ? ' · 보낼 글이면 전체를 따옴표로 묶으세요.' : ''));
    write(opts.json ? JSON.stringify(value) : human(command, value));
    return value.error.exit;
  }
  if (command === 'job') return require('./main/background.cjs').runCli(root, [sub, ...rest], write);
  if (command === 'mcp') {
    // 권한은 도구를 부를 때마다 control.json의 mcp를 본다(켜고 끄기가 다시 띄우지 않아도 적용).
    const mcpApi = createLocalApi({ root, env, origin: 'mcp' });
    return require('./main/mcp-server.cjs').runStdio({ api: mcpApi, allowed: () => mcpApi.store.allowed('mcp') });
  }
  const api = createLocalApi({ root, env, origin: 'cli' });
  const o = opts.opts;
  let value;
  if (command === 'token') {
    const store = api.tokens;
    if (sub === 'create') {
      const made = store.create({ name: o.name, project: o.project ? path.resolve(o.project) : null, allow: list(o.allow) ?? ['read'], expires: o.expires, by: 'cli' });
      value = made.error ? fail('local', made.error.code === 'conflict' ? 'duplicate' : 'usage', made.error.message) : { ok: true, via: 'local', ...made };
    } else if (sub === 'list' || !sub) value = { ok: true, via: 'local', tokens: store.list() };
    else if (sub === 'revoke' && rest[0]) {
      const revoked = store.revoke(rest[0]);
      value = revoked ? { ok: true, via: 'local', revoked } : fail('local', 'unknown-target', '그 ID·이름의 쓸 수 있는 토큰이 없습니다.');
    } else value = fail('local', 'usage', '사용: hermit token create [-Name n] [-Project 폴더] [-Allow read,input,start,cancel] [-Expires 1h] | token list | token revoke <ID|이름>');
  } else if (command === 'audit') {
    value = { ok: true, via: 'local', entries: require('./main/control-audit.cjs').read(root, { last: Number(o.last ?? 30) || 30, origin: o.origin ?? null }) };
  } else if (command === 'pipeline') {
    value = await api.pipelineControl(rest[0], sub, { node: o.node ?? null });
  } else if (command === 'focus') {
    value = await api.focus(sub, { open: !!o.open });
  } else if (command === 'control') {
    if (!sub || sub === 'show') value = api.control.get();
    else if (sub === 'set' && rest.length === 2 && ['on', 'off'].includes(rest[1])) value = api.control.set({ [rest[0]]: rest[1] === 'on' });
    else value = fail('local', 'usage', '사용: hermit control [show] | hermit control set <항목> on|off');
  } else if (command === 'doctor') value = await api.doctor();
  else if (command === 'api' && sub === 'schema') value = api.apiSchema(rest[0]);
  else if (command === 'runs') value = await api.executions();
  else if (command === 'events') return streamEvents(api, opts, write);
  else if (command === 'run') {
    const target = rest[0];
    const need = (ok, usage) => ok ? null : fail('local', 'usage', '사용: ' + usage);
    if (sub === 'output') {
      value = need(target, 'hermit run output <ID> [-After n] [-Follow]');
      if (!value && o.follow) return followOutput(api, target, Number(o.after ?? 0) || 0, opts.json, write);
      value ??= await api.output(target, { after: Number(o.after ?? 0) || 0 });
    } else if (sub === 'result') value = need(target, 'hermit run result <ID>') ?? await api.result(target);
    else if (sub === 'wait') value = need(target, 'hermit run wait <ID> [-Until …] [-Timeout 초]') ?? await api.wait(target, { ...(list(o.until) ? { until: list(o.until) } : {}), timeoutMs: Math.max(0, Number(o.timeout ?? 120)) * 1000 });
    else if (sub === 'input') {
      // hermit.ps1은 따옴표와 '-'로 시작하는 말이 도중에 바뀌지 않게 글을 base64로 넘긴다.
      const text = o['text-b64'] === undefined ? rest.slice(1).join(' ') : Buffer.from(o['text-b64'], 'base64').toString('utf8');
      value = need(target && text, 'hermit run input <ID> <글> [-NoSubmit]') ?? await api.input(target, text, { submit: !o['no-submit'] });
    }
    else if (sub === 'start') value = need(target, 'hermit run start <shell|claude|codex|agy> -Cwd <폴더>') ?? await api.start(target, o.cwd ? path.resolve(o.cwd) : process.cwd());
    else if (sub === 'cancel') value = need(target, 'hermit run cancel <ID>') ?? await api.cancel(target);
    else value = need(sub, 'hermit run <ID> | output | result | wait | input | start | cancel') ?? await api.inspect(sub);
  }
  else value = fail('local', 'usage', '사용: hermit runs | run … | events | control | doctor | api schema [명령] | token … | audit | pipeline … | focus … | job …');
  write(opts.json ? JSON.stringify(value) : human(command, value, Number(env.HERMIT_COLUMNS) || 0));
  return exitFor(command, sub, value);
}

function exitFor(command, sub, value) {
  if (!value.ok) return value.error.exit;
  if (command === 'doctor' && !value.healthy) return 1;
  if (command === 'run' && sub === 'wait' && value.timedOut) return 124;
  if (command === 'run' && sub === 'result') {
    if (['failed', 'lost'].includes(value.state) || (value.exitCode != null && value.exitCode !== 0)) return 1;
    if (value.state === 'uncertain') return 3;
    if (['running', 'starting', 'awaiting_approval', 'cancelling'].includes(value.state)) return 6;
  }
  return 0;
}

// 출력 따라가기: 기본은 받은 글을 그대로, --json이면 조각마다 한 줄 JSON. Ctrl+C로 멈추면 종료 코드 0.
async function followOutput(api, id, after, json, write) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const result = await api.follow(id, { after, signal: controller.signal, onChunk: (text, meta) => {
    if (json) write(JSON.stringify({ type: meta.gap ? 'gap' : 'output', id, text, ...meta }));
    else if (meta.gap) process.stdout.write('\n— 출력 ' + Math.round((meta.gap.to - meta.gap.from) / 1024) + ' KB 누락 —\n');
    else process.stdout.write(text);
  } });
  if (json) write(JSON.stringify(result));
  else if (!result.ok) write('\n오류(' + result.error.code + '): ' + result.error.message);
  return result.ok ? 0 : result.error.exit;
}

// 사건 구독: 한 줄에 사건 하나(공통 형식). 사람용은 짧은 줄. Ctrl+C로 멈춘다.
async function streamEvents(api, opts, write) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const o = opts.opts;
  const result = await api.events({ kinds: list(o.kinds), output: !!o.output, id: o.id ?? null, signal: controller.signal, onEvent: event => {
    if (opts.json) write(JSON.stringify(event));
    else write(new Date(event.at).toLocaleTimeString('ko-KR', { hour12: false }) + ' ' + event.kind + ' ' + (event.id ?? '-') + ' ' + event.type +
      (event.data?.state ? ' ' + event.data.state : '') + (event.type === 'output' ? ' ' + JSON.stringify(String(event.data.text).slice(0, 60)) : ''));
  } });
  if (!result.ok) { write(opts.json ? JSON.stringify(result) : '오류(' + result.error.code + '): ' + result.error.message); return result.error.exit; }
  return 0;
}

module.exports = { main, parse, resolveRoot, human };
if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    process.stdout.write(JSON.stringify({ ok: false, via: 'local', error: { code: 'failed', message: String(error?.message ?? error), retryable: false, exit: 1 } }) + '\n');
    process.exitCode = 1;
  });
}
