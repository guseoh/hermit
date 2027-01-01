// 프로그램이 알리는 상태(OSC 7501): 받는 즉시 답하고, 마지막 상태만 기억한다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createProgramStatus } = require('../main/program-status.cjs');

const b64 = text => Buffer.from(text).toString('base64');
const osc = (body, end = '\x1b\\') => '\x1b]7501;' + body + end;
function harness(options = {}) {
  const writes = [], states = [], timers = [];
  let at = 1000;
  const status = createProgramStatus({ write: text => writes.push(text), onState: s => states.push(s), now: () => at, platform: 'linux', enabled: true,
    setTimer: fn => { timers.push(fn); return timers.length; }, clearTimer: id => { timers[id - 1] = null; }, ...options });
  return { status, writes, states, wait: ms => { at += ms; }, fire: () => { for (const fn of timers.splice(0)) fn?.(); } };
}

test('물음에는 정해진 답 하나만 보낸다. Windows에서는 키 입력 형식으로 바꾼다', () => {
  const a = harness();
  a.status.feed('앞' + osc('?') + '뒤' + osc('?', '\x07'));
  assert.deepEqual(a.writes, ['\x1b]7501;?\x1b\\', '\x1b]7501;?\x07']);
  assert.deepEqual(a.states, []);
  const w = harness({ platform: 'win32' });
  w.status.feed(osc('?'));
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].replace(/\x1b\[0;0;(\d+);1;0;1_/g, (_, code) => String.fromCharCode(code)), '\x1b]7501;?\x1b\\');
});

test('받은 글은 되돌려 쓰지 않는다', () => {
  const a = harness();
  a.status.feed(osc('?;rm -rf') + osc('?:states=idle') + osc('state=working:msg=' + b64('echo 1')) + osc('state=?'));
  assert.deepEqual(a.writes, []);
});

test('답은 10초에 다섯 번까지만 한다', () => {
  const a = harness();
  for (let i = 0; i < 9; i++) a.status.feed(osc('?'));
  assert.equal(a.writes.length, 5);
  a.wait(10001);
  a.status.feed(osc('?'));
  assert.equal(a.writes.length, 6);
});

test('상태를 읽는다: 까닭, 이름, 설명', () => {
  const a = harness();
  a.status.feed(osc('state=blocked:kind=permission:app=claude-code:msg=' + b64('파일을 고칠까요?')));
  assert.deepEqual(a.states, [{ state: 'blocked', kind: 'permission', app: 'claude-code', message: '파일을 고칠까요?', at: 1000 }]);
  assert.deepEqual(a.status.current(), a.states[0]);
  a.status.feed(osc(' state = idle : app = codex '));
  assert.deepEqual(a.states.at(-1), { state: 'idle', kind: null, app: 'codex', message: null, at: 1000 });
  a.status.feed(osc('state=clear'));
  assert.equal(a.states.at(-1).state, 'clear');
  assert.equal(a.status.current(), null);
});

test('어디에서 잘려도 이어 읽고, 한 번만 읽는다', () => {
  const text = '앞 글' + osc('state=working:app=codex', '\x07') + '사이\x1b[31m' + osc('?') + osc('state=done:app=codex:msg=' + b64('끝')) + '뒤';
  for (let cut = 0; cut <= text.length; cut++) {
    const a = harness();
    a.status.feed(text.slice(0, cut));
    a.status.feed(text.slice(cut));
    assert.deepEqual([a.states.map(s => s.state), a.writes.length], [['working', 'done'], 1], '자른 자리 ' + cut);
  }
  const each = harness();
  for (const ch of text) each.status.feed(ch);
  assert.deepEqual([each.states.map(s => s.state), each.writes.length], [['working', 'done'], 1]);
});

test('틀린 신호는 버리고 앞 상태를 그대로 둔다', () => {
  const bad = ['state=sleeping', 'app=codex', '', 'state', 'state=idle:msg=%%%'.replaceAll('%', '_'), 'state=idle:msg=' + b64('두\n줄'), 'state=idle:msg=' + b64('\x1b[31m'),
    'state=idle:msg=' + Buffer.from([0xff, 0xfe, 0x41]).toString('base64'), 'state=idle:msg=' + 'QUFB'.repeat(700), 'state=idle:' + 'k'.repeat(17) + '=1', 'state=idle:app=' + 'a'.repeat(33),
    'state=idle:id=build/test', 'state=clear:id=build', 'state=idle:id=../..//x'];
  for (const body of bad) {
    const a = harness();
    a.status.feed(osc('state=working:app=codex') + osc(body));
    assert.deepEqual(a.states.map(s => s.state), ['working'], body.slice(0, 60));
  }
  // 모르는 항목과 틀린 짝은 건너뛰고 나머지를 읽는다. 모르는 까닭은 없는 것으로 본다.
  const a = harness();
  a.status.feed(osc('zzz=1:broken:=x:state=idle:state=blocked:kind=maybe'));
  assert.deepEqual([a.states[0].state, a.states[0].kind], ['blocked', null]);
  const b = harness();
  b.status.feed(osc('state=idle:kind=permission'));
  assert.equal(b.states[0].kind, null, 'kind는 blocked에만 쓴다');
});

