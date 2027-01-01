// 새 왼쪽 패널·패널 머리·옆 패널 맞춤의 셈(P2, 설계 H-2·H-3·H-12).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = rel => import(pathToFileURL(path.join(__dirname, '..', rel)).href);
const MIN = 60000, HOUR = 60 * MIN;

test('작업 띠: 최근 한 시간을 일함·기다림·끝남·쉼으로 나눈다', async () => {
  const { laneSegments, lanePercents, laneText } = await load('renderer/core/side-model.mjs');
  const now = 10 * HOUR;
  const run = {
    turns: [{ turnId: 'a', startedAt: now - 50 * MIN, endedAt: now - 30 * MIN, status: 'done' }],
    turn: { turnId: 'b', startedAt: now - 10 * MIN, endedAt: null, status: 'waiting' },
    waits: [{ from: now - 4 * MIN, to: null, kind: 'approval' }]
  };
  const segments = laneSegments(run, now);
  assert.deepEqual(segments.map(segment => segment.kind), ['idle', 'work', 'done', 'idle', 'work', 'wait']);
  assert.equal(segments[0].from, now - HOUR);
  assert.equal(segments.at(-1).to, now);
  assert.equal(laneText(segments), '최근 한 시간: 일함 26분 · 기다림 4분');
  const total = lanePercents(segments).reduce((sum, part) => sum + part.pct, 0);
  assert.ok(total > 98 && total < 102);
  // 한 시간보다 오래된 일은 그리지 않는다. 기록이 없으면 띠도 없다.
  assert.deepEqual(laneSegments({ turns: [{ startedAt: 1, endedAt: 2, status: 'done' }] }, now), []);
  assert.deepEqual(laneSegments(null, now), []);
  // 방금 끝난 일도 표가 보인다.
  assert.equal(laneSegments({ turns: [{ startedAt: now - 5 * MIN, endedAt: now, status: 'failed' }] }, now).at(-1).kind, 'fail');
});

test('지금 하는 일: 도는 도구가 먼저, 없으면 요청 첫 줄', async () => {
  const { nowText, rowTitle, askText } = await load('renderer/core/side-model.mjs');
  const run = { prompt: { text: '정렬 옵션을 추가해 줘' }, reply: { text: '추가했습니다.' }, tools: [{ name: 'Read', file: null, target: 'a.js', done: true }, { name: 'Edit', file: 'src/OrderSort.java', done: false }] };
  assert.equal(nowText({ state: 'working', agent: 'claude' }, run), 'OrderSort.java 고치는 중');
  assert.equal(nowText({ state: 'working', agent: 'claude' }, { ...run, tools: [] }), '정렬 옵션을 추가해 줘');
  assert.equal(nowText({ state: 'done', agent: 'claude' }, run), '추가했습니다.');
  assert.equal(nowText({ state: 'failed', agent: 'claude', exitCode: 3 }), '종료 코드 3');
  assert.equal(nowText({ state: 'running', agent: 'shell', commandRunning: { text: 'npm test' } }), 'npm test');
  assert.equal(rowTitle({ name: 'Claude', agent: 'claude' }, run), '정렬 옵션을 추가해 줘');
  assert.equal(rowTitle({ name: '주문 정리', agent: 'claude' }, run), '주문 정리');
  assert.equal(rowTitle({ name: 'Claude', customName: '내 이름', agent: 'claude' }, run), '내 이름');
  // 승인은 질문이 아니라 실제 명령을 보인다.
  assert.equal(askText({ state: 'waiting', waitKind: 'approval', detectedSummary: 'Do you want to proceed?', pane: { detectedCommand: 'npm test' } }), 'npm test');
  assert.equal(askText({ state: 'waiting', waitKind: 'approval', detectedSummary: 'Do you want to proceed?' }, { tools: [{ name: 'Bash', command: 'git push', done: false }] }), 'git push');
  assert.equal(askText({ state: 'waiting', waitKind: 'question', detectedSummary: '어느 쪽으로 할까요?' }), '어느 쪽으로 할까요?');
});

