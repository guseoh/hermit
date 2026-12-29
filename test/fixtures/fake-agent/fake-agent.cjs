// 시험용 가짜 에이전트 CLI(T01). 실제 Claude·Codex·agy 대신 PTY 안에서 돌며, 앱의 훅 파이프(Claude는 설정에 적힌 HTTP 훅)로
// 실제 CLI와 같은 이벤트(claude-prompt/claude-stop, codex-turn, agy-start/agy-stop)를 보낸다.
// 받은 입력과 사건은 같은 폴더의 log.jsonl에 한 줄씩 남겨 시험이 "실제로 몇 번 입력됐는지"를 대조한다.
//
// 동작은 같은 폴더의 config.json으로 바꾼다(앱을 다시 띄우지 않고 시나리오마다 바꿀 수 있게).
//   mode: 'ok'(기본) | 'fail-start'(곧바로 종료 코드 2) | 'no-ack'(입력은 받지만 턴 이벤트를 보내지 않음)
//         | 'exit-after-paste'(붙여넣기를 받으면 바로 종료) | 'fail-turn'(턴 시작 뒤 agy-error/종료 코드 3)
//   readyDelayMs: 프롬프트를 띄우기 전 지연, workMs: 턴 처리 시간
//   signals: 턴이 시작된 뒤 보낼 상태 신호(OSC 7501) [[지연 ms, 'working' | 'blocked:permission' …]]. 없으면 신호를 보내지 않는다.
// 실행: node fake-agent.cjs <claude|codex|agy> [CLI 인수...]  (claude.cmd 등 래퍼가 부른다)
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const tool = process.argv[2];
const args = process.argv.slice(3);
const dir = __dirname;
const readConfig = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')); } catch { return {}; } };
const config = readConfig();
const log = entry => {
  try { fs.appendFileSync(path.join(dir, 'log.jsonl'), JSON.stringify({ at: Date.now(), tool, pid: process.pid, run: process.env.HERMIT_RUN_ID ?? null, pane: process.env.WORKBENCH_PANE ?? null, ...entry }) + '\n'); } catch {}
};

if (!['claude', 'codex', 'agy'].includes(tool)) { console.error('unknown tool'); process.exit(64); }
if (args.includes('--version') || args.includes('-v')) { console.log('9.9.9 (fake-' + tool + ')'); process.exit(0); }

const sessionArg = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const session = tool === 'claude' ? (sessionArg('--session-id') ?? sessionArg('--resume')) : (args[0] === 'resume' ? args[1] : args.includes('fork') ? require('node:crypto').randomUUID() : undefined); // 복사하면 번호가 새로 정해진다

// 실제 Claude처럼 --settings에 적힌 HTTP 훅으로 보낸다. 주소와 토큰의 짝이 틀리면 여기서 드러난다(403 → sent: false).
function httpHook(event) {
  try {
    const { hooks } = JSON.parse(fs.readFileSync(sessionArg('--settings'), 'utf8'));
    return Object.values(hooks).flat().flatMap(group => group.hooks).find(item => item.type === 'http' && item.url.endsWith('/' + event)) ?? null;
  } catch { return null; }
}

async function hook(event) {
  const web = tool === 'claude' ? httpHook(event) : null;
  if (web) {
    const headers = Object.fromEntries(Object.entries(web.headers).map(([key, value]) => [key, value.replace(/\$(\w+)/g, (_, name) => web.allowedEnvVars.includes(name) ? process.env[name] ?? '' : '')]));
    const status = await fetch(web.url, { method: 'POST', headers, body: JSON.stringify({ session_id: session }) }).then(answer => answer.status, () => 0);
    log({ event: 'hook', hook: event, sent: status === 204, status });
    return status === 204;
  }
  const name = process.env.WORKBENCH_HOOK_PIPE;
  if (!name) return false;
  const message = { token: process.env.WORKBENCH_HOOK_TOKEN, pane: process.env.WORKBENCH_PANE, event };
  if (process.env.HERMIT_RUN_ID) message.run = process.env.HERMIT_RUN_ID;
  if (session) message.session = session;
  return new Promise(resolve => {
    const socket = net.connect('\\\\.\\pipe\\' + name, () => socket.end(JSON.stringify(message) + '\n'));
    socket.on('close', () => resolve(true));
    socket.on('error', () => resolve(false));
  }).then(sent => { log({ event: 'hook', hook: event, sent }); return sent; });
}

