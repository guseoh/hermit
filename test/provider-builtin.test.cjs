// T25 동등성(설계 6단계 §4.1): 내장 claude 채팅이 예전 경로(HERMIT_PROVIDER_BUILTIN=0)와 어댑터 경로에서
// 같은 사건(순서·내용)·같은 비용·같은 취소 결과·같은 소유권 기록을 내는지 가짜 채팅 CLI로 본다(네트워크·비용 없음).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { createChatRunner } = require('../main/chat-runner.cjs');
const { runtime } = require('../main/execution-runtime.cjs');

const fake = path.join(__dirname, 'fixtures', 'fake-chat', 'claude.cmd');
const probe = async () => ({ file: fake });

let serial = 0;
async function runOnce(mode, env, { abortAfter = 0 } = {}) {
  const id = 'eq-' + mode + '-' + (++serial);
  const saved = {};
  const all = { HERMIT_PROVIDER_BUILTIN: mode === 'old' ? '0' : '1', FAKE_CHAT_MS: '30', FAKE_CHAT_PARTS: '4', ...env };
  for (const [k, v] of Object.entries(all)) { saved[k] = process.env[k]; process.env[k] = v; }
  const events = [], states = [];
  const off = runtime.subscribe(e => { if (e.id === id) states.push(e.kind + ':' + e.state); });
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const runner = createChatRunner({ probe, shellExe: 'pwsh', sendEvent: e => {
    events.push(e);
    if (abortAfter && events.filter(x => x.type === 'delta').length === abortAfter) runner.abort(e.chatId);
    if (['done', 'error', 'aborted'].includes(e.type) && !(e.type === 'done' && abortAfter)) finish();
  } });
  try {
    const sent = await runner.send({ chatId: id, provider: 'claude', cwd: os.tmpdir(), prompt: 'hello' });
    assert.equal(sent.ok, true);
    assert.ok(Number.isInteger(sent.pid));
    await done;
    // 끝 사건 뒤 프로세스가 닫히고 소유권이 끝날 때까지(최대 5초) 기다린다.
    for (let i = 0; i < 100 && (runner.activeCount() || runtime.inspect().executions.some(e => e.id === id)); i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(runner.activeCount(), 0);
  } finally {
    off();
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : process.env[k] = v;
  }
  return { events: events.map(({ chatId, ...rest }) => rest), states: [...new Set(states)] };
}

for (const [label, env, opts] of [
  ['정상(비용 포함)', { FAKE_CHAT_COST: '0.0123' }],
  ['도구 사건', { FAKE_CHAT_TOOL: '1' }],
  ['끝 표시 없이 정상 종료', { FAKE_CHAT_NODONE: '1' }],
  ['실패 종료', { FAKE_CHAT_FAIL: '3' }],
  ['취소', { FAKE_CHAT_PARTS: '40' }, { abortAfter: 2 }]
]) {
  test('내장 claude 동등성: ' + label, async () => {
    const old = await runOnce('old', env, opts);
    const neu = await runOnce('new', env, opts);
    if (opts?.abortAfter) {
      // 취소는 끊기는 시점이 프로세스마다 달라 조각 수가 아니라 마지막 사건과 소유권 끝 상태를 비교한다.
      assert.equal(old.events.at(-1).type, 'aborted');
      assert.equal(neu.events.at(-1).type, 'aborted');
    } else assert.deepEqual(neu.events, old.events);
    assert.deepEqual(neu.states, old.states);
  });
}

test('내장 claude: CLI를 찾지 못하면 두 경로 모두 send()가 거절되고 소유권이 남지 않는다', async () => {
  for (const mode of ['0', '1']) {
    process.env.HERMIT_PROVIDER_BUILTIN = mode;
    const runner = createChatRunner({ probe: async () => null, shellExe: 'pwsh', sendEvent: () => assert.fail('사건이 나오면 안 됨') });
    await assert.rejects(runner.send({ chatId: 'missing-' + mode, provider: 'claude', cwd: os.tmpdir(), prompt: 'x' }), /CLI를 찾지 못했습니다/);
    assert.equal(runner.activeCount(), 0);
    assert.ok(!runtime.inspect().executions.some(e => e.id === 'missing-' + mode));
  }
  delete process.env.HERMIT_PROVIDER_BUILTIN;
});