test('승인 창에서 실제 명령을 꺼낸다', async () => {
  const { approvalTarget } = await load('renderer/core/agent-detector.mjs');
  assert.equal(approvalTarget([' Bash command', '   ./gradlew test --tests OrderTimeoutPoli', 'cyTest', '', ' Do you want to proceed?', ' ❯ 1. Yes']), './gradlew test --tests OrderTimeoutPolicyTest');
  assert.equal(approvalTarget(['│ Edit file │', '│ src/a.js │', '│ │', '│ Do you want to make this edit? │']), 'src/a.js');
  assert.equal(approvalTarget(['● Bash(npm test)', 'Do you want to proceed?']), 'npm test');
  assert.equal(approvalTarget(['Would you like to run the following command?', '', '$ npm run build', '› 1. Yes']), 'npm run build');
  assert.equal(approvalTarget(['아무 말', 'Do you want to proceed?']), '');
});

test('찾기는 이름·요청·바뀐 파일을 함께 본다', async () => {
  const { matches } = await load('renderer/core/side-model.mjs');
  const item = { name: '주문', project: 'shop-api', branch: 'main', agent: 'claude' };
  const run = { prompt: { text: '정렬 옵션 추가' }, files: ['src/OrderSort.java'] };
  for (const query of ['주문', 'shop', '정렬', 'ordersort', '주문 정렬', '']) assert.equal(matches(item, run, query), true, query);
  assert.equal(matches(item, run, '결제'), false);
});

test('순서: 저장한 순서가 앞서고 새 항목은 뒤에 붙는다', async () => {
  const { applyOrder, moveKey, normalizeSidePrefs } = await load('renderer/core/side-model.mjs');
  const items = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  assert.deepEqual(applyOrder(items, ['c', 'a']).map(item => item.id), ['c', 'a', 'b', 'd']);
  assert.deepEqual(moveKey(['a', 'b', 'c'], 'c', 'a', false), ['c', 'a', 'b']);
  assert.deepEqual(moveKey(['a', 'b', 'c'], 'a', 'c', true), ['b', 'c', 'a']);
  assert.deepEqual(moveKey(['a', 'b'], 'a', '없음'), ['a', 'b']);
  assert.deepEqual(normalizeSidePrefs({ view: '?', projects: ['x', 3], rows: { p: ['r'], q: [] } }), { view: 'project', projects: ['x'], rows: { p: ['r'] } });
  assert.deepEqual(normalizeSidePrefs(null), { view: 'project', projects: [], rows: {} });
  assert.equal(normalizeSidePrefs({ mapFolded: true }).mapFolded, true, '접은 분할 지도를 기억한다');
});

test('상태 묶음: 기다림이 맨 위, 목록을 보는 동안에는 자리를 지킨다', async () => {
  const { groupByStatus, splitIdle, recentGroups, runSettled } = await load('renderer/core/side-model.mjs');
  const items = [{ id: 1, state: 'idle' }, { id: 2, state: 'working' }, { id: 3, state: 'waiting' }, { id: 4, state: 'running' }];
  assert.deepEqual(groupByStatus(items).map(group => [group.id, group.items.map(item => item.id)]), [['waiting', [3]], ['working', [2, 4]], ['idle', [1]]]);
  const held = new Map([[2, 'working'], [1, 'idle'], [3, 'waiting'], [4, 'working']]);
  assert.deepEqual(groupByStatus([{ id: 2, state: 'done' }], held).map(group => group.id), ['working']);
  assert.equal(splitIdle([{ id: 1, state: 'idle' }, { id: 2, state: 'idle' }], item => item.id === 1).idle.length, 0, '하나뿐이면 접지 않는다');
  assert.equal(splitIdle([{ id: 1, state: 'idle' }, { id: 2, state: 'idle' }, { id: 3, state: 'idle' }], item => item.id === 1).idle.length, 2);
  const now = new Date(2026, 11, 23, 15).getTime();
  assert.deepEqual(recentGroups([{ at: now }, { at: now - 20 * HOUR }, { at: now - 72 * HOUR }, { at: 1 }], now).map(group => group.id), ['today', 'yesterday', 'week', 'older']);
  assert.equal(runSettled({ status: 'failed', updatedAt: now - HOUR }, [{ state: 'idle' }], now), true);
  assert.equal(runSettled({ status: 'running', updatedAt: now - HOUR }, [{ state: 'working' }], now), false);
});

test('줄 높이는 자리에서 셈으로 정한다: 시안의 13개가 712px에 들어간다', async () => {
  const { pickDensity } = await load('renderer/core/side-model.mjs');
  const cards = [
    { tags: true, rows: ['selected4', 'normal', 'normal', 'idle'] },
    { tags: true, rows: ['normal', 'normal', 'idle'] },
    { tags: true, rows: ['normal', 'idle'] }
  ];
  assert.equal(pickDensity(cards, 714), 'normal');
  assert.equal(pickDensity(cards, 400), 'dense');
  assert.equal(pickDensity(cards, 0), 'normal');
});

