// U5-E: 리드 대화 순수 규칙(renderer/core/lead-chat.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'lead-chat.mjs')).href);
const fence = plan => '설명입니다.\n```hermit-plan\n' + JSON.stringify(plan) + '\n```\n';
const plan = { goal: '로그인\n둘째 줄', nodes: [
  { id: 'db', title: 'DB', instruction: 'x', scope: { write: ['db/**'] } },
  { id: 'api', title: 'API', instruction: 'y', scope: { write: ['src/a/**', 'src/b/**', 'src/c/**'] }, dependsOn: ['db'], verify: { profile: '테스트' } },
  { id: 'docs', title: 'Docs', instruction: 'z', scope: { write: [] } }
] };

test('planCardModel: 단별 노드 줄, 범위 요약, 경고, 카드에서 고른 값', async () => {
  const { planCardModel } = await load();
  const card = planCardModel(fence(plan), { profiles: ['테스트'] });
  assert.equal(card.ok, true);
  assert.equal(card.valid, true);
  assert.equal(card.goal, '로그인');
  assert.deepEqual(card.levels.map(level => level.map(node => node.id)), [['db', 'docs'], ['api']]);
  assert.equal(card.levels[1][0].scope, 'src/a/**, src/b/** 외 1');
  assert.deepEqual(card.levels[1][0].deps, ['db']);
  assert.equal(card.levels[0][1].scope, '제한 없음');
  assert.ok(card.warnings.some(text => /docs: 쓰기 범위가 없습니다/.test(text)));
  const picked = planCardModel(fence(plan), {}, { api: { provider: 'codex' }, db: { gate: true } });
  assert.equal(picked.hash, card.hash, '카드에서 고른 값은 계획 해시를 바꾸지 않는다');
  assert.deepEqual([picked.levels[1][0].provider, picked.levels[1][0].pinned, picked.levels[0][0].gate], ['codex', true, true]);
  assert.equal(picked.plan.nodes[1].provider, 'codex');
  const broken = planCardModel(fence({ nodes: [{ id: 'a', instruction: 'x', dependsOn: ['zz'] }] }));
  assert.equal(broken.valid, false);
  assert.deepEqual(broken.levels[0][0].errors, ["의존 노드 'zz'가 없습니다."]);
  assert.equal(planCardModel('no fence').ok, false);
  assert.match(planCardModel('```hermit-plan\n{oops}\n```').error, /JSON/);
});

test('latestPlanTurnId: 마지막 완료 계획 턴만 실행할 수 있다', async () => {
  const { latestPlanTurnId } = await load();
  const turns = [
    { id: 't-1', assistantText: fence(plan), status: 'done' },
    { id: 't-2', assistantText: '그냥 답', status: 'done' },
    { id: 's-1', role: 'system', assistantText: fence(plan) },
    { id: 't-3', assistantText: fence(plan), status: 'streaming' }
  ];
  assert.equal(latestPlanTurnId(turns), 't-1');
  turns.push({ id: 't-4', assistantText: fence(plan), status: 'done' });
  assert.equal(latestPlanTurnId(turns), 't-4');
  assert.equal(latestPlanTurnId([]), null);
});

