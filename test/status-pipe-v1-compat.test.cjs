// T21 호환: hermit.ps1이 쓰는 v1 명령 16개와 주요 거절 응답을 녹화해 두고, 프로토콜을 바꾼 뒤에도 같은지 본다.
// 녹화 갱신: HERMIT_RECORD_V1=1 node --test test/status-pipe-v1-compat.test.cjs (의도한 변경일 때만).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRunStore } = require('../main/runs.cjs');
const { createStatusServer } = require('../main/status-pipe.cjs');

const fixture = path.join(__dirname, 'fixtures', 'status-pipe-v1.json');
const at = 1797000000000;

function setup() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-v1-'));
  const calls = [];
  const terminals = [
    { id: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'api', agent: 'Claude', agentId: 'claude', state: 'waiting', text: '입력 대기', project: 'demo', branch: 'main', since: at - 90000 },
    { id: 'bbbbbbbb-1111-2222-3333-444444444444', name: 'web', agent: '셸', agentId: 'shell', state: 'idle', text: '', project: 'demo', branch: 'main', since: at - 5000 }
  ];
  const execution = { kind: 'pty', id: terminals[1].id, project: 'C:\\demo', generation: 'gen-1', state: 'alive', phase: 'running', seq: 3, pid: 100, capabilities: ['input', 'resize', 'interrupt', 'cancel'] };
  const executionRuntime = {
    inspect: () => ({ seq: 3, executions: [{ ...execution }] }),
    reconnect: after => (after === 2 ? { seq: 3, reset: false, events: [{ ...execution }] } : { reset: true, seq: 3, executions: [{ ...execution }] }),
    command: spec => calls.push(['runtime-command', spec.op, spec.args])
  };
  const runs = createRunStore({});
  const server = createStatusServer({
    folder, runs, executionRuntime, executionSnapshot: executionRuntime.inspect, now: () => at, isAlive: () => true,
    setTimer: (fn) => { fn(); return 0; }, clearTimer: () => {},
    snapshot: () => ({ terminals, pipelines: [{ id: 'pipe-1234', name: 'build', status: 'running', steps: [1], events: [2] }] }),
    control: {
      enabled: () => true, isPane: id => terminals.some(t => t.id === id), isAgentPane: id => id === terminals[0].id,
      agentsAllowed: () => false, paneRule: () => null,
      input: (id, text) => calls.push(['input', id, text]), close: id => calls.push(['close', id]),
      spawn: spec => calls.push(['spawn', spec]), focus: id => calls.push(['focus', id]),
      focusDirection: d => calls.push(['focus-direction', d]), browser: spec => calls.push(['browser', spec]),
      rename: (id, name) => calls.push(['rename', id, name]), tail: (id, lines) => 'line\x1b[31m red\x1b[0m ' + lines,
      layout: mode => calls.push(['layout', mode])
    }
  });
  return { folder, server, calls };
}

const web = 'bbbbbbbb-1111-2222-3333-444444444444';
const cases = [
  ['status', { op: 'status' }],
  ['resolve', { op: 'resolve', target: 'web' }],
  ['resolve-ambiguous', { op: 'resolve', target: 'demo' }],
  ['wait-immediate', { op: 'wait', target: 'api', until: 'waiting' }],
  ['wait-invalid', { op: 'wait' }],
  ['pipeline', { op: 'pipeline', id: 'pipe' }],
  ['pipeline-unknown', { op: 'pipeline', id: 'zzz' }],
  ['spaces', { op: 'spaces' }],
  ['runtime', { op: 'runtime' }],
  ['tail', { op: 'tail', pane: 'web', lines: 5, clean: true }],
  ['tail-agent-pane', { op: 'tail', pane: 'api' }],
  ['focus', { op: 'focus', pane: 'web' }],
  ['focus-direction', { op: 'focus-direction', direction: 'left' }],
  ['layout', { op: 'layout', mode: 'board' }],
  ['layout-invalid', { op: 'layout', mode: 'x' }],
  ['browser', { op: 'browser', url: 'https://example.com', split: 'down' }],
  ['rename', { op: 'rename', pane: 'web', name: '새 이름' }],
  ['prompt', { op: 'prompt', pane: 'web', text: 'hello', submitDelayMs: 0 }],
  ['send-keys', { op: 'send-keys', pane: 'web', keys: 'esc enter' }],
  ['send-keys-unknown', { op: 'send-keys', pane: 'web', keys: 'f99' }],
  ['agent-start', { op: 'agent-start', pane: 'web', agent: 'claude' }],
  ['spawn', { op: 'spawn', launcher: 'pwsh', split: 'right', cwd: 'C:\\demo' }],
  ['spawn-invalid', { op: 'spawn', launcher: 'bash' }],
  ['input', { op: 'input', pane: 'web', text: 'dir\r' }],
  ['close', { op: 'close', pane: 'web' }],
  ['unknown-pane', { op: 'input', pane: 'nope', text: 'x' }],
  ['unknown-op', { op: 'teleport' }],
  ['bad-version', { op: 'status', version: 9 }],
  ['unauthorized', { op: 'status', token: 'wrong' }],
  ['runtime-negotiate', { op: 'runtime-negotiate', versions: [1] }],
  ['runtime-events', { op: 'runtime-events', version: 1, after: 2 }]
];

// 프로세스마다 바뀌는 값(파이프 이름에서 온 epoch)은 비교에서 뺀다.
const stable = value => JSON.parse(JSON.stringify(value, (key, v) => (key === 'epoch' ? '<epoch>' : v)));

function record() {
  const { folder, server, calls } = setup();
  try {
    const out = {};
    for (const [name, message] of cases) {
      const before = calls.length;
      const response = server.answer({ token: server.token, ...message });
      out[name] = { response: stable(response), calls: stable(calls.slice(before)) };
    }
    return out;
  } finally { server.close(); fs.rmSync(folder, { recursive: true, force: true }); }
}

test('v1 명령 응답·부수 효과가 녹화와 같다(hermit.ps1 호환)', () => {
  const now = record();
  if (process.env.HERMIT_RECORD_V1 === '1' || !fs.existsSync(fixture)) {
    fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.writeFileSync(fixture, JSON.stringify(now, null, 1) + '\n');
  }
  const saved = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  for (const [name] of cases) assert.deepEqual(now[name], saved[name], name);
});
