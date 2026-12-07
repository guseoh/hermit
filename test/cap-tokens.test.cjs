// U6-C: 능력 토큰(main/cap-tokens.cjs)과 상태 파이프 검사. 리드 대화의 토큰은 그 대화가 띄운 스레드 패인만 보고 다룬다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCapTokens, CAP_OPS } = require('../main/cap-tokens.cjs');
const { createRunStore } = require('../main/runs.cjs');
const { createStatusServer } = require('../main/status-pipe.cjs');

const LEAD_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const LEAD_B = 'bbbbbbbb-2222-4222-8222-222222222222';

test('토큰표: 대화마다 한 토큰, 거두기·잊기, 틀린 값 거부', () => {
  const caps = createCapTokens();
  const a = caps.issue(LEAD_A);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(caps.issue(LEAD_A), a, '같은 대화는 같은 토큰');
  assert.notEqual(caps.issue(LEAD_B), a);
  assert.equal(caps.issue('../bad'), null);
  assert.equal(caps.addPane(LEAD_A, 'pane-a', 'pipe-1-abcde'), true);
  assert.equal(caps.addPane(LEAD_A, 'bad pane!'), false);
  const found = caps.lookup(a);
  assert.deepEqual([found.conversationId, [...found.panes], [...found.runIds], [...found.ops]], [LEAD_A, ['pane-a'], ['pipe-1-abcde'], CAP_OPS]);
  assert.equal(caps.lookup('x'.repeat(64)), null);
  assert.equal(caps.lookup(''), null);
  caps.revoke(LEAD_A);
  assert.equal(caps.lookup(a), null, '거둔 토큰은 쓸 수 없다');
  assert.notEqual(caps.issue(LEAD_A), a, '다시 켜면 새 토큰');
  assert.equal(caps.lookup(caps.issue(LEAD_A)).panes.has('pane-a'), true, '패인 기록은 남는다');
  caps.removePane('pane-a');
  assert.equal(caps.lookup(caps.issue(LEAD_A)).panes.size, 0);
  caps.forget(LEAD_A);
  assert.equal(caps.size(), 1);
});

test('상태 파이프: 능력 토큰은 자기 스레드만, 다른 대화의 스레드는 cap-denied, 앱 토큰 길은 그대로', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-cap-'));
  const terms = [
    { id: 'pane-a', name: 'thread-a', project: 'p', agent: 'Claude', state: 'working' },
    { id: 'pane-b', name: 'thread-b', project: 'p', agent: 'Codex', state: 'done' },
    { id: 'pane-x', name: 'mine', project: 'p', agent: 'shell', state: 'idle' }
  ];
  const inputs = [];
  const caps = createCapTokens();
  const tokenA = caps.issue(LEAD_A);
  const tokenB = caps.issue(LEAD_B);
  caps.addPane(LEAD_A, 'pane-a');
  caps.addPane(LEAD_B, 'pane-b');
  const server = createStatusServer({
    folder, runs: createRunStore({}), caps,
    snapshot: () => ({ terminals: terms, pipelines: [{ id: 'pipe-x' }] }),
    control: {
      enabled: () => false, // 전역 제어는 꺼져 있어도 능력 토큰은 자기 스레드를 다룬다.
      isPane: id => terms.some(t => t.id === id), isAgentPane: () => true, agentsAllowed: () => false,
      paneRule: id => (id === 'pane-a' && inputs.denyA ? 'deny' : null),
      input: (id, text) => inputs.push([id, text]), tail: id => 'tail of ' + id, close: () => {}
    }
  });
  try {
    const status = server.answer({ cap: tokenA, op: 'status' });
    assert.deepEqual([status.ok, status.terminals.map(t => t.id), status.pipelines, status.scope], [true, ['pane-a'], [], 'cap'], '자기 스레드만 보인다');
    assert.deepEqual(server.answer({ cap: tokenA, op: 'tail', pane: 'pane-a' }), { ok: true, pane: 'pane-a', text: 'tail of pane-a' });
    assert.equal(server.answer({ cap: tokenA, op: 'prompt', target: 'thread-a', text: 'hi', submit: false }).ok, true, '이름으로도');
    assert.deepEqual(inputs.at(-1), ['pane-a', '\x1b[200~hi\x1b[201~']);
    assert.deepEqual(server.answer({ cap: tokenA, op: 'prompt', pane: 'pane-b', text: 'x' }), { ok: false, error: 'cap-denied' }, '다른 대화의 스레드');
    assert.deepEqual(server.answer({ cap: tokenA, op: 'send-keys', target: 'mine', keys: 'enter' }), { ok: false, error: 'cap-denied' }, '앱의 다른 터미널');
    assert.deepEqual(server.answer({ cap: tokenA, op: 'tail', pane: 'nope' }), { ok: false, error: 'unknown-pane' });
    assert.equal(server.answer({ cap: tokenB, op: 'tail', pane: 'pane-b' }).ok, true);
    for (const op of ['close', 'input', 'rename', 'focus', 'pipeline', 'spaces', 'run-start', 'agent-start']) {
      assert.equal(server.answer({ cap: tokenA, op, pane: 'pane-a', text: 'x' }).error, 'cap-denied', op);
    }
    assert.deepEqual(server.answer({ cap: 'f'.repeat(64), op: 'status' }), { ok: false, error: 'cap-unknown' });
    assert.deepEqual(server.answer({ cap: '', token: server.token, op: 'status' }), { ok: false, error: 'cap-unknown' }, 'cap이 있으면 앱 토큰보다 먼저');
    inputs.denyA = true;
    assert.equal(server.answer({ cap: tokenA, op: 'tail', pane: 'pane-a' }).error, 'pane-denied', '터미널 차단 규칙은 지킨다');
    // wait: 자기 스레드만 대상으로.
    assert.equal(server.answer({ cap: tokenA, op: 'wait', target: 'thread-a', until: ['working'] }).ok, true);
    assert.equal(server.answer({ cap: tokenA, op: 'wait', target: 'thread-b', until: ['done'] }).ok, false);
    // 앱 토큰 길: 전역 제어가 꺼져 있으면 그대로 거절.
    assert.equal(server.answer({ token: server.token, op: 'status' }).terminals.length, 3);
    assert.equal(server.answer({ token: server.token, op: 'tail', pane: 'pane-a' }).error, 'control-disabled');
    caps.revoke(LEAD_A);
    assert.equal(server.answer({ cap: tokenA, op: 'status' }).error, 'cap-unknown', '거둔 뒤에는 거부');
  } finally {
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