test('패널 머리: 상황마다 글과 단추가 다르다', async () => {
  const { paneHeadModel, durationText, touchesTop } = await load('renderer/core/pane-head-model.mjs');
  const agent = { agent: 'claude', state: 'idle' };
  assert.deepEqual(paneHeadModel({ item: agent }), { kind: 'idle', text: '', code: false, actions: [] });
  assert.deepEqual(paneHeadModel({ item: { ...agent, state: 'working' }, run: { prompt: { text: '정렬' } } }).actions, ['abort']);
  const approval = paneHeadModel({ item: { ...agent, state: 'waiting', waitKind: 'approval', detectedSummary: 'npm test' }, canApprove: true });
  assert.deepEqual([approval.kind, approval.text, approval.code, approval.actions], ['approval', 'npm test', true, ['approve']]);
  // 권한 훅으로 확인되지 않은 승인에는 허용 단추를 두지 않는다.
  assert.deepEqual(paneHeadModel({ item: { ...agent, state: 'waiting', waitKind: 'approval' } }).actions, ['focus']);
  assert.equal(paneHeadModel({ item: { ...agent, state: 'waiting', waitKind: 'question' } }).kind, 'input');
  assert.deepEqual(paneHeadModel({ item: { ...agent, state: 'failed', exitCode: 3 }, canRestart: true }), { kind: 'failed', text: '종료 코드 3', code: false, actions: ['restart'] });
  assert.equal(paneHeadModel({ item: { ...agent, exited: true }, canRestart: true }).kind, 'exited');
  assert.equal(paneHeadModel({ item: { agent: 'shell', state: 'idle', lastResult: { ok: true, exitCode: 0, duration: 11000 } } }).text, '종료 코드 0, 11초');
  assert.deepEqual(paneHeadModel({ item: { agent: 'shell', state: 'running', commandRunning: { text: 'npm test', at: Date.now() } } }).actions, ['interrupt']);
  // 도는 명령은 시작 시각을 함께 준다. 화면이 다시 그리지 않고 시간을 흘린다.
  assert.deepEqual((({ since, before }) => [since, before])(paneHeadModel({ item: { agent: 'shell', state: 'running', commandRunning: { text: 'npm test', at: 5 } } })), [5, 'npm test · ']);
  assert.equal(paneHeadModel({ item: { agent: 'shell', state: 'running', commandRunning: { text: 'npm test' } } }).since, undefined);
  assert.equal(paneHeadModel({}).kind, 'document');
  assert.deepEqual([durationText(53), durationText(1500), durationText(65000)], ['0.1초', '1.5초', '1분 5초']);
  assert.equal(touchesTop([{ axis: 'vertical', first: false }]), false);
  assert.equal(touchesTop([{ axis: 'horizontal', first: false }, { axis: 'vertical', first: true }]), true);
});

const panelFit = () => load('renderer/core/panel-fit.mjs');
const both = { left: 320, right: 360, dock: 36, wantLeft: true, wantRight: true };

test('옆 패널 1열: 오른쪽 → 왼쪽 좁은 줄 → 오른쪽 레일 → 왼쪽 순서로 비워 80셀을 지킨다', async () => {
  const { fitNextPanels, columnCells } = await panelFit();
  const fit = (width, extra = {}) => fitNextPanels({ ...both, width, cell: 8.4, ...extra });
  assert.deepEqual(fit(1536), { left: 'open', right: true, dock: true });
  assert.deepEqual(fit(1280), { left: 'open', right: false, dock: true });
  assert.deepEqual(fit(960), { left: 'rail', right: false, dock: true });
  assert.deepEqual(fit(768), { left: 'rail', right: false, dock: false }, '레일을 남기면 78셀이라 80셀에 못 미친다');
  assert.equal(columnCells(768 - 48 - 36, 1, 8.4), 78);
  assert.equal(columnCells(768 - 48, 1, 8.4), 82);
  assert.deepEqual(fit(700), { left: 'hidden', right: false, dock: false });
  assert.deepEqual(fit(1536, { wantLeft: false }), { left: 'hidden', right: true, dock: true });
  assert.deepEqual(fit(1200, { forced: 'right' }), { left: 'rail', right: true, dock: true }, '직접 연 오른쪽은 남기고 왼쪽을 줄인다');
});