test('끝나지 않은 긴 신호는 버리고 다음 신호를 읽는다', () => {
  const a = harness();
  a.status.feed('\x1b]7501;state=idle:msg=');
  for (let i = 0; i < 20; i++) a.status.feed('A'.repeat(1000));
  a.status.feed(osc('state=working'));
  assert.deepEqual(a.states.map(s => s.state), ['working']);
  // 중간에 다른 제어 문자가 끼면 그 신호는 취소된 것이다.
  const b = harness();
  b.status.feed('\x1b]7501;state=idle\x1b[0m' + '\x1b]7501;state=error\x18' + osc('state=done'));
  assert.deepEqual(b.states.map(s => s.state), ['done']);
});

test('글의 방향을 바꾸는 문자와 보이지 않는 문자는 지운다', () => {
  const a = harness();
  a.status.feed(osc('state=blocked:kind=question:msg=' + b64('가\u202e나\u200b다\u2066라')));
  assert.equal(a.states[0].message, '가나다라');
});

test('같은 상태가 되풀이되면 한 번만 알리고, 쏟아지면 묶어서 마지막 상태를 알린다', () => {
  const a = harness();
  for (let i = 0; i < 10; i++) a.status.feed(osc('state=working:app=codex'));
  assert.equal(a.states.length, 1);
  const b = harness();
  for (let i = 0; i < 500; i++) b.status.feed(osc(i % 2 ? 'state=working' : 'state=idle'));
  b.status.feed(osc('state=done'));
  assert.ok(b.states.length <= 30, String(b.states.length));
  assert.equal(b.status.current().state, 'done');
  b.wait(1000); b.fire();
  assert.equal(b.states.at(-1).state, 'done', '마지막 상태는 잃지 않는다');
  const c = harness();
  for (let i = 0; i < 100; i++) c.status.feed(osc(i % 2 ? 'state=working' : 'state=idle'));
  const before = c.states.length;
  c.status.dispose(); c.fire();
  assert.equal(c.states.length, before, '끝난 터미널은 더 알리지 않는다');
});

test('끄면 답하지도 읽지도 않는다', () => {
  const a = harness({ enabled: false });
  a.status.feed(osc('?') + osc('state=working'));
  assert.deepEqual([a.writes, a.states, a.status.current()], [[], [], null]);
});

test('쓰기가 실패해도 출력 처리를 멈추지 않는다', () => {
  const states = [];
  const status = createProgramStatus({ write: () => { throw Error('closed'); }, onState: s => states.push(s.state), platform: 'linux', enabled: true });
  status.feed(osc('?') + osc('state=idle'));
  assert.deepEqual(states, ['idle']);
});

test('실제 ConPTY: 자식 프로그램이 물으면 답이 도착하고 상태가 읽힌다', { skip: process.platform !== 'win32' && 'Windows 전용' }, async () => {
  const pty = require('node-pty');
  const child = `process.stdin.setRawMode(true);let g='';process.stdin.on('data',d=>{g+=d.toString('latin1');if(g.includes(']7501;?')&&/(\\x07|\\x1b\\\\)$/.test(g)){process.stdout.write('GOT['+Buffer.from(g,'latin1').toString('hex')+']');setTimeout(()=>process.exit(),100)}});`
    + `process.stdout.write('\\x1b]7501;?\\x1b\\\\');process.stdout.write('\\x1b]7501;state=working:app=probe:msg=aGk=\\x1b\\\\')`;
  const session = pty.spawn(process.execPath, ['-e', child], { cwd: __dirname, cols: 200, rows: 30, name: 'xterm-256color', env: process.env });
  let out = '';
  const states = [], status = createProgramStatus({ write: text => session.write(text), onState: s => states.push(s), enabled: true });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('답이 도착하지 않음: ' + JSON.stringify(out.slice(-300)))), 15000);
      session.onData(data => { out += data; status.feed(data); if (/GOT\[[0-9a-f]+\]/.test(out)) { clearTimeout(timer); resolve(); } });
    });
  } finally { status.dispose(); try { session.kill(); } catch {} }
  assert.match(Buffer.from(/GOT\[([0-9a-f]+)\]/.exec(out)[1], 'hex').toString('latin1'), /\x1b\]7501;\?(?:\x07|\x1b\\)/);
  assert.deepEqual([states[0].state, states[0].app, states[0].message], ['working', 'probe', 'hi']);
});

