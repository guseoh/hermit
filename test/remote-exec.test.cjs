// T26 원격 실행(설계 6단계 §5, H6): ssh 대신 로컬 node로 실행기를 바로 띄우는 전송으로 SSH만 빼고 전체 사슬을 본다.
// 실제 git 저장소 두 개(원격 작업 폴더·로컬 클론)로 기준 커밋 불일치 거절 → 확인한 범위만 시작 → 끊김 → 같은 ID로 재연결(중복 0)
// → 결과 패치 회수·적용 → 취소 → 만료. 실제 SSH 확인은 T26-c(WSL)에서.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRemoteExec, sshTransport, localTransport, sshAliases, VERSION, SSH_OPTIONS } = require('../main/remote-exec.cjs');
const { createProviderLedger } = require('../main/provider-ledger.cjs');

const fakeAgent = path.join(__dirname, 'fixtures', 'fake-remote', 'agent.cjs');
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-remote-' + p + '-'));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repos() {
  const remoteWs = tmp('ws');
  git(remoteWs, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(remoteWs, 'README.md'), 'hello\n');
  fs.mkdirSync(path.join(remoteWs, 'src'));
  fs.writeFileSync(path.join(remoteWs, 'src', 'a.js'), 'a\n');
  git(remoteWs, 'add', '-A'); git(remoteWs, 'commit', '-q', '-m', 'init');
  const local = path.join(tmp('local'), 'clone');
  git(path.dirname(local), 'clone', '-q', remoteWs, local);
  return { remoteWs, local };
}

