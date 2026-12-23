const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../renderer/core/work-name.mjs');

test('F9 옛 저장본: 앱이 붙인 에이전트 접미어만 걷어 내고 두 번 읽어도 같다', async () => {
  const { cleanTaskNames } = await load();
  const tasks = [
    { name: 'csforge · Antigravity · Codex', provider: 'codex', handoffFrom: 'a' },
    { name: 'hermit · Claude 2', provider: 'claude', worktree: { path: 'x' } },
    { name: '환불 재시도 · agy', provider: 'agy', handoffFrom: 'b' },
    { name: '비교 · Codex', provider: 'codex' },                                    // 앱이 만든 이름이라는 근거가 없음
    { name: '내 이름 · Codex', provider: 'codex', handoffFrom: 'c', named: true },  // 직접 지음
    { name: '정리 · Claude', provider: 'codex', handoffFrom: 'd' },                 // 맨 끝이 자기 에이전트가 아님
    { name: 'Codex', provider: 'codex', handoffFrom: 'e' },
    { name: 'demo-api · Claude Code', provider: 'claude', cwd: 'C:\\p\\demo-api' },    // '폴더 · 에이전트'는 옛 앱이 지은 꼴
    { name: 'demo-web · Claude Code', provider: 'claude', cwd: 'C:\\p\\demo-api' }     // 폴더 이름이 아니면 사람이 지었을 수 있다
  ];
  assert.equal(cleanTaskNames(tasks), 4);
  const names = tasks.map(task => task.name);
  assert.deepEqual(names, ['csforge', 'hermit 2', '환불 재시도', '비교 · Codex', '내 이름 · Codex', '정리 · Claude', 'Codex', 'demo-api', 'demo-web · Claude Code']);
  assert.equal(tasks[0].legacyName, 'csforge · Antigravity · Codex');
  assert.equal(cleanTaskNames(JSON.parse(JSON.stringify(tasks))), 0);
});

test('F9 이름: 직접 지은 이름 → 첫 요청 → 에이전트. 다음 요청과 인계 글은 이름을 바꾸지 않는다', async () => {
  const { rowTitle } = await import('../renderer/core/side-model.mjs');
  const label = agent => ({ codex: 'Codex' })[agent] ?? agent;
  const item = { agent: 'codex', project: 'hermit', cwd: 'C:\\p\\hermit', name: 'hermit 2', task: { name: 'hermit 2' } };
  const run = { firstPrompt: '## `환불` 재시도 넣기\n자세히', prompt: { text: '테스트도 돌려 줘' } };
  assert.equal(rowTitle(item, run, label), '환불 재시도 넣기');
  assert.equal(rowTitle(item, { prompt: { text: '옛 기록의 요청' } }, label), '옛 기록의 요청');
  assert.equal(rowTitle(item, { firstPrompt: '[Hermit 인계] a · Claude → Codex' }, label), 'Codex');
  assert.equal(rowTitle({ ...item, task: { name: 'hermit', named: true } }, run, label), 'hermit');
  assert.equal(rowTitle({ ...item, name: '환불', task: { name: '환불' } }, run, label), '환불');
});