test('신호가 어느 자리에서 잘려 와도 한 번에 온 것과 같다', () => {
  const text = 'x'.repeat(300) + '\x1b[0m' + osc('?') + '가\x1b' + osc('?', '\x07') + '끝';
  for (let cut = 1; cut < text.length; cut++) {
    const a = harness();
    a.status.feed(text.slice(0, cut));
    a.status.feed(text.slice(cut));
    assert.equal(a.writes.length, 2, cut + '번째에서 자름');
  }
});

// 시스템 ConPTY는 win32-input-mode 키를 한 번 받으면 뒤에 홀로 온 ESC를 넘기지 않는다. 답장을 보낸 터미널에서는 Esc도 같은 형식으로 보낸다.
const escKey = '\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_';
test('Windows에서 답한 뒤에는 홀로 온 Esc만 키 입력 형식으로 바꾼다', () => {
  const w = harness({ platform: 'win32' });
  w.status.input('\x1b');
  assert.deepEqual(w.writes, ['\x1b'], '답하기 전에는 그대로');
  w.status.feed(osc('?'));
  w.writes.length = 0;
  for (const text of ['\x1b', '\x1b\x1b', '\x1b[C', '\x1bb', 'a', '\r', '\x1b[200~글\x1b[201~']) w.status.input(text);
  assert.deepEqual(w.writes, [escKey, escKey + escKey, '\x1b[C', '\x1bb', 'a', '\r', '\x1b[200~글\x1b[201~']);
});

test('답장이 키 입력 형식으로 나가지 않았으면 Esc를 바꾸지 않는다', () => {
  for (const options of [{ platform: 'linux' }, { platform: 'win32', enabled: false }]) {
    const a = harness(options);
    a.status.feed(osc('?'));
    a.writes.length = 0;
    a.status.input('\x1b');
    assert.deepEqual(a.writes, ['\x1b'], JSON.stringify(options));
  }
  const writes = [];
  let broken = true;
  const status = createProgramStatus({ write: text => { if (broken) throw Error('closed'); writes.push(text); }, platform: 'win32', enabled: true });
  status.feed(osc('?'));
  broken = false;
  status.input('\x1b');
  assert.deepEqual(writes, ['\x1b'], '답장 쓰기가 실패했을 때');
});

test('실제 ConPTY: 상태 물음에 답한 뒤에도 Esc가 프로그램에 닿는다', { skip: process.platform !== 'win32' && 'Windows 전용' }, async () => {
  const pty = require('node-pty');
  const child = `process.stdin.setRawMode(true);let g='';process.stdin.on('data',d=>{const s=d.toString('latin1');if(g!==null){g+=s;if(/7501;\\?(\\x07|\\x1b\\\\)$/.test(g)){g=null;process.stdout.write('ANSWERED')}}else process.stdout.write('KEY['+Buffer.from(s,'latin1').toString('hex')+']')});process.stdout.write('\\x1b]7501;?\\x1b\\\\')`;
  const session = pty.spawn(process.execPath, ['-e', child], { cwd: __dirname, cols: 200, rows: 30, name: 'xterm-256color', env: process.env });
  let out = '', check = () => {};
  const status = createProgramStatus({ write: text => session.write(text), enabled: true });
  session.onData(data => { out += data; status.feed(data); check(); });
  const wait = (pattern, label) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(label + ': ' + JSON.stringify(out.slice(-300)))), 10000);
    check = () => { if (pattern.test(out)) { clearTimeout(timer); resolve(); } };
    check();
  });
  try {
    await wait(/ANSWERED/, '답이 도착하지 않음');
    status.input('\x1b');
    await wait(/KEY\[1b\]/, 'Esc가 도착하지 않음');
    status.input('\x1b[C');
    await wait(/KEY\[1b5b43\]/, '방향키가 도착하지 않음');
  } finally { status.dispose(); try { session.kill(); } catch {} }
  assert.deepEqual(out.match(/KEY\[[0-9a-f]+\]/g), ['KEY[1b]', 'KEY[1b5b43]'], '한 번 누르면 한 번만 닿는다');
});
