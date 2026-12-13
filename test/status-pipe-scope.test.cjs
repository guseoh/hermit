// T21: 상태 파이프의 버전 협상(hello), GUI 전용 명령 분리(no-gui), 프로젝트 범위 검사. 거절은 실행 함수 호출 0회.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRunStore } = require('../main/runs.cjs');
const { createStatusServer } = require('../main/status-pipe.cjs');

const pane = 'cccccccc-1111-2222-3333-444444444444';
function setup({ gui = true, service = null } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-scope-'));
  const calls = [];
  let hasGui = gui;
  const executionRuntime = { inspect: () => ({ seq: 1, executions: [{ kind: 'pty', id: pane, project: 'C:\\Work\\Repo', generation: 'g', state: 'alive', seq: 1 }] }), reconnect: () => ({}), command: () => calls.push('command') };
  const server = createStatusServer({
    folder, runs: createRunStore({}), executionRuntime, executionSnapshot: executionRuntime.inspect, service,
    snapshot: () => ({ terminals: [{ id: pane, name: 'sh', agent: '셸', agentId: 'shell', state: 'idle', project: 'repo', cwd: 'C:\\Work\\Repo' }] }),
    control: {
      enabled: () => true, hasGui: () => hasGui, isPane: id => id === pane, isAgentPane: () => false, agentsAllowed: () => false,
      input: (...a) => calls.push(['input', ...a]), close: id => calls.push(['close', id]), focus: id => calls.push(['focus', id]),
      layout: m => calls.push(['layout', m]), tail: () => 'x'
    }
  });
  return { server, calls, folder, setGui: v => { hasGui = v; } };
}
const done = ({ server, folder }) => { server.close(); fs.rmSync(folder, { recursive: true, force: true }); };

test('hello: 공통 버전과 명령 목록, 서비스가 켜져 있으면 v2 연결 파일 안내, 모르는 버전은 거절', () => {
  const ctx = setup({ service: () => ({ file: 'C:\\svc\\connection.json' }) });
  try {
    const hello = ctx.server.answer({ token: ctx.server.token, op: 'hello', versions: [2, 1] });
    assert.equal(hello.ok, true);
    assert.equal(hello.version, 1);
    assert.ok(hello.operations.includes('status') && hello.operations.includes('focus') && !hello.operations.includes('pty-spawn'));
    assert.deepEqual(hello.service, { enabled: true, protocols: [2], file: 'C:\\svc\\connection.json' });
    assert.deepEqual(ctx.server.answer({ token: ctx.server.token, op: 'hello', versions: [3] }), { ok: false, error: 'unsupported-version', versions: [1] });
    assert.equal(ctx.server.answer({ token: 'bad', op: 'hello', versions: [1] }).error, 'unauthorized');
  } finally { done(ctx); }
});

test('창이 없으면 GUI 전용 명령은 no-gui로 거절하고, 읽기·실행 명령은 그대로 받는다', () => {
  const ctx = setup({ gui: false });
  try {
    assert.deepEqual(ctx.server.answer({ token: ctx.server.token, op: 'focus', pane }), { ok: false, error: 'no-gui', op: 'focus' });
    assert.deepEqual(ctx.server.answer({ token: ctx.server.token, op: 'layout', mode: 'board' }), { ok: false, error: 'no-gui', op: 'layout' });
    assert.equal(ctx.calls.length, 0, '거절은 실행 함수 호출 0회');
    assert.equal(ctx.server.answer({ token: ctx.server.token, op: 'status' }).ok, true);
    assert.equal(ctx.server.answer({ token: ctx.server.token, op: 'input', pane, text: 'dir\r' }).ok, true);
    ctx.setGui(true);
    assert.equal(ctx.server.answer({ token: ctx.server.token, op: 'focus', pane }).ok, true);
  } finally { done(ctx); }
});

test('project를 주면 다른 프로젝트 대상은 out-of-scope로 실행 전에 거절, 같은 프로젝트(대소문자·구분자 무관)는 통과', () => {
  const ctx = setup();
  try {
    for (const op of ['input', 'prompt', 'send-keys', 'agent-start', 'close', 'tail', 'rename', 'focus']) {
      const response = ctx.server.answer({ token: ctx.server.token, op, pane, text: 'x', keys: 'enter', agent: 'claude', name: 'n', project: 'C:\\Other' });
      assert.deepEqual(response, { ok: false, error: 'out-of-scope' }, op);
    }
    assert.equal(ctx.calls.length, 0, '거절은 실행 함수 호출 0회');
    assert.equal(ctx.server.answer({ token: ctx.server.token, op: 'input', pane, text: 'dir\r', project: 'c:/work/repo/' }).ok, true);
    assert.equal(ctx.server.answer({ token: ctx.server.token, op: 'input', pane, text: 'dir\r', project: 42 }).error, 'out-of-scope');
    assert.equal(ctx.server.answer({ token: ctx.server.token, op: 'input', pane, text: 'dir\r' }).ok, true, 'project 없음은 예전처럼');
  } finally { done(ctx); }
});