test('옆 패널 여러 열: 1536px 배치 예상표(v3 6.1)와 같다', async () => {
  const { fitNextPanels } = await panelFit();
  const fit = (columns, cell) => { const { left, right } = fitNextPanels({ ...both, width: 1536, columns, cell }); return left + (right ? '+right' : ''); };
  assert.deepEqual([1, 2, 3, 4].map(columns => fit(columns, 8.4)), ['open+right', 'open', 'rail', 'rail']);
  assert.deepEqual([1, 2, 3, 4].map(columns => fit(columns, 6.5)), ['open+right', 'open+right', 'open', 'rail']);
});

test('옆 패널: 접힌 쪽은 더 넓어져야 펴서 경계에서 되풀이하지 않는다', async () => {
  const { fitNextPanels, columnCells } = await panelFit();
  let previous = null, changes = 0;
  const at = width => { const next = fitNextPanels({ ...both, width, columns: 2, cell: 8.4, previous }); if (previous && (previous.left !== next.left || previous.right !== next.right)) changes++; previous = next; return next; };
  const width = cells => Math.ceil((cells * 8.4 + 28) * 2 + 6 + 320 + 360);
  assert.equal(columnCells(width(60) - 680, 2, 8.4), 60);
  assert.equal(at(width(60)).right, true);
  assert.equal(at(width(60) - 20).right, false);
  for (let turn = 0; turn < 6; turn++) { at(width(60) + 10); at(width(60) - 10); }
  assert.equal(changes, 1, '60셀 언저리를 오가도 한 번만 바뀐다');
  assert.equal(at(width(64)).right, true);
});

test('옆 패널 여러 열: 직접 연 오른쪽은 칸을 덮지 않고 자리를 차지한다', async () => {
  const { fitNextPanels, columnCells, SPLIT_GOALS } = await panelFit();
  const wide = { ...both, right: 397, width: 1856, columns: 3, cell: 9 };
  assert.equal(fitNextPanels(wide).right, false, '저절로는 펴지 않는다');
  const opened = fitNextPanels({ ...wide, forced: 'right' });
  assert.deepEqual(opened, { left: 'rail', right: true, dock: true }, '60셀이 안 돼도 왼쪽을 줄여 나란히 둔다');
  assert.equal(columnCells(1856 - 48 - 397, 3, 9), 48);
  // 닫으면 왼쪽이 열기 전으로 돌아온다. 되돌릴 때의 여유(54셀)는 오른쪽이 그대로일 때만 본다.
  const at52 = { ...both, width: 320 + 36 + 6 + 2 * (52 * 8 + 28), columns: 2, cell: 8, wantRight: false };
  assert.equal(fitNextPanels(at52).left, 'open');
  assert.equal(fitNextPanels({ ...at52, previous: { left: 'rail', right: true } }).left, 'open');
  assert.equal(fitNextPanels({ ...at52, previous: { left: 'rail', right: false } }).left, 'rail');
  // 왼쪽을 줄여도 칸이 40셀에 못 미칠 때만 예전처럼 겹쳐 편다.
  const width = cells => 48 + 360 + 6 + 2 * (cells * 8 + 28);
  assert.equal(SPLIT_GOALS.forcedRight, 40);
  assert.deepEqual(fitNextPanels({ ...both, width: width(40), columns: 2, cell: 8, forced: 'right' }), { left: 'rail', right: true, dock: true });
  assert.equal(fitNextPanels({ ...both, width: width(40) - 2, columns: 2, cell: 8, forced: 'right' }).right, false);
});

test('나란한 칸 수: 위아래로 나눈 것은 넓은 쪽만 센다', async () => {
  const { columnsOf } = await panelFit();
  const split = (axis, ...children) => ({ axis, children });
  assert.equal(columnsOf(null), 1);
  assert.equal(columnsOf(split('vertical', null, null)), 1);
  assert.equal(columnsOf(split('horizontal', null, split('vertical', null, split('horizontal', null, null)))), 3);
});

test('양쪽 패널 너비: 예전 저장 키의 좁은 값은 물려받지 않고, 오른쪽은 320px 밑으로 줄지 않는다', async () => {
  const { savedPanelWidth, clampPanelWidth } = await panelFit();
  assert.equal(savedPanelWidth('left', null, '240'), null);
  assert.equal(savedPanelWidth('right', null, '290'), null);
  assert.equal(savedPanelWidth('right', null, '420'), 420);
  assert.equal(savedPanelWidth('left', '260', '400'), 260, '지금 키에 정한 값이 먼저다');
  assert.equal(clampPanelWidth('right', 200, 1536), 320);
  assert.equal(clampPanelWidth('right', 900, 1000), 450);
});

