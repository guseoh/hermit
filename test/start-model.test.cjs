// 새 작업·새 탭 창의 규칙(재설계 6.9, U17~U21).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer/core/start-model.mjs')).href);
const shell = (id, name, extra = {}) => ({ id, name, launcher: 'shell', agent: false, available: true, ...extra });
const profiles = [shell('cmd', '명령 프롬프트'), shell('powershell', 'Windows PowerShell'), shell('git-bash', 'Git Bash'), shell('gone', '없는 셸', { available: false }), shell('claude', 'Claude', { agent: true })];
const ids = result => result.groups.map(group => [group.id, group.items.map(item => item.id)]);

test('한도: 더 적게 남은 기간을 이름과 함께 적고, 0%와 모름과 오래된 값을 나눈다', async () => {
  const { remainingInfo } = await load(), now = Date.UTC(2026, 0, 2);
  const entry = (session, weekly, age = 0) => ({ session: { usedPercent: session }, weekly: { usedPercent: weekly }, updatedAt: now - age });
  assert.deepEqual(remainingInfo(entry(20, 70), null, now), { text: '주간 30% 남음', left: 30, stale: false, detail: '5시간 80% 남음, 주간 30% 남음' });
  assert.equal(remainingInfo(entry(100, 10), null, now).text, '5시간 0% 남음');
  assert.deepEqual([remainingInfo(null, null, now).left, remainingInfo(null, null, now).text], [null, '한도 확인 불가']);
  assert.equal(remainingInfo(entry(1, 1, 16 * 60000), null, now).stale, true);
  assert.equal(remainingInfo({ session: { usedPercent: 5 } }, null, now).stale, true, '갱신 시각을 모르면 새 값이라 하지 않는다');
  assert.equal(remainingInfo(null, { at: now - 1000 }, now).left, 0);
});

test('목록: 새 작업에는 워크플로, 새 탭에는 도구. 기본 셸이 먼저이고 Ctrl+T는 그 행에만', async () => {
  const { startGroups } = await load();
  const task = startGroups({ surface: 'task', profiles, defaultShell: 'powershell', flows: [{ id: 'flow:review', name: '구현 후 독립 리뷰' }], templates: [{ id: 't1', name: '환불 점검' }] });
  assert.deepEqual(ids(task), [['agents', ['agent:claude', 'agent:codex', 'agent:agy']], ['shells', ['shell:powershell', 'shell:cmd']], ['flows', ['flow:review', 'template:t1', 'todo']]]);
  assert.equal(task.hiddenShells, 1);
  const keys = task.groups[1].items.map(item => item.keys);
  assert.deepEqual(keys, ['Ctrl+T', '']);
  const tab = startGroups({ surface: 'tab', profiles, defaultShell: 'cmd', recentShells: ['git-bash'], remote: true });
  assert.deepEqual(ids(tab).map(([id]) => id), ['agents', 'shells', 'tools', 'remote']);
  assert.deepEqual(ids(tab)[1][1], ['shell:cmd', 'shell:git-bash']);
  assert.equal(startGroups({ profiles, allShells: true }).hiddenShells, 0);
  assert.ok(!JSON.stringify(startGroups({ profiles, allShells: true })).includes('없는 셸'));
});

test('검색: 숨긴 셸과 템플릿도 찾고, 없으면 빈 목록이다', async () => {
  const { startGroups } = await load();
  const find = query => ids(startGroups({ profiles, defaultShell: 'powershell', templates: [{ id: 't1', name: '환불 점검' }], query })).flatMap(([, list]) => list);
  assert.deepEqual(find('git'), ['shell:git-bash']);
  assert.deepEqual(find('환불'), ['template:t1']);
  assert.deepEqual(find('셸 명령'), ['shell:cmd']);
  assert.deepEqual(find('zzz'), []);
  // 노트는 한 가지다. 옛 이름(스크래치·메모)으로 찾아도 같은 '노트'가 나온다.
  const tools = query => startGroups({ surface: 'tab', profiles, query }).groups.find(group => group.id === 'tools')?.items.map(item => item.name) ?? [];
  assert.deepEqual(tools('').filter(name => name.includes('노트')), ['노트', '노트 파일 열기']);
  assert.ok(tools('스크래치 메모').includes('노트'));
});

test('마지막 단추는 실제로 일어날 일을 말한다', async () => {
  const { primaryLabel } = await load();
  const codex = { kind: 'agent', name: 'Codex' };
  assert.equal(primaryLabel(codex), 'Codex로 시작');
  assert.equal(primaryLabel(codex, { view: 'chat', worktree: true }), 'Codex 채팅 열기');
  assert.equal(primaryLabel(codex, { worktree: true }), '새 worktree에서 Codex로 시작');
  assert.equal(primaryLabel({ kind: 'agent', name: 'Antigravity' }), 'Antigravity로 시작');
  assert.equal(primaryLabel({ kind: 'shell' }), '셸 열기');
  assert.equal(primaryLabel({ kind: 'flow' }), '계획 검토');
  assert.equal(primaryLabel({ kind: 'tool', name: '노트' }), '노트 열기');
  assert.equal(primaryLabel(null), '시작');
});

test('워크플로 요약: 단계 수·담당·검사·승인, 검사 명령이 없으면 없다고 적는다', async () => {
  const { flowSummary } = await load();
  const preset = { steps: [{ kind: 'agent', provider: 'claude' }, { kind: 'agent', provider: 'codex', gate: true }, { kind: 'verify' }] };
  assert.equal(flowSummary(preset), '3단계 · claude·codex · 검사 1번 · 승인 1번');
  assert.match(flowSummary(preset, { checks: false }), /검사 명령 없음/);
  assert.match(flowSummary({ steps: [{ kind: 'agent', provider: 'claude' }] }), /검사 없음/);
  assert.equal(flowSummary(null), '');
});

test('방향키는 보이는 항목을 돌고, 저장값은 아는 것만 받는다', async () => {
  const { moveChoice, normalizeStartPrefs } = await load();
  const groups = [{ items: [{ id: 'a' }, { id: 'b' }] }, { items: [{ id: 'c' }] }];
  assert.deepEqual([moveChoice(groups, 'c', 1), moveChoice(groups, 'a', -1), moveChoice(groups, 'x', 1), moveChoice([], 'a', 1)], ['a', 'c', 'a', null]);
  assert.deepEqual(normalizeStartPrefs({ agent: 'rm', view: 'x', shells: ['a', 1, 'b', 'c', 'd'] }), { agent: 'claude', view: 'terminal', taskView: 'chat', shells: ['a', 'b', 'c'] });
  const once = normalizeStartPrefs({ agent: 'codex', view: 'chat' });
  assert.deepEqual(normalizeStartPrefs(once), once);
  // 새 작업은 채팅이 기본이다. 예전에 저장된 view는 고른 것이 아니라 시작할 때마다 적힌 값이라 새 작업에 쓰지 않는다.
  assert.equal(normalizeStartPrefs(null).taskView, 'chat');
  assert.deepEqual([normalizeStartPrefs({ view: 'terminal' }).taskView, normalizeStartPrefs({ view: 'terminal' }).view], ['chat', 'terminal']);
  assert.equal(normalizeStartPrefs({ taskView: 'terminal' }).taskView, 'terminal', '터미널로 시작했으면 기억한다');
});
