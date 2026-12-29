// T24-a 새 CLI: hermit-cli.cjs(같은 프로세스)와 실제 경로(PowerShell hermit.ps1 → electron.exe Node 모드)가 같은 결과·종료 코드를 낸다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const cli = require('../hermit-cli.cjs');
const schema = require('../main/api-schema.cjs');

const repo = path.join(__dirname, '..');
const electron = path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cli-'));
async function run(argv, env = {}) {
  const lines = [];
  const code = await cli.main(argv, { write: line => lines.push(line), env: { ...env } });
  return { code, out: lines.join('\n') };
}
function ps(root, args, extraEnv = {}) {
  return new Promise(resolve => {
    const env = { ...process.env, HERMIT_ROOT: root, ...extraEnv };
    delete env.HERMIT_STATUS_FILE; delete env.HERMIT_CAP; delete env.ELECTRON_RUN_AS_NODE;
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'hermit.ps1'), ...args],
      { encoding: 'utf8', env, timeout: 60000, windowsHide: true }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout.trim(), err: stderr }));
  });
}

test('데이터 폴더 찾기: --root > HERMIT_ROOT > HERMIT_STATUS_FILE의 두 단계 위 > APPDATA', () => {
  assert.equal(cli.resolveRoot('C:\\x', {}), path.resolve('C:\\x'));
  assert.equal(cli.resolveRoot(null, { HERMIT_ROOT: 'C:\\r' }), path.resolve('C:\\r'));
  assert.equal(cli.resolveRoot(null, { HERMIT_STATUS_FILE: 'C:\\p\\status\\connection.json' }), path.resolve('C:\\p'));
  assert.equal(cli.resolveRoot(null, { APPDATA: 'C:\\a' }), path.join('C:\\a', 'powershell-workbench'));
});

test('control·doctor·api schema: JSON이 스키마를 통과하고 종료 코드가 표를 따른다', async () => {
  const root = tmp();
  let r = await run(['--root', root, '--json', 'control']);
  assert.equal(r.code, 0);
  assert.deepEqual(schema.checkResult('control.get', JSON.parse(r.out)), []);
  r = await run(['--root', root, '--json', 'control', 'set', 'input', 'on']);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.out).control.values.input, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'control.json'), 'utf8')).updatedBy, 'cli');
  r = await run(['--root', root, '--json', 'control', 'set', 'nope', 'on']);
  assert.equal(r.code, 2, '모르는 항목은 사용법 오류');
  assert.equal(JSON.parse(r.out).error.code, 'invalid');
  r = await run(['--root', root, '--json', 'control', 'set', 'input']);
  assert.equal(r.code, 2);
  r = await run(['--root', root, '--json', 'doctor']);
  assert.equal(r.code, 0);
  const doctor = JSON.parse(r.out);
  assert.deepEqual(schema.checkResult('doctor', doctor), []);
  assert.deepEqual(doctor.checks.map(c => c.id).slice(0, 5), ['root', 'cli', 'gui', 'service', 'control']);
  assert.equal(doctor.checks.find(c => c.id === 'service').detail, '꺼져 있음');
  r = await run(['--root', root, '--json', 'api', 'schema', 'output']);
  assert.equal(JSON.parse(r.out).schema.op, 'output');
  r = await run(['--root', root, '--json', 'api', 'schema', 'nope']);
  assert.equal(r.code, 2);
  r = await run(['--root', root, 'what']);
  assert.equal(r.code, 2);
  r = await run(['--root', root, 'control']);
  assert.match(r.out, /독립 작업 시작·취소 \(jobs\)\s+켬/);
});

test('job: 예전 종료 코드 그대로, control.json의 jobs 끔을 따른다', async () => {
  const root = tmp();
  let r = await run(['--root', root, 'job', 'list']);
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.out), []);
  r = await run(['--root', root, 'job', 'control', 'off']);
  assert.deepEqual(JSON.parse(r.out), { enabled: false });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'control.json'), 'utf8')).jobs, false);
  r = await run(['--root', root, 'job', 'start', process.execPath, '-e', '0']);
  assert.equal(r.code, 1);
  assert.match(JSON.parse(r.out).error, /꺼져 있습니다/);
});