function setup({ allow = true } = {}) {
  const root = tmp('root');
  const home = tmp('home');
  const events = [];
  const control = { on: allow, allowed(key) { return key === 'remote' && this.on; } };
  const ledger = createProviderLedger(root);
  const transport = localTransport({ home, fakeAgent });
  const remote = createRemoteExec({ root, transport, control, ledger, allowLocalPaths: true, onEvent: e => events.push(e) });
  return { root, home, events, control, ledger, transport, remote };
}
// 원격 감독자·에이전트는 새 node 프로세스라 PC 부하가 크면 몇 초씩 늦게 뜬다: 넉넉히 60초.
const waitFor = async (fn, label, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timeout: ' + label); await new Promise(r => setTimeout(r, 50)); } };

test('~/.ssh/config에서는 Host 이름만(와일드카드·부정 제외), ssh 명령은 고정 글자만', async () => {
  const home = tmp('sshhome');
  fs.mkdirSync(path.join(home, '.ssh'));
  fs.writeFileSync(path.join(home, '.ssh', 'config'), 'Host build gpu-box *.corp\n  HostName 10.0.0.1\n  IdentityFile ~/.ssh/secret\nHost !bad\nHost wsl\n');
  assert.deepEqual(sshAliases(home), ['build', 'gpu-box', 'wsl']);
  const calls = [];
  const { EventEmitter } = require('node:events');
  const fakeSpawn = (cmd, args) => {
    calls.push([cmd, args]);
    const child = new EventEmitter();
    const { PassThrough } = require('node:stream');
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    let input = ''; child.stdin.on('data', c => { input += c; });
    child.stdin.on('finish', () => { calls.at(-1).push(input); child.stdout.end(JSON.stringify({ ok: true, version: VERSION }) + '\n'); setTimeout(() => child.emit('close', 0), 5); });
    child.kill = () => {};
    return child;
  };
  const t = sshTransport({ spawnImpl: fakeSpawn });
  await t.run('build', 'start', { prompt: 'rm -rf / ; $(evil)', workspace: '/srv/app' });
  const [cmd, args, stdin] = calls[0];
  assert.equal(cmd, 'ssh');
  assert.deepEqual(args.slice(0, SSH_OPTIONS.length), SSH_OPTIONS);
  for (const opt of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ServerAliveInterval=10', 'ServerAliveCountMax=3']) assert.ok(args.includes(opt), opt);
  assert.deepEqual(args.slice(SSH_OPTIONS.length), ['build', 'node', `~/.hermit-remote/runner-${VERSION}.cjs`, 'start']);
  assert.ok(!args.join(' ').includes('evil') && stdin.includes('evil'), '사용자 값은 표준 입력 JSON으로만');
  await assert.rejects(t.run('bad host', 'start', {}), /잘못된/);
});

test('등록·연결 확인·설치(sha256), 기준 커밋 불일치 거절, 확인한 범위만 시작, 끊김 뒤 같은 ID로 재연결(중복 0), 결과 패치', async () => {
  const { remoteWs, local } = repos();
  const s = setup();
  assert.match(s.remote.saveHost({ alias: 'mock', workspace: 'relative/path' }).error, /POSIX/);
  assert.ok(s.remote.saveHost({ alias: 'mock', workspace: remoteWs, operations: ['start', 'cancel', 'events'], days: 30 }).host);
  const before = await s.remote.check('mock');
  assert.ok(before.problems.some(p => /실행기/.test(p)), '설치 전에는 실행기 없음: ' + before.problems);
  const inst = await s.remote.install('mock');
  assert.equal(inst.version, VERSION);
  const after = await s.remote.check('mock');
  assert.deepEqual(after.problems, []);
  assert.equal(after.runner.match, true);
  assert.equal(after.workspaceInfo.git, true);
  assert.equal(after.workspace, 'mock:' + remoteWs, "원격 경로는 '별칭:경로'로");

  // 로컬에 커밋을 더하면 기준 커밋이 달라 시작하지 않는다(자동 push·checkout 없음).
  fs.writeFileSync(path.join(local, 'local.txt'), 'x\n'); git(local, 'add', '-A'); git(local, 'commit', '-q', '-m', 'local only');
  const mismatch = await s.remote.prepare({ alias: 'mock', cwd: local, agent: 'fake', prompt: 'hi' });
  assert.ok(mismatch.problems.some(p => /기준 커밋이 다릅니다/.test(p)), JSON.stringify(mismatch.problems));
  await assert.rejects(s.remote.start(mismatch.scope), /확인한 범위/);
  git(local, 'reset', '-q', '--hard', 'HEAD~1');
  // 원격 작업 폴더가 더러우면 거절.
  fs.writeFileSync(path.join(remoteWs, 'dirty.txt'), 'd');
  assert.ok((await s.remote.prepare({ alias: 'mock', cwd: local, agent: 'fake', prompt: 'hi' })).problems.some(p => /커밋 안 한 변경/.test(p)));
  fs.rmSync(path.join(remoteWs, 'dirty.txt'));

  const ok = await s.remote.prepare({ alias: 'mock', cwd: local, agent: 'fake', prompt: 'slow work', files: ['src/a.js'] });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(Object.keys(ok.scope).sort(), ['agent', 'alias', 'baseSha', 'expiresAt', 'files', 'id', 'isolate', 'localChanges', 'op', 'prompt', 'workspace']);
  await assert.rejects(s.remote.start({ ...ok.scope, prompt: 'slow work; rm -rf ~' }), /확인한 범위/, '확인 뒤 바꾼 범위는 거절');
  const started = await s.remote.start(ok.scope);
  assert.ok(['starting', 'running'].includes(started.state), started.state);
  const id = ok.scope.id;
  s.remote.follow('mock', id, { reconnectMs: [100, 200] });
  await waitFor(() => s.events.filter(e => e.id === id && e.type === 'output').length >= 5, 'some output').catch(async error => {
    const st = await s.remote.inspect('mock', id).catch(e => e.message);
    let ev = ''; try { ev = fs.readFileSync(path.join(s.home, 'runs', id, 'events.jsonl'), 'utf8').slice(0, 400); } catch {}
    throw new Error(error.message + ' state=' + JSON.stringify(st) + ' events=' + JSON.stringify(s.events).slice(0, 600) + ' file=' + ev);
  });
  // 끊김: 사건 흐름(ssh 대신 로컬 프로세스)을 강제로 끊는다 → 같은 ID·마지막 순번으로 다시 붙는다.
  assert.ok(s.transport.dropStreams() >= 0);
  await waitFor(() => s.events.some(e => e.id === id && e.type === 'status' && e.state === 'disconnected'), 'disconnected');
  const end = await waitFor(() => s.events.find(e => e.id === id && e.type === 'end'), 'end', 90000);
  assert.equal(end.state, 'exited');
  const lines = s.events.filter(e => e.id === id && e.type === 'output').map(e => e.data).join('').split('\n').filter(Boolean);
  assert.deepEqual(lines, Array.from({ length: 40 }, (_, i) => 'line-' + (i + 1)), '재연결 뒤에도 각 줄이 한 번씩');
  const seqs = s.events.filter(e => e.id === id && Number.isSafeInteger(e.seq)).map(e => e.seq);
  assert.equal(new Set(seqs).size, seqs.length, '순번 중복 0');
  // 같은 범위로 다시 시작해도 새 실행이 생기지 않는다(issued.jsonl + 원격 멱등).
  await assert.rejects(s.remote.start(ok.scope), /확인한 범위/);
  const again = await s.transport.run('mock', 'start', { id, workspace: remoteWs, baseSha: ok.scope.baseSha, agent: 'fake', prompt: 'slow work', expiresAt: ok.scope.expiresAt });
  assert.equal(again.existing, true);
  assert.equal(fs.readdirSync(path.join(s.home, 'runs')).length, 1);
  assert.equal(s.remote.issued().filter(r => r.key === 'start/' + id).length, 1);
  // H6: 원래 체크아웃은 그대로, 작업트리 변경을 패치로 받아 로컬에 적용(누를 때만).
  assert.equal(fs.existsSync(path.join(remoteWs, 'agent-output.txt')), false, '원격 원래 체크아웃은 건드리지 않음');
  const d = await s.remote.diff('mock', id);
  assert.ok(d.files.some(f => /agent-output\.txt/.test(f)));
  assert.match(d.patch, /made by fake agent: slow work/);
  assert.match(d.patch, /참고 파일|agent-output/);
  assert.deepEqual(await s.remote.apply(local, d.patch, { check: true }), { ok: true, checked: true, applied: false });
  assert.equal(fs.existsSync(path.join(local, 'agent-output.txt')), false);
  await s.remote.apply(local, d.patch);
  assert.match(fs.readFileSync(path.join(local, 'agent-output.txt'), 'utf8'), /fake agent/);
  // 바깥 전송 기록: 원격 시작 1건, 내용 없음.
  const out = s.ledger.readOutbound({ provider: 'remote:mock' });
  assert.equal(out.length, 1);
  assert.ok(!JSON.stringify(out).includes('slow work'));
  assert.equal((await s.remote.cleanup('mock', id)).removed, true);
});

test('취소는 프로세스째 끝내고, 만료·허용·전체 스위치를 지킨다', async () => {
  const { remoteWs, local } = repos();
  const s = setup();
  s.remote.saveHost({ alias: 'mock', workspace: remoteWs, operations: ['start', 'events'] });
  await s.remote.install('mock');
  const p = await s.remote.prepare({ alias: 'mock', cwd: local, agent: 'fake', prompt: 'slow' });
  await s.remote.start(p.scope);
  await assert.rejects(s.remote.cancel('mock', p.scope.id), /허용되지 않았습니다/);
  s.remote.saveHost({ alias: 'mock', workspace: remoteWs, operations: ['start', 'cancel', 'events'] });
  s.remote.follow('mock', p.scope.id, { reconnectMs: [100] });
  await waitFor(() => s.events.some(e => e.type === 'output'), 'output').catch(error => { throw new Error(error.message + ' ' + JSON.stringify(s.events).slice(0, 800)); });
  const pid = (await waitFor(async () => { const st = await s.remote.inspect('mock', p.scope.id); return st.state === 'running' && st.pid ? st : null; }, 'running')).pid;
  const c = await s.remote.cancel('mock', p.scope.id);
  assert.equal(c.state, 'cancelled');
  assert.equal((await waitFor(() => s.events.find(e => e.type === 'end'), 'end')).state, 'cancelled');
  assert.throws(() => process.kill(pid, 0), '원격 에이전트 프로세스가 끝남');
  // 전체 스위치(control.remote) 끔: 시작 거절, 조회는 됨.
  s.control.on = false;
  await assert.rejects(s.remote.prepare({ alias: 'mock', cwd: local, agent: 'fake', prompt: 'x' }), /꺼져 있습니다/);
  await assert.rejects(s.remote.install('mock'), /꺼져 있습니다/, '꺼지면 실행기 설치도 거절');
  await assert.rejects(s.remote.cleanup('mock', p.scope.id), /꺼져 있습니다/, '꺼지면 원격 정리도 거절');
  assert.equal((await s.remote.inspect('mock', p.scope.id)).state, 'cancelled');
  s.control.on = true;
  // 로컬 만료: 시작·취소 거절, 조회·구독은 됨.
  const hosts = JSON.parse(fs.readFileSync(s.remote.files.hosts, 'utf8'));
  hosts[0].expiresAt = Date.now() - 1000;
  fs.writeFileSync(s.remote.files.hosts, JSON.stringify(hosts));
  await assert.rejects(s.remote.prepare({ alias: 'mock', cwd: local, agent: 'fake', prompt: 'x' }), /만료/);
  await assert.rejects(s.remote.cancel('mock', p.scope.id), /만료/);
  await assert.rejects(s.remote.cleanup('mock', p.scope.id), /만료/);
  assert.equal((await s.remote.inspect('mock', p.scope.id)).state, 'cancelled');
  // 원격 실행기도 자기 시계로 만료를 다시 본다(허용 오차 2분 밖이면 거절).
  await assert.rejects(s.transport.run('mock', 'start', { id: 'late-1', workspace: remoteWs, baseSha: p.scope.baseSha, agent: 'fake', prompt: 'x', expiresAt: Date.now() - 180000 }), /만료/);
  assert.equal(s.remote.renewHost('mock', 7).host.expiresAt > Date.now(), true);
});

test('로컬 변경 보내기(실행마다 따로 켬): 격리 작업트리에만 패치 적용', async () => {
  const { remoteWs, local } = repos();
  const s = setup();
  s.remote.saveHost({ alias: 'mock', workspace: remoteWs });
  await s.remote.install('mock');
  fs.writeFileSync(path.join(local, 'src', 'a.js'), 'a changed locally\n');
  const p = await s.remote.prepare({ alias: 'mock', cwd: local, agent: 'shell', prompt: process.platform === 'win32' ? 'type src\\a.js' : 'cat src/a.js', includeLocalChanges: true });
  assert.deepEqual(p.scope.localChanges, ['src/a.js']);
  assert.ok(p.display.patchBytes > 0);
  await s.remote.start(p.scope);
  s.remote.follow('mock', p.scope.id, { reconnectMs: [100] });
  await waitFor(() => s.events.find(e => e.type === 'end'), 'end');
  assert.match(s.events.filter(e => e.type === 'output').map(e => e.data).join(''), /a changed locally/);
  assert.equal(fs.readFileSync(path.join(remoteWs, 'src', 'a.js'), 'utf8'), 'a\n', '원격 원래 체크아웃은 그대로');
});

test('감독자가 상태 파일을 못 쓰고 사라져도 사건 파일의 exit 줄로 결과를 판정하고, 없을 때만 lost', () => {
  const { execFileSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-remote-lost-'));
  const runner = path.join(__dirname, '..', 'main', 'hermit-remote-runner.cjs');
  const inspect = id => JSON.parse(execFileSync(process.execPath, [runner, 'inspect'], { input: JSON.stringify({ id }) + '\n', encoding: 'utf8', env: { ...process.env, HERMIT_REMOTE_HOME: home } }).trim().split('\n').at(-1));
  const dead = 2 ** 22 + 12345; // 쓰이지 않는 PID
  for (const [id, events, want] of [['r-exit', [{ seq: 1, type: 'output', data: 'x' }, { seq: 2, type: 'exit', code: 0, state: 'exited', at: 1 }], 'exited'],
    ['r-none', [{ seq: 1, type: 'output', data: 'x' }], 'lost']]) {
    const dir = path.join(home, 'runs', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ id, state: 'running', supervisorPid: dead }));
    fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
    const s = inspect(id);
    assert.equal(s.state, want, id);
    if (want === 'exited') assert.equal(s.exitCode, 0);
  }
});

test('시작 중(감독자가 명령을 띄우기 전)에 온 취소: 명령을 띄우지 않고 cancelled로 끝냄', () => {
  const { execFileSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-remote-startcancel-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-remote-startcancel-cwd-'));
  const runner = path.join(__dirname, '..', 'main', 'hermit-remote-runner.cjs');
  const id = 'r-early';
  const dir = path.join(home, 'runs', id);
  fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(cwd, 'ran.txt');
  const command = process.platform === 'win32' ? `echo x> "${marker}"` : `echo x > '${marker}'`;
  fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify({ agent: 'shell', prompt: command }));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ id, state: 'starting', cwd }));
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');
  fs.writeFileSync(path.join(dir, 'cancel-requested'), '1');
  const env = { ...process.env, HERMIT_REMOTE_HOME: home };
  execFileSync(process.execPath, [runner, 'supervise', id], { env, stdio: 'ignore', timeout: 20000 });
  const s = JSON.parse(execFileSync(process.execPath, [runner, 'inspect'], { input: JSON.stringify({ id }) + '\n', encoding: 'utf8', env }).trim().split('\n').at(-1));
  assert.equal(s.state, 'cancelled');
  assert.equal(fs.existsSync(marker), false, '명령이 실행되지 않음');
});