test('시스템 턴과 다음 턴 앞 블록: 노드마다 마지막 보고, 인계 칸 1500자', async () => {
  const { makeSystemTurn, pendingReportBlock, composeLeadPrompt, REPORT_HEADING } = await load();
  const run = { id: 'pipe-1-abcde', goal: 'g', order: ['a', 'b'], nodes: [{ id: 'a', title: 'A', attempt: 1 }, { id: 'b', title: 'B', attempt: 1 }] };
  const blocked = makeSystemTurn({ run, node: run.nodes[0], summaryLine: '커밋하지 않은 변경이 있음', at: 1 });
  const done = makeSystemTurn({ run, node: run.nodes[0], summaryLine: '완료 · +3 −1 · 파일 1', receipt: { contract: { fields: { changed: 'a.js', remaining: 'r'.repeat(3000) } } }, at: 2 });
  assert.equal(done.assistantText, "스레드 1/2 'A' 완료 · +3 −1 · 파일 1");
  assert.equal(done.report.length, 1501);
  assert.deepEqual(done.receiptRef, { runId: 'pipe-1-abcde', nodeId: 'a', attempt: 1 });
  const integration = makeSystemTurn({ run: { ...run, integration: { status: 'ready', branch: 'agent/run-x' } }, at: 3 });
  assert.equal(integration.assistantText, "실행 'g' 통합 준비됨 · agent/run-x");
  const forwarded = { ...makeSystemTurn({ run, node: run.nodes[1], summaryLine: '실패', at: 0 }), forwarded: true };
  const { block, turns } = pendingReportBlock([forwarded, { id: 't-1', userText: 'x' }, blocked, done, integration]);
  assert.equal(turns.length, 3);
  assert.ok(block.startsWith(REPORT_HEADING + '\n'));
  assert.doesNotMatch(block, /커밋하지 않은/, '같은 노드는 마지막 보고만');
  assert.doesNotMatch(block, /'B'/, '이미 넘긴 보고는 빼낸다');
  assert.match(block, /### 스레드 1\/2 'A' 완료.*\n바꾼 파일: a\.js\n남은 일: r+…/);
  assert.equal(pendingReportBlock([forwarded]).block, '');
  assert.equal(composeLeadPrompt({ payload: '안녕' }), '안녕');
  assert.equal(composeLeadPrompt({ payload: '안녕', firstTurn: true, instructions: '## 지시' }), '## 지시\n\n## 요청\n안녕');
  assert.equal(composeLeadPrompt({ payload: '다음', reportBlock: block }), block + '\n\n## 요청\n다음');
});

test('wantsAutoFollowUp: run-end일 때 끝나거나 더 갈 노드가 없을 때 한 번만', async () => {
  const { wantsAutoFollowUp, normalizeLead } = await load();
  const lead = normalizeLead({ autoFollowUp: 'run-end' });
  const run = status => ({ id: 'pipe-1-x', status, nodes: [{ status: 'blocked' }, { status: 'pending' }] });
  assert.equal(wantsAutoFollowUp(lead, run('completed')), true);
  assert.equal(wantsAutoFollowUp(lead, run('blocked')), true);
  assert.equal(wantsAutoFollowUp(lead, { ...run('blocked'), nodes: [{ status: 'blocked' }, { status: 'running' }] }), false);
  assert.equal(wantsAutoFollowUp(lead, run('running')), false);
  assert.equal(wantsAutoFollowUp({ ...lead, autoSent: ['pipe-1-x'] }, run('completed')), false);
  assert.equal(wantsAutoFollowUp(normalizeLead({}), run('completed')), false, '기본은 끔(D3)');
  assert.equal(normalizeLead(null), null);
});

test('U6 D17: 카드에서 고른 담당만 고정, 리드가 적은 pinned는 지운다', async () => {
  const { applyOverrides } = await load();
  const plan = { nodes: [{ id: 'a', instruction: 'x', provider: 'codex', pinned: true }, { id: 'b', instruction: 'y' }] };
  assert.deepEqual(applyOverrides(plan).nodes.map(n => n.pinned), [false, false]);
  const picked = applyOverrides(plan, { b: { provider: 'agy' }, a: { gate: true } });
  assert.deepEqual(picked.nodes.map(n => [n.provider ?? null, n.pinned, n.gate ?? false]), [['codex', false, true], ['agy', true, false]]);
});

test('U6-C D4: 리드 CLI 스레드 제어는 기본 끔', async () => {
  const { normalizeLead } = await load();
  assert.equal(normalizeLead({}).cliControl, false);
  assert.equal(normalizeLead({ cliControl: 'yes' }).cliControl, false);
  assert.equal(normalizeLead({ cliControl: true }).cliControl, true);
});

test('S6 D08: resolveToolHierarchy는 명시적 단일 부모만 들여쓰고 모호·순환·중복 ID는 평탄 보존한다', async () => {
  const { resolveToolHierarchy } = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'core', 'chat-workblock.mjs')).href);

  // 1) 부모 ID 없음 -> 순차 목록(depth 0)
  const flat = resolveToolHierarchy([{ id: 'a', name: 'Read' }, { id: 'b', name: 'Bash' }, { id: 'c', name: 'Edit' }]);
  assert.deepEqual(flat.map(x => x.depth), [0, 0, 0]);
  assert.deepEqual(flat.map(x => x.key), ['a', 'b', 'c']);

  // 2) 유효한 같은 턴 부모 ID -> 들여쓰기 depth 1
  const valid = resolveToolHierarchy([
    { id: 'a', name: 'Task' },
    { id: 'b', name: 'Read', parentId: 'a' },
    { id: 'c', name: 'Edit', parentToolUseId: 'a' }
  ]);
  assert.deepEqual(valid.map(x => x.depth), [0, 1, 1]);

  // 3) 부모 누락·자기 참조·순환·복수 부모·중복 ID -> 연결 없이 행·순서 전부 보존
  const ambiguous = resolveToolHierarchy([
    { id: 'missing', parentId: 'nope' },
    { id: 'self', parentId: 'self' },
    { id: 'cyc1', parentId: 'cyc2' },
    { id: 'cyc2', parentId: 'cyc1' },
    { id: 'multi', parentId: 'dup', parentIds: ['a', 'b'] },
    { id: 'dup', name: 'Read' },
    { id: 'dup', name: 'Read' },
    { id: 'childOfDup', parentId: 'dup' }
  ]);
  assert.equal(ambiguous.length, 8, '중복 ID나 순환이 있어도 행을 삭제·복제하지 않는다');
  assert.deepEqual(ambiguous.map(x => x.depth), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(new Set(ambiguous.map(x => x.key)).size, 8, '중복 ID도 고유 DOM 키로 보존한다');
});

