// 화면 시험이 실패하거나 멈췄을 때 남기는 것: 가려진 원래 오류, 메인 프로세스의 상태, 가린 로그.
// 시험을 통과시키는 데에는 쓰지 않는다. 실행기(ui-smoke.cjs)가 기록을 남길 때만 부른다.
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { execFile } = require('node:child_process');
const espree = require('espree');
const { redact } = require('../main/app-log.cjs');

// finally에서 오류가 나면 자바스크립트는 본문의 오류를 버린다. 앱이 멈추면 정리 명령도 실패하므로 원래 오류가 늘 사라졌다.
// 시나리오를 읽을 때 finally가 있는 try만 골라, 정리 중 오류에 본문 오류(bodyError)를 달아 둔다.
// 줄 번호와 동작(return·continue·다시 던지기)은 그대로고, 페이지에서 도는 문자열 코드는 건드리지 않는다.
function traceFinally(source) {
  const edits = [];
  const visit = node => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'TryStatement' && node.finalizer) {
      const [open, close] = node.handler ? ['try { ', ' }'] : ['', ''];
      edits.push([node.range[0], '{ let __body; ' + open],
        [(node.handler ?? node.block).range[1], close + ' catch (__e) { __body = __e; throw __e; }'],
        [node.finalizer.range[0], '{ try '],
        [node.finalizer.range[1], ' catch (__e) { throw module.keepBody(__e, __body); } } }']);
    }
    for (const value of Object.values(node)) if (value && typeof value === 'object') visit(value);
  };
  visit(espree.parse(source, { ecmaVersion: 'latest', sourceType: 'commonjs', range: true }).body);
  let out = '', from = 0;
  for (const [at, text] of edits.sort((a, b) => a[0] - b[0])) { out += source.slice(from, at) + text; from = at; }
  return out + source.slice(from);
}

function loadScenario(file) {
  const scenario = new Module(file, null);
  scenario.filename = file;
  scenario.paths = Module._nodeModulePaths(path.dirname(file));
  scenario.keepBody = (error, body) => {
    if (body && error !== body && error instanceof Error) error.bodyError ??= body;
    return error;
  };
  scenario._compile(traceFinally(fs.readFileSync(file, 'utf8')), file);
  return scenario.exports;
}

// 먼저 난 오류부터 한 줄씩.
function failureLines(name, error, clean = String) {
  const chain = [];
  for (let item = error; item && !chain.includes(item); item = item.bodyError) chain.unshift(item);
  return chain.map((item, index) => {
    const text = clean(item?.message ?? item).split('\n').map(line => line.trim()).filter(Boolean).join(' ').slice(0, 900); // 가린 뒤에 자른다
    const where = (String(item?.stack ?? '').split('\n').find(line => /^\s*at .*[\\/]smoke[\\/]/.test(line)) ?? '').trim().replace(/^at /, '');
    return 'SMOKE-FAIL ' + name + (index ? ' 정리 중 오류' : '') + ' :: ' + text + (where ? ' @ ' + clean(where) : '');
  });
}

// names: { '<저장소>': 경로 }. 홈 폴더·토큰·이메일은 앱 로그와 같은 규칙으로, 짧은 이름(SOMEON~1)으로 적힌 사용자 폴더도 가린다.
function createCleaner(names, home) {
  const paths = Object.entries(names).filter(([, folder]) => folder).sort((a, b) => b[1].length - a[1].length).map(([label, folder]) =>
    [new RegExp(folder.split(/[\\/]+/).filter(Boolean).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+') + '(?![\\w-])', 'gi'), label]);
  return text => {
    let out = String(text ?? '');
    for (const [pattern, label] of paths) out = out.replace(pattern, label);
    return redact(out, home ? { home } : {}).replace(/([a-z]:[\\/]+Users[\\/]+)[^\\/\s"'<>|]+/gi, '$1<사용자>');
  };
}

const tail = (text, lines) => String(text ?? '').split(/\r?\n/).filter(line => line.trim()).slice(-lines);

// 1초 동안 쓴 CPU와 메인 스레드(가장 먼저 만든 스레드)가 무엇을 기다리는지. 멈춘 것이 기다림인지 바쁜 반복인지 가른다.
function threadState(pid) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const script = `$p = Get-Process -Id ${Number(pid)} -ErrorAction Stop; $a = $p.TotalProcessorTime.TotalMilliseconds; Start-Sleep -Seconds 1; $p.Refresh();
    $t = $p.Threads | Sort-Object StartTime | Select-Object -First 1; $w = if ($t.ThreadState -eq 'Wait') { '/' + $t.WaitReason };
    "$([int]($p.TotalProcessorTime.TotalMilliseconds - $a)) $($t.ThreadState)$w"`;
  return new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000, windowsHide: true }, (error, stdout) => {
    const found = /^(\d+) (\S+)/.exec(stdout?.trim() ?? '');
    resolve(found ? 'CPU 1초에 ' + found[1] + 'ms · 메인 스레드 ' + found[2] : '스레드 상태를 읽지 못함');
  }));
}

// DevTools의 /json은 메인(UI) 스레드가 답한다. 프로세스가 살아 있어도 여기서 답이 없으면 메인이 멈춘 것이다.
async function inspectMain({ child, port, ms = 3000 }) {
  const ended = () => child.exitCode !== null || child.signalCode !== null;
  const gone = () => '끝남(' + (child.signalCode ?? '코드 ' + child.exitCode) + ')';
  if (ended()) return gone();
  const answered = port ? await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(ms) }).then(response => response.ok, () => false) : null;
  const state = await threadState(child.pid);
  if (ended()) return gone();
  return ['살아 있음', answered === null ? 'DevTools 아직 없음' : answered ? 'DevTools 답함' : 'DevTools 답 없음(' + ms / 1000 + '초)', state].filter(Boolean).join(' · ');
}

module.exports = { createCleaner, failureLines, inspectMain, loadScenario, tail, traceFinally };