const startEvent = { claude: 'claude-prompt', codex: null, agy: 'agy-start' }[tool];
const stopEvent = { claude: 'claude-stop', codex: 'codex-turn', agy: 'agy-stop' }[tool];
log({ event: 'start', args, session: session ?? null, mode: config.mode ?? 'ok' });

if (config.mode === 'fail-start') {
  console.error('fake-' + tool + ': 시작 실패(시험)');
  log({ event: 'exit', code: 2 });
  process.exit(2);
}

// 실제 CLI와 같은 모양의 상태 신호. 'blocked:permission' → state=blocked:kind=permission
function signal(value) {
  const [state, kind] = value.split(':');
  process.stdout.write('\x1b]7501;state=' + state + (kind ? ':kind=' + kind : '') + ':app=' + { claude: 'claude-code', codex: 'codex', agy: 'antigravity' }[tool] + '\x1b\\');
  log({ event: 'signal', value });
}

let buffer = '';
let pasting = false;
let busy = false;
let turns = 0;
const prompt = () => process.stdout.write('\r\n' + tool + '(fake)> ');

async function submit(text) {
  const live = readConfig();
  turns += 1;
  log({ event: 'submit', text, turn: turns });
  if (text.trim() === '/exit') { log({ event: 'exit', code: 0 }); process.exit(0); }
  if (live.mode === 'no-ack') { process.stdout.write('\r\n(받음 · 응답 없음)'); prompt(); return; }
  busy = true;
  if (startEvent) await hook(startEvent);
  for (const [delay, value] of live.signals ?? []) setTimeout(() => signal(value), delay);
  process.stdout.write('\r\n처리 중: ' + text.replace(/\r?\n/g, ' ⏎ ').slice(0, 200));
  await new Promise(resolve => setTimeout(resolve, Number(live.workMs ?? 300)));
  if (live.mode === 'fail-turn') {
    if (tool === 'agy') await hook('agy-error');
    log({ event: 'exit', code: 3 });
    process.stdout.write('\r\n턴 실패(시험)\r\n');
    process.exit(3);
  }
  await hook(stopEvent);
  process.stdout.write('\r\n완료 ' + turns);
  busy = false;
  prompt();
}

function feed(chunk) {
  let text = chunk;
  while (text.length) {
    if (pasting) {
      const end = text.indexOf('\x1b[201~');
      if (end < 0) { buffer += text; process.stdout.write(text.replace(/\r?\n/g, '\r\n')); return; }
      buffer += text.slice(0, end);
      // 실제 CLI처럼 붙여넣은 글을 입력창에 보인다(앱은 보인 것을 확인한 뒤에만 Enter를 보낸다).
      process.stdout.write(text.slice(0, end).replace(/\r?\n/g, '\r\n'));
      text = text.slice(end + 6);
      pasting = false;
      log({ event: 'paste', length: buffer.length });
      if (readConfig().mode === 'exit-after-paste') { log({ event: 'exit', code: 1 }); process.exit(1); }
      continue;
    }
    const start = text.indexOf('\x1b[200~');
    const plain = start < 0 ? text : text.slice(0, start);
    for (const ch of plain) {
      if (ch === '\x03') { log({ event: 'exit', code: 130 }); process.exit(130); }
      if (ch === '\r') {
        const line = buffer;
        buffer = '';
        if (busy) log({ event: 'submit-while-busy', text: line });
        else submit(line);
      } else if (ch === '\x7f' || ch === '\b') buffer = buffer.slice(0, -1);
      else if (ch >= ' ' || ch === '\n' || ch === '\t') { buffer += ch; process.stdout.write(ch === '\n' ? '\r\n' : ch); }
    }
    if (start < 0) return;
    text = text.slice(start + 6);
    pasting = true;
  }
}

setTimeout(() => {
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  // 실제 CLI처럼 bracketed paste를 켠다(붙여넣기와 입력을 구분).
  process.stdout.write('\x1b[?2004h');
  process.stdout.write('fake ' + tool + ' 9.9.9 · 시험용 가짜 CLI');
  prompt();
  log({ event: 'ready' });
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', feed);
  process.stdin.on('end', () => { log({ event: 'exit', code: 0 }); process.exit(0); });
}, Number(config.readyDelayMs ?? 0));
