// 다음 단계는 앞 단계의 결과 기록을 받은 뒤에 시작한다. 결과를 읽는 일이 늦어도 빈 결과로 시작하지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');

test('앞 단계의 결과를 읽는 중이면 다음 단계의 시작이 기다린다', async t => {
  const kept = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
  t.after(() => Object.assign(globalThis, kept));
  const prompts = {}, pause = ms => new Promise(done => setTimeout(done, ms));
  let answer, reading = false;
  globalThis.document = new EventTarget();
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.window = {
    report: error => { throw error; }, toast() {}, findTaskById: id => ({ id }),
    createPipelineTaskSession: async spec => { const id = spec.worktreeInfo.branch; prompts[id] = spec.prompt; return { task: { id } }; },
    workbench: {
      dagRunStart: async () => ({ baseSha: 'a'.repeat(40), baseBranch: 'main' }),
      dagNodePrepare: async ({ nodeId }) => ({ branch: nodeId, path: 'C:\\w\\' + nodeId, startSha: 'b'.repeat(40) }),
      dagNodeCheck: async () => ({ headSha: 'c'.repeat(40), commits: 1, dirty: false, changed: ['a/x.js'] }),
      handoffContext: () => { reading = true; return new Promise(done => { answer = done; }); }
    }
  };
  await import('../renderer/agents/dag-runner.mjs');
  const until = async (ok, what) => { for (let i = 0; i < 200; i++) { if (ok()) return; await pause(5); } assert.fail(what); };
  const step = (id, dependsOn = []) => ({ id, title: id, instruction: id, role: 'build', provider: 'claude', scope: { write: ['a/**'] }, dependsOn });
  const run = await window.hermitDag.startDagRun({ plan: { goal: '순서', nodes: [step('a'), step('b', ['a'])] }, cwd: 'C:\\repo', integrate: false });
  await until(() => run.nodes[0].taskId, 'a 시작');
  document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task: { id: run.nodes[0].taskId }, state: 'done' } }));
  await until(() => reading, 'a 결과 읽기');
  await pause(60);
  assert.equal(run.nodes[0].status, 'done');
  assert.equal(prompts.b, undefined, '결과가 오기 전에는 시작하지 않는다');
  answer({ lastAssistantSummary: '### 남은 일\n- add.js:1 — 뺄셈을 한다' });
  await until(() => prompts.b, 'b 시작');
  assert.match(prompts.b, /add\.js:1 — 뺄셈을 한다/);
});
