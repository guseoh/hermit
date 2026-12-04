const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'terminal-model.mjs')).href);

test('상태: 에이전트 훅 신호가 프로세스·결과보다 앞서고, 본 완료는 유휴가 된다', async () => {
  const { classify } = await load();
  assert.equal(classify({ agent: 'claude', tui: 'waiting' }).state, 'waiting');
  assert.equal(classify({ agent: 'claude', tui: 'working' }).state, 'working');
  assert.equal(classify({ agent: 'claude', tui: 'done', unseen: true }).state, 'done');
  assert.equal(classify({ agent: 'claude', tui: 'done', unseen: false }).state, 'idle');
  assert.equal(classify({ agent: 'agy', runStatus: 'running' }).state, 'running');
  assert.equal(classify({ agent: 'agy', runStatus: 'running' }).text, 'CLI 실행 중');
  assert.deepEqual(classify({ agent: 'codex', exited: true, exitCode: 2 }), { state: 'failed', text: '종료 코드 2', since: null, timeKind: 'activity' });
  assert.equal(classify({ agent: 'codex', exited: true, exitCode: 0 }).text, '종료됨');
});

test('셸: 도는 명령은 실행 중, 보지 않은 실패는 실패, 오래 걸린 성공만 완료(안 봄)', async () => {
  const { classify } = await load();
  assert.deepEqual(classify({ agent: 'shell', commandRunning: { text: 'npm run dev', at: 5 } }), { state: 'running', text: 'npm run dev', since: 5, timeKind: 'elapsed' });
  assert.deepEqual(classify({ agent: 'shell', lastResult: { ok: false, at: 9, seen: false, command: 'npm test' } }).text, '명령 실패 · npm test');
  assert.equal(classify({ agent: 'shell', lastResult: { ok: false, at: 9, seen: true } }).state, 'idle');
  assert.equal(classify({ agent: 'shell', lastResult: { ok: true, at: 9, seen: false, duration: 500 } }).state, 'idle');
  assert.equal(classify({ agent: 'shell', lastResult: { ok: true, at: 9, seen: false, duration: 12000, command: 'npm ci' } }).text, '완료 · npm ci');
  // 다음 명령이 돌기 시작하면 지난 결과보다 그것이 앞선다.
  assert.equal(classify({ agent: 'shell', commandRunning: { text: 'x', at: 1 }, lastResult: { ok: false, seen: false } }).state, 'running');
  assert.equal(classify({ agent: 'shell' }).text, '유휴');
});

test('정렬: 입력 대기 → 실패 → 완료 → 작업 중 → 실행 중 → 유휴, 같은 상태는 최근 신호 순', async () => {
  const { sortTerminals } = await load();
  const items = [
    { id: 'idle', state: 'idle', signalAt: 99 },
    { id: 'run', state: 'running', signalAt: 1 },
    { id: 'work-old', state: 'working', signalAt: 1 },
    { id: 'work-new', state: 'working', signalAt: 5 },
    { id: 'done', state: 'done' },
    { id: 'fail', state: 'failed' },
    { id: 'wait', state: 'waiting' }
  ];
  assert.deepEqual(sortTerminals(items).map(item => item.id), ['wait', 'fail', 'done', 'work-new', 'work-old', 'run', 'idle']);
});

test('포커스 중 순서 고정: 이전 순서를 지키고 새 줄은 끝에', async () => {
  const { keepOrder } = await load();
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(keepOrder(items, ['c', 'x', 'a']).map(item => item.id), ['c', 'a', 'b']);
  assert.deepEqual(keepOrder(items, null).map(item => item.id), ['a', 'b', 'c']);
});

test('둘째 줄과 구별 이름: 같은 프로젝트·에이전트가 둘이면 이름(없으면 위치)을 붙이고, 브랜치가 프로젝트 이름과 같으면 뺀다', async () => {
  const { distinguish, secondLine } = await load();
  const rows = distinguish([
    { project: 'csforge', agent: 'claude', name: '로그인 수정' },
    { project: 'csforge', agent: 'claude', name: '', location: '패널 2' },
    { project: 'csforge', agent: 'shell', name: 'x' },
    { project: 'p', agent: 'shell', name: 'p', location: '패널 1' },
    { project: 'p', agent: 'shell', name: 'q' }
  ]);
  // 쓸 만한 이름이 없으면(빈 이름·프로젝트와 같은 이름) 위치로 구별한다.
  assert.deepEqual(rows.map(row => row.suffix), ['로그인 수정', '패널 2', '', '패널 1', 'q']);
  assert.equal(secondLine({ project: 'csforge', branch: 'dev', location: '패널 2' }), 'csforge · dev · 패널 2');
  assert.equal(secondLine({ project: 'csforge', branch: 'csforge', location: '스크래치' }), 'csforge · 스크래치');
});

test('프로젝트 요약과 짧은 시간', async () => {
  const { projectSummary, shortAge } = await load();
  assert.deepEqual(projectSummary([{ project: 'a', state: 'waiting' }, { project: 'a', state: 'idle' }, { project: 'b', state: 'working' }]),
    [{ project: 'a', folder: '', total: 2, counts: { waiting: 1 } }, { project: 'b', folder: '', total: 1, counts: { working: 1 } }]);
  assert.deepEqual([shortAge(0, 30000), shortAge(0, 5 * 60000), shortAge(0, 3 * 3600000)], ['방금', '5m', '3h']);
});
