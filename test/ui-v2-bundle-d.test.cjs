// v2 묶음 D: 상태 신호·실행 흐름·경쟁 실행 계약.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('D1: 화면 신호는 끊김과 백그라운드 작업 수를 마지막 줄에서만 읽는다', async () => {
  const { detectScreenSignals } = await import('../renderer/core/agent-detector.mjs');
  assert.deepEqual(detectScreenSignals(['> 고쳐 줘', '  ⎿  Interrupted · What should Claude do instead?', '', '> ']), { interrupted: true, background: 0, busy: false });
  assert.deepEqual(detectScreenSignals(['■ Conversation interrupted - tell the model what to do differently']), { interrupted: true, background: 0, busy: false });
  assert.deepEqual(detectScreenSignals(['> ', '  ⏵⏵ accept edits on · 2 background tasks']), { interrupted: false, background: 2, busy: false });
  assert.deepEqual(detectScreenSignals(['> ', '  1 shell running']), { interrupted: false, background: 1, busy: false });
  // 인용된 줄과 오래된 줄은 근거가 아니다.
  assert.deepEqual(detectScreenSignals(['> Interrupted by user 라고 나오면 어떻게 해?']), { interrupted: false, background: 0, busy: false });
  const old = ['  ⎿  Interrupted', ...Array.from({ length: 10 }, (_, i) => 'line ' + i)];
  assert.equal(detectScreenSignals(old).interrupted, false);
});

test('D1: 분류는 정렬 상태를 지키고 글자만 바꾼다(백그라운드가 끊김보다 앞)', async () => {
  const { classify } = await import('../renderer/core/terminal-model.mjs');
  assert.deepEqual(classify({ agent: 'claude', interrupted: true }), { state: 'idle', text: '중단됨', since: null, timeKind: 'activity', signal: 'interrupted' });
  const bg = classify({ agent: 'claude', interrupted: true, backgroundTasks: 3 });
  assert.equal(bg.state, 'idle');
  assert.equal(bg.signal, 'bgwait');
  assert.equal(bg.text, '백그라운드 작업 3');
  // 확인하지 않은 완료에도 함께 적는다. 상태와 정렬은 그대로다.
  const done = classify({ agent: 'claude', tui: 'done', unseen: true, backgroundTasks: 2 });
  assert.deepEqual([done.state, done.signal, done.text], ['done', 'bgwait', '완료 · 백그라운드 작업 2']);
  assert.equal(classify({ agent: 'claude', tui: 'done', unseen: true, interrupted: true }).text, '완료');
  assert.equal(classify({ agent: 'claude', exited: true, exitCode: 0, backgroundTasks: 2 }).signal, undefined);
  // 작업 중·대기·실패·셸에는 붙지 않는다.
  assert.equal(classify({ agent: 'claude', tui: 'working', interrupted: true }).signal, undefined);
  assert.equal(classify({ agent: 'claude', tui: 'waiting', backgroundTasks: 1 }).signal, undefined);
  assert.equal(classify({ agent: 'shell', interrupted: true }).signal, undefined);
  assert.equal(classify({ agent: 'codex', exited: true, exitCode: 0, interrupted: true }).signal, undefined);
});

test('D1: paneItem이 화면 신호를 넘기고 감지기는 변경 때 목록을 다시 그린다', () => {
  const ws = require('./workspace-source.cjs').source();
  assert.match(ws, /interrupted: Boolean\(pane\.screenInterrupted\),/);
  assert.match(ws, /backgroundTasks: pane\.screenBackground \?\? 0,/);
  const det = read('renderer/core/agent-detector.mjs');
  assert.match(det, /if \(paneChanged \|\| signalChanged\)/);
  assert.match(det, /committed\.state !== 'working' && committed\.state !== 'waiting'/);
});

test('D2: 파이프라인 단계는 선형 DAG로, 병렬 단계는 갈래(fork)와 합류(join)로 바뀐다', async () => {
  const { stepsToGraph, graphOf, graphProgress, liveRun, progressLine } = await import('../renderer/core/task-graph.mjs');
  const run = { id: 'p1', goal: '로그인 고치기', status: 'running', updatedAt: 2, steps: [
    { id: 'design', title: '설계', kind: 'agent', provider: 'agy', status: 'completed' },
    { id: 'par', title: '병렬 구현', kind: 'parallel', status: 'running', lanes: [{ provider: 'claude', status: 'done' }, { provider: 'codex', status: 'running' }] },
    { id: 'review', title: '리뷰', kind: 'agent', provider: 'codex', status: 'pending' },
    { id: 'verify', title: '검증', kind: 'verify', status: 'pending' }
  ] };
  const g = stepsToGraph(run);
  assert.deepEqual(g.order, ['design', 'par:claude', 'par:codex', 'review', 'verify']);
  assert.deepEqual(g.nodes.map(n => n.dependsOn), [[], ['design'], ['design'], ['par:claude', 'par:codex'], ['review']]);
  assert.deepEqual(g.nodes.map(n => n.status), ['done', 'done', 'running', 'pending', 'pending']);
  assert.equal(g.nodes.at(-1).kind, 'verify');
  // 도는 검증은 '검사 중', 고르는 중(choosing)은 막힘으로.
  assert.equal(stepsToGraph({ steps: [{ id: 'v', kind: 'verify', status: 'running' }] }).nodes[0].status, 'verifying');
  assert.equal(stepsToGraph({ steps: [{ id: 'c', kind: 'agent', status: 'choosing' }] }).nodes[0].status, 'blocked');
  // DAG 실행은 그대로 둔다.
  const dag = { nodes: [{ id: 'a', status: 'done' }], status: 'completed' };
  assert.equal(graphOf(dag), dag);
  const p = graphProgress(run);
  assert.equal(p.label, '2/5');
  assert.equal(p.activeTitle, '병렬 구현 · codex');
  assert.equal(progressLine(run), '[2/5] 병렬 구현 · codex');
  assert.equal(liveRun([{ status: 'completed', updatedAt: 9 }, run, { status: 'awaiting_gate', updatedAt: 1 }]), run);
  assert.equal(liveRun([{ status: 'failed' }]), null);
  // 노드 한도를 넘으면 자르고 표시한다.
  const many = stepsToGraph({ steps: Array.from({ length: 14 }, (_, i) => ({ id: 's' + i, kind: 'agent', status: 'pending' })) });
  assert.equal(many.nodes.length, 12);
  assert.equal(many.truncated, true);
});