test('S6 D09: formatPlanChecklist는 실제 done만 완료로 세고 병렬·실패·건너뜀·재시도·미승인을 구분한다', async () => {
  const { formatPlanChecklist } = await load();

  // 제안만(실행 없음) / 빈 노드 -> 숨김(가짜 0% 없음)
  assert.equal(formatPlanChecklist(null).visible, false);
  assert.equal(formatPlanChecklist({ nodes: [] }).visible, false);

  // 4개 노드: done + verifying + failed + skipped -> 완료는 1/4만(failed·skipped 합산 금지)
  const mixed = formatPlanChecklist({
    nodes: [
      { id: 'a', title: '분석', status: 'done', attempt: 1 },
      { id: 'b', title: '검증', status: 'verifying', attempt: 1 },
      { id: 'c', title: '테스트', status: 'failed', attempt: 2 },
      { id: 'd', title: '정리', status: 'skipped', attempt: 1 }
    ]
  });
  assert.equal(mixed.visible, true);
  assert.equal(mixed.summary, '1/4 완료 · 검증 중 검증');
  assert.equal(mixed.steps, '✓ 분석   ◌ 검증   × 테스트 (#2)   – 정리');

  // 병렬 실행: 모든 활성 노드를 표시(임의 1개 대표 금지)
  const parallel = formatPlanChecklist({
    nodes: [
      { id: 'a', title: 'API', status: 'running', attempt: 1 },
      { id: 'b', title: 'UI', status: 'verifying', attempt: 1 }
    ]
  });
  assert.equal(parallel.summary, '0/2 완료 · 실행 중 API · 검증 중 UI');

  // 활성 노드 없이 실패만 남은 경우 -> 실패 단계명 유지
  const failedOnly = formatPlanChecklist({
    nodes: [
      { id: 'a', title: '분석', status: 'done', attempt: 1 },
      { id: 'b', title: '빌드', status: 'failed', attempt: 2 }
    ]
  });
  assert.equal(failedOnly.summary, '1/2 완료 · 실패 빌드 (#2)');
});