test('실제 경로: PowerShell hermit.ps1 → electron.exe Node 모드(사용자 Node 불필요), 한글·종료 코드·환경 변수 원상', { skip: process.platform !== 'win32' || !fs.existsSync(electron) }, async () => {
  const root = tmp();
  let r = await ps(root, ['control', 'set', 'jobs', 'off', '-Json']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).control.values.jobs, false);
  r = await ps(root, ['control']);
  assert.match(r.out, /독립 작업 시작·취소 \(jobs\)\s+끔/, '한글이 깨지지 않는다');
  r = await ps(root, ['control', 'set', 'nope', 'on', '-Json']);
  assert.equal(r.code, 2);
  r = await ps(root, ['job', 'list']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), []);
  r = await ps(root, ['job', 'start', process.execPath, '-e', '0']);
  assert.equal(r.code, 1, '작업 제어 끔 → 예전 코드 1');
  r = await ps(root, ['doctor', '-Json']);
  assert.equal(r.code, 0, r.err);
  const doctor = JSON.parse(r.out);
  assert.match(doctor.checks.find(c => c.id === 'cli').detail, /Hermit Node 모드/);
  // 다른 명령이 ELECTRON_RUN_AS_NODE를 물려받지 않는다(같은 세션에서 다음 명령).
  r = await ps(root, ['control', '-Json'], { HERMIT_JOBS: '0' });
  assert.equal(JSON.parse(r.out).control.reasons.jobs, 'HERMIT_JOBS=0');
});

test('받지 않는 옵션은 무시하지 않고 사용 오류로 멈춘다. --와 base64 본문은 글자 그대로', async () => {
  const root = tmp();
  for (const argv of [['run', 'start', 'codex', '--model', 'gpt-6'], ['run', 'start', 'codex', '-Model', 'gpt-6'], ['runs', '--last', '3'], ['run', 'output', 'x', '--cwd', 'C:/']]) {
    const r = await run(['--root', root, '--json', ...argv]);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(JSON.parse(r.out).error.message, /받지 않는 옵션/);
  }
  const parsed = cli.parse(['run', 'input', 'id', '--', 'git', 'log', '--follow', '--', '--json']);
  assert.deepEqual([parsed.rest.slice(3).join(' '), parsed.json, parsed.unknown], ['git log --follow -- --json', false, []]);
  assert.deepEqual(cli.parse(['job', 'start', 'x.exe', '--name', 'a', '--json']).rest, ['job', 'start', 'x.exe', '--name', 'a', '--json'], '다른 프로그램의 인수는 건드리지 않는다');
});
test('PowerShell이 -- 를 지우는 입력은 보내지 않고 멈춘다', { skip: process.platform !== 'win32' }, async () => {
  const command = line => new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `function hermit { & '${path.join(repo, 'hermit.ps1')}' @args }; ${line}; exit $LASTEXITCODE`],
  { encoding: 'utf8', env: { ...process.env, HERMIT_ROOT: tmp() }, timeout: 60000, windowsHide: true }, (error, stdout) => resolve({ code: error ? error.code : 0, out: stdout })));
  assert.equal((await command('hermit run input abc -External git checkout -- a.txt')).code, 2);
  const quoted = await command("hermit run input abc 'git checkout -- a.txt' -External -Json");
  assert.equal(quoted.code, 5, '따옴표로 묶으면 글로 받는다(외부 제어가 꺼져 거절): ' + quoted.out);
});

test('runs: 창보다 긴 줄은 꺾지 않고 두 줄로 나눈다. ID는 자르지 않고, 너비를 모르면 넓은 한 줄이다', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const value = { ok: true, via: 'gui', executions: [{ id, kind: 'pty', state: 'running', owner: 'gui', label: '로그인 화면의 문구와 오류 처리를 함께 고치기', cwd: 'C:\\work\\hermit' }] };
  const wide = cli.human('runs', value).split('\n');
  assert.equal(wide.length, 2);
  assert.ok(wide[0].startsWith(id) && wide[0].endsWith('hermit'));
  assert.deepEqual(cli.human('runs', value, 200).split('\n'), wide, '들어가면 한 줄');
  const narrow = cli.human('runs', value, 44).split('\n');
  assert.equal(narrow.length, 3);
  assert.equal(narrow[1], '  ' + id);
  assert.match(narrow[0], /^running · pty · 로그인 .*…$/);
  const cells = [...narrow[0]].reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? 2 : 1), 0);
  assert.ok(cells < 44, '한글을 두 칸으로 세어도 창 안에 든다: ' + cells);
});

test('도움말: status는 터미널만, runs는 대화까지 보인다고 적는다', () => {
  const help = fs.readFileSync(path.join(repo, 'hermit.ps1'), 'utf8');
  assert.match(help, /#   hermit runs .*터미널·실행 중인 대화·독립 작업/);
  assert.match(help, /#   hermit status .*터미널의 상태만.*대화는 hermit runs/);
});
