// v2 묶음 C: 채팅 빈 화면·컴포저·명령 블록·런치패드·사이드바 계약.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('C1: 채팅 빈 화면은 2×2 시작 카드와 최근 대화 3개를 바로 보인다', () => {
  const src = read('renderer/views/chat-tab-view.mjs') + read('renderer/views/chat-turn-view.mjs');
  assert.match(src, /chat-starter-card/);
  assert.match(src, /다른 에이전트로 이어받기/);
  assert.match(src, /it\.id !== chatId\)\.slice\(0, 3\)/);
  assert.doesNotMatch(src, /chat-resume/, '최근 대화는 메뉴 단추가 아니라 목록으로 바로 보인다');
  const css = read('renderer/styles/chat-tab.css');
  assert.match(css, /\.chat-empty \.chat-starters \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(read('renderer/styles/chat-tab.css'), /\.chat-empty \{[^}]*max-width: 660px/);
});

test('C1: 마지막 답에만 변경 보기·인계를 둔다', () => {
  const src = read('renderer/views/chat-tab-view.mjs') + read('renderer/views/chat-turn-view.mjs');
  assert.match(src, /turn === view\.turns\.at\(-1\) && turn\.status === 'done' && !view\.leadState/);
  assert.match(src, /openReview\('changes'\)/);
  assert.match(src, /\|\$\{turn === view\.turns\.at\(-1\)\}`/, '하단 바 서명에 마지막 턴 여부가 들어가 앞 턴이 다시 그려진다');
});

test('C1: worktree는 체크 상자가 아니라 [로컬 | Worktree] 두 칸 선택', () => {
  const src = read('renderer/views/composer-bar.mjs');
  assert.match(src, /segmented composer-loc-mode loc-worktree/);
  assert.doesNotMatch(src, /☐|☑/);
  assert.match(src, /option\.setAttribute\('aria-pressed', String\(on\)\)/);
  const css = read('renderer/styles/composer-bar.css');
  assert.match(css, /\.chat-composer:has\(\.composer-loc-mode\[data-active="true"\]\) \.composer-bar::before/);
});

test('C1: 위치 줄은 입력 카드 안에 있고 전송 단추는 확정 색', () => {
  const css = read('renderer/styles/workspace.css');
  assert.match(css, /0 6px 20px rgba\(0, 0, 0, 0\.28\);\r?\n  inset: 0;/);
  assert.match(css, /border-radius: 50%;\r?\n  background: var\(--primary\);\r?\n  color: var\(--primary-foreground\);/);
});

test('C2: 여백 선 범위는 화면에 보이는 부분만, 다음 블록 앞에서 끊는다', async () => {
  const { visibleSpans, blockStatus } = await import('../renderer/views/command-gutter.mjs');
  const record = ok => ({ ok });
  const blocks = [
    { start: 0, end: 3, record: record(true) },
    { start: 3, end: 5, record: record(false) },
    { start: 5, end: null }
  ];
  const spans = visibleSpans(blocks, { viewportY: 0, rows: 24, cursorLine: 9 });
  assert.deepEqual(spans.map(s => [s.row, s.rows]), [[0, 3], [3, 2], [5, 5]]);
  // 시작이 화면 위로 나간 긴 블록도 보이는 부분만큼 남는다.
  const long = visibleSpans([{ start: 10, end: 200, record: record(true) }], { viewportY: 50, rows: 30, cursorLine: 200 });
  assert.deepEqual(long.map(s => [s.row, s.rows, s.clippedTop]), [[0, 30, true]]);
  assert.deepEqual(visibleSpans([{ start: 10, end: 20, record: record(true) }], { viewportY: 40, rows: 30, cursorLine: 90 }), []);
  assert.deepEqual(blocks.map(blockStatus), ['ok', 'failed', 'running']);
});

test('C2: renderer.js는 패인마다 여백 선을 붙이고, 스타일은 상태색만 쓴다', () => {
  assert.match(read('renderer.js'), /attachCommandSticky\(pane\);\r?\n  window\.hermitCommandGutter\?\.attach\(pane\);/);
  assert.match(read('renderer/entries/shell.mjs'), /\.\.\/views\/command-gutter\.mjs/);
  const css = read('renderer/styles/ricing.css');
  const from = css.indexOf('/* v2 C2');
  const block = css.slice(from, css.indexOf('@media (prefers-reduced-motion', from));
  assert.match(block, /\[data-status="failed"\]::before \{ background: var\(--state-failed\)/);
  assert.match(block, /\[data-status="running"\]::before \{ background: var\(--state-working\)/);
  assert.doesNotMatch(block, /#[0-9a-f]{3,6}\b/i);
});

test('C3: 런치패드는 최근 작업 카드 4개와 아이콘 CLI 칩(agy 포함)을 보인다', () => {
  const src = read('renderer/views/welcome-tui.mjs');
  assert.match(src, /function renderRecentWork\(area\)/);
  assert.match(src, /\.slice\(0, 4\)/);
  assert.match(src, /openTaskSession\(task, \{ area \}\)/);
  assert.match(src, /setPanelIcon\?\.\(icon, ok \? 'check' : 'alert'\)/);
  assert.match(src, /chip\('agy'/);
  assert.doesNotMatch(src, /'✓ ' : '! '/);
  const css = read('renderer/styles/top-bar.css');
  const block = css.slice(css.indexOf('/* v2 C3'));
  assert.match(block, /\.welcome-recent-card \{/);
  assert.doesNotMatch(block.slice(0, block.indexOf('/* Mission')), /#[0-9a-f]{3,6}\b|gradient/i);
});

test('C4: 유휴 셸 정리는 보이는 탭·에이전트·실행 중·미확인 결과·작업 세션을 빼고 고른다', async () => {
  const { idleShellTabs, isUnder } = await import('../renderer/views/sidebar-cleanup.mjs');
  const shell = (extra = {}) => ({ launcher: 'shell', cwd: 'C:\\work\\app', ...extra });
  const tab = (name, panes, extra = {}) => ({ name, panes, ...extra });
  const list = [
    tab('idle', [shell()]),
    tab('sub', [shell({ promptDirectory: 'C:/work/app/src' })]),
    tab('visible', [shell()], { visibleNow: true }),
    tab('agent', [shell({ agentState: 'started' })]),
    tab('claude', [{ launcher: 'claude', cwd: 'C:\\work\\app' }]),
    tab('running', [shell({ commandRunning: { text: 'npm test' } })]),
    tab('unseen', [shell({ lastResult: { ok: false, seen: false } })]),
    tab('task', [shell()], { task: { id: 't' } }),
    tab('other', [shell({ cwd: 'C:\\work\\apple' })]),
    tab('exited-agent', [{ launcher: 'codex', exited: true, cwd: 'C:\\work\\app' }])
  ];
  const picked = idleShellTabs(list, 'c:/work/app/', { visible: t => Boolean(t.visibleNow) }).map(t => t.name);
  assert.deepEqual(picked, ['idle', 'sub', 'exited-agent']);
  assert.equal(isUnder('C:\\work\\apple', 'C:\\work\\app'), false);
});

test('C4: 프로젝트 머리줄에 worktree 단추, 메뉴에 유휴 셸 닫기를 둔다', () => {
  const head = read('renderer/views/sidebar-project-head.mjs');
  assert.match(head, /space-group-worktree/);
  assert.match(head, /head\.append\(wt, spawn, more\)/);
  const ws = require('./workspace-source.cjs').source();
  // 머리의 동작은 바깥 함수가 만들고(닫은 터미널을 붙들지 않게), 그룹의 폴더를 값으로 넘겨받는다.
  assert.match(ws, /onWorktree: \(\) => openLaunchDialog\(workAreaFor\(\), folder, \{ worktree: true \}\)/);
  assert.match(ws, /\.\.\.spaceHeadActions\(\{ metaKey, folder: group\.folder, project: group\.project, isEmpty \}\)/);
  assert.match(ws, /유휴 셸 닫기 \(/);
  assert.match(read('renderer/entries/boot.mjs'), /\.\.\/views\/sidebar-cleanup\.mjs/);
  assert.match(read('renderer/styles/terminal-list.css'), /\.space-group-worktree \{ right: 48px; \}/);
});