test('프로젝트 색: 여덟을 차례로 주고 고른 색은 지킨다', async () => {
  const { nextAutoColor, projectColors, normalizeSpaceMeta } = await load('renderer/core/space-meta.mjs');
  assert.equal(projectColors.length, 8);
  assert.equal(nextAutoColor({}), 0);
  assert.equal(nextAutoColor({ a: { auto: 0 }, b: { auto: 1 } }), 2);
  assert.equal(nextAutoColor({ a: { color: projectColors[0] } }), 1);
  assert.deepEqual(normalizeSpaceMeta({ a: { auto: 3 }, b: { auto: 99 }, c: { color: '#4ade80' } }), { a: { auto: 3 }, c: { color: '#4ade80' } });
});

test('팔레트 묶음은 여덟 개이고, 갈 곳과 최근 명령이 그 앞에 온다', async () => {
  const { paletteGroup, paletteGroups, groupPalette } = await import('../renderer/core/palette-groups.mjs');
  assert.equal(paletteGroups.length, 8);
  assert.equal(paletteGroup({ group: '검토', label: 'Git: 브랜치 전환·만들기' }), 'Git');
  assert.equal(paletteGroup({ group: '도구', label: 'Git worktree…' }), 'Git');
  assert.equal(paletteGroup({ group: '도구', label: '실행 프로필…' }), '작업');
  assert.equal(paletteGroup({ group: '도구', label: '현재 터미널 배치 저장' }), '보기');
  assert.equal(paletteGroup({ group: '작업으로 이동', label: '배치 정리' }), '작업');
  const rows = groupPalette([{ group: '설정', label: 'a' }, { group: '작업', label: 'b' }, { group: '최근', label: 'c' }]);
  assert.deepEqual(rows.map(row => row.group), ['최근', '작업', '설정']);
  const jumps = groupPalette(['작업', '최근', '프로젝트', '최근 작업', '기다리는 일'].map(group => ({ group, label: group })));
  assert.deepEqual(jumps.map(row => row.group), ['기다리는 일', '최근 작업', '프로젝트', '최근', '작업']);
  // 팔레트의 모든 묶음이 여덟 개 안으로 들어온다.
  const source = fs.readFileSync(path.join(__dirname, '..', 'palette.js'), 'utf8');
  for (const [, group, label] of source.matchAll(/^ {4}\['([^']+)', '([^']+)', '/gm)) assert.ok(paletteGroups.includes(paletteGroup({ group, label })), group);
});

test('최근 작업: 보고 있는 것과 기다리는 일에 이미 있는 것은 빼고, 때를 모르면 뒤로', async () => {
  const { recentJumps } = await import('../renderer/core/palette-groups.mjs');
  const items = [{ id: 'a', at: 1 }, { id: 'b', at: 5 }, { id: 'c' }, { id: 'd', at: 3 }, { id: 'e', at: 4 }];
  const ids = (...args) => recentJumps(items, ...args).map(item => item.id);
  assert.deepEqual(ids(), ['b', 'e', 'd', 'a', 'c']);
  assert.deepEqual(ids([{ item: { id: 'e' } }, { item: null, title: '실행' }], 'b'), ['d', 'a', 'c']);
  assert.deepEqual(ids([], null, 2), ['b', 'e']);
  assert.deepEqual(items.map(item => item.id), ['a', 'b', 'c', 'd', 'e'], '받은 목록은 그대로 둔다');
});

test('레이아웃 모드는 모두 이름이 있다', async () => {
  const { modes, modeLabels } = await import('../renderer/views/layout-modes.mjs');
  for (const mode of modes) assert.ok(modeLabels[mode], mode);
});

test('README의 단축키는 실제 표에 있다', async () => {
  const { canonical } = await import('../renderer/core/keymap.mjs');
  const root = path.join(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'keybindings.js'), 'utf8');
  const known = new Set([...source.matchAll(/keys: '([^']+)'/g)].map(match => canonical(match[1])).filter(Boolean));
  for (let number = 1; number <= 9; number++) known.add(canonical('Ctrl+' + number));
  for (const arrow of ['Left', 'Right', 'Up', 'Down']) known.add(canonical('Ctrl+Alt+Arrow' + arrow));
  const names = { '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown' };
  const table = fs.readFileSync(path.join(root, 'README.md'), 'utf8').split('## 단축키')[1].split('\n## ')[0];
  const missing = [];
  for (const line of table.replace(/~<kbd>9<\/kbd>/g, '').split('\n').filter(row => row.startsWith('| <kbd>'))) {
    const [, cell, , where] = line.split('|');
    if (/diff 탭|이동 직후/.test(where)) continue; // 그 화면 안에서만 받는 키는 terminalKeyNotes가 설명한다
    let prefix = [];
    for (const part of cell.split(' / ')) {
      const keys = [...part.matchAll(/<kbd>([^<]+)<\/kbd>/g)].map(match => names[match[1]] ?? match[1]);
      const full = keys.length > 1 || /^F\d/.test(keys[0]) ? keys : [...prefix, ...keys];
      prefix = full.slice(0, -1);
      if (!known.has(canonical(full.join('+')))) missing.push(full.join('+'));
    }
  }
  assert.deepEqual(missing, []);
});

test('고른 줄은 담은 줄 수만큼만 높다: 한 줄이면 32px(선 1px 포함 33)', async () => {
  const { rowHeights, selectedShape } = await load('renderer/core/side-model.mjs');
  assert.deepEqual([1, 2, 3, 4].map(lines => rowHeights[selectedShape(lines)]), [33, 49, 63, 80]);
  assert.equal(rowHeights[selectedShape(1)], rowHeights.plain);
});

test('닫은 작업의 시각: 오늘은 시각, 자정을 넘긴 것은 날짜와 시각, 해가 다르면 연도까지', async () => {
  const { recentStamp } = await load('renderer/core/side-model.mjs');
  const now = new Date(2026, 11, 23, 0, 10).getTime();
  assert.equal(recentStamp(new Date(2026, 11, 23, 0, 5).getTime(), now), '00:05');
  assert.equal(recentStamp(new Date(2026, 11, 22, 23, 55).getTime(), now), '12-22 23:55');
  assert.equal(recentStamp(new Date(2025, 0, 3, 9, 0).getTime(), now), '2025-01-03');
  assert.equal(recentStamp(0, now), '');
});

test('이름: 셸에서 띄운 에이전트가 물려받은 폴더 이름은 요청 첫 줄로 바뀐다(U03)', async () => {
  const { rowTitle } = await load('renderer/core/side-model.mjs');
  const run = { prompt: { text: '환불 재시도 넣기' } }, base = { agent: 'claude', project: 'hermit', cwd: 'C:\\work\\hermit' };
  assert.equal(rowTitle({ ...base, name: 'hermit 2' }, run), '환불 재시도 넣기');
  assert.equal(rowTitle({ ...base, name: 'hermit' }, null, () => 'Claude'), 'Claude');
  assert.equal(rowTitle({ ...base, name: '배포 스크립트' }, run), '배포 스크립트');
  assert.equal(rowTitle({ ...base, name: 'hermit', customName: '내 이름' }, run), '내 이름');
  assert.equal(rowTitle({ ...base, agent: 'shell', name: 'hermit 2' }, run), 'hermit 2');
});

test('승인할 명령을 모르면 상태 이름을 명령처럼 꾸미지 않는다', async () => {
  const { paneHeadModel } = await load('renderer/core/pane-head-model.mjs');
  const base = { agent: 'claude', state: 'waiting', waitKind: 'permission', text: '승인 대기' };
  const bare = paneHeadModel({ item: base });
  assert.deepEqual([bare.kind, bare.text, bare.code], ['approval', '승인 대기', false]);
  assert.equal(paneHeadModel({ item: { ...base, detectedSummary: 'npm test' } }).code, true);
});

test('대화의 도구 기록에서 하는 일을 읽는다', async () => {
  const { toolOf, toolText } = await load('renderer/core/side-model.mjs');
  assert.equal(toolText(toolOf({ name: 'Bash', input: '{"command":"npm test"}' })), 'npm test 실행 중');
  assert.equal(toolText(toolOf({ name: 'command_execution', input: 'npm run lint' })), 'npm run lint 실행 중');
  assert.equal(toolText(toolOf({ name: 'Edit', input: '{"file_path":"C:\\\\w\\\\login.ts"}' })), 'login.ts 고치는 중');
  assert.equal(toolText(toolOf({ name: 'file_change', input: 'C:\\w\\login.ts' })), 'login.ts 고치는 중');
  assert.equal(toolOf(null), null);
});