test('D2·D3: 실행 지도는 파이프라인에도 열리고, 진행 배지는 실행 탭 개수 자리에, 채팅 요약은 실행 탭을 연다', () => {
  const review = read('renderer/views/review-execution.mjs');
  assert.match(review, /showExecutionMap\(graphOf\(run\)\)/);
  assert.doesNotMatch(review, /if \(run\.nodes\) buttons\.append\(action\('실행 지도'/);
  const rail = read('renderer/views/dock-rail.mjs');
  assert.match(rail, /id: 'execution'[^}]*countId: 'review-execution-count', badgeKind: 'progress'/);
  assert.match(rail, /'review-execution-count', 'review-results-count'/);
  const progress = read('renderer/views/run-progress.mjs');
  assert.match(progress, /hermit-dag-change/);
  assert.match(progress, /hermit-pipeline-change/);
  assert.match(read('renderer/entries/shell.mjs'), /\.\.\/views\/run-progress\.mjs/);
  assert.match(read('renderer/views/chat-tab-view.mjs'), /openReview\('execution'\)/);
});

test('D4: 경쟁 실행 진입점, 합치기 전 체크포인트, 안 고른 worktree 정리', () => {
  assert.match(read('palette.js'), /경쟁 실행 \(Claude vs Codex\)…'[^\n]*presetId: 'parallel-compare-verify'/);
  assert.match(require('./workspace-source.cjs').source(), /\['경쟁 실행 \(Claude vs Codex\)…', \(\) => window\.openOrchestration\?\.\(\{ compose: true, cwd: folder, presetId: 'parallel-compare-verify' \}\)\]/);
  const compare = read('renderer/views/compare.mjs');
  const checkpointAt = compare.indexOf('await api.checkpointCreate(targetCwd, checkpointKey');
  assert.match(compare, /const checkpointKey = \/\^\[0-9a-f\]\{8\}/, '체크포인트 ID는 UUID');
  const mergeAt = compare.indexOf('await api.compareMergeFiles(targetCwd, picked)');
  assert.ok(checkpointAt > 0 && checkpointAt < mergeAt, '체크포인트를 합치기보다 먼저 남긴다');
  assert.match(compare, /'그래도 합치기', danger: true/);
  assert.match(compare, /item\.worktree && !used\.has\(item\.cwd\) && item\.cwd !== targetCwd/);
  assert.match(compare, /for \(const item of unchosen\) await requestCloseTask\(item\)/);
  assert.match(read('renderer/agents/orchestrator.mjs'), /id: 'parallel-compare-verify'/);
});

test('D5: 세대 CSS 파일은 없고, 채팅 컴포저 포커스는 강조색, 보조 기능은 팔레트에서 찾는다', () => {
  // 지난 세대를 통째로 덮어쓰던 파일은 영역 파일로 흩었다. 이름에 버전·회차가 붙은 CSS를 다시 만들지 않는다.
  assert.deepEqual(fs.readdirSync(path.join(__dirname, '../renderer/styles')).filter(name => /round\d|v\d/.test(name)), []);
  assert.match(read('docs/STYLEGUIDE.md'), /\*\*세대 파일을 만들지 않는다\.\*\*/);
  const chat = read('renderer/styles/chat-tab.css');
  assert.doesNotMatch(chat, /composer-textarea:focus-visible\):before \{ border-color:var\(--agent-working\)/, '포커스 테두리는 작업 중 파랑이 아니라 강조색');
  assert.match(chat, /composer-textarea:focus-visible\):before \{ border-color:var\(--accent-line\)/);
  assert.match(read('renderer/styles/chat-tab.css'), /\.chat-recent-row \{/);
  const palette = read('palette.js');
  for (const label of ['GitHub 이슈 목록', 'Git 활동 히트맵', '감지한 포트를 웹 미리보기로 열기']) assert.ok(palette.includes(label), label);
});
