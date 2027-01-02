// U3-C 채팅 대화 영속 저장소(main/conversations.cjs) 단위 테스트.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createConversationStore } = require('../main/conversations.cjs');

test('원자 저장·불러오기·목록 정렬·삭제를 정상 처리한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-'));
  try {
    const store = createConversationStore({ folder: dir });
    const id1 = '11111111-2222-4333-8444-555555555551';
    const id2 = '11111111-2222-4333-8444-555555555552';

    await store.save({
      id: id1, title: '첫 대화', provider: 'claude', cwd: 'C:\\repo', updatedAt: 1000,
      turns: [{ id: 't-1', userText: '안녕', assistantText: '반가워', tools: [], status: 'done' }]
    });
    await store.save({
      id: id2, title: '둘째 대화', provider: 'codex', cwd: 'C:\\repo2', updatedAt: 2000,
      turns: []
    });

    const loaded = await store.load(id1);
    assert.equal(loaded.version, 1);
    assert.equal(loaded.title, '첫 대화');
    assert.equal(loaded.turns[0].assistantText, '반가워');

    const list = await store.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].id, id2, '최신 updatedAt이 먼저 온다');
    assert.equal(Object.hasOwn(list[0], 'turns'), false, '목록에는 메타만 반환한다');

    await store.remove(id1);
    assert.equal(await store.load(id1), null);
    assert.equal((await store.list()).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('2MB 상한을 넘으면 오래된 턴의 도구 출력부터 [잘림]으로 줄인다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-limit-'));
  try {
    // 테스트 속도를 위해 maxBytes를 4KB로 두고 동일한 2MB 절단 로직을 검증한다.
    const store = createConversationStore({ folder: dir, maxBytes: 4096 });
    const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const big = 'X'.repeat(4200);
    await store.save({
      id, title: '큰 대화', provider: 'claude', cwd: 'C:\\repo',
      turns: [
        { id: 't-1', userText: '1', assistantText: 'a1', tools: [{ id: 'tu1', name: 'Bash', input: 'ls', output: big, isError: false }], status: 'done' },
        { id: 't-2', userText: '2', assistantText: 'a2', tools: [{ id: 'tu2', name: 'Read', input: 'a.js', output: 'small-output', isError: false }], status: 'done' }
      ]
    });
    const loaded = await store.load(id);
    assert.equal(loaded.turns[0].tools[0].output, '[잘림]', '오래된 턴의 도구 출력이 먼저 잘린다');
    assert.equal(loaded.turns[1].tools[0].output, 'small-output', '최신 턴의 도구 출력은 보존된다');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('깨진 JSON 파일은 .broken으로 격리하고 problems()에 기록한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-broken-'));
  try {
    const id = 'bbbbbbbb-2222-4333-8444-555555555555';
    fs.writeFileSync(path.join(dir, id + '.json'), '{not-valid-json', 'utf8');
    const store = createConversationStore({ folder: dir });
    const list = await store.list();
    assert.deepEqual(list, []);
    assert.equal(fs.existsSync(path.join(dir, id + '.json.broken')), true);
    assert.deepEqual(store.problems(), [id + '.json']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('U5-E 리드: lead 칸·시스템 턴·계획 연결을 저장하고 틀린 값은 버린다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-'));
  try {
    const store = createConversationStore({ folder: dir });
    const id = '11111111-2222-4333-8444-555555555559';
    await store.save({
      id, provider: 'claude', lead: { autoFollowUp: 'run-end', runIds: ['pipe-1-abcde', 'bad id', 'pipe-1-abcde'], autoSent: [] },
      turns: [
        { id: 't-1', userText: '계획', assistantText: '...', status: 'done', plan: { runId: 'pipe-1-abcde', hash: 'f'.repeat(16) } },
        { id: 's-1', role: 'system', assistantText: "스레드 1/2 'A' 완료", report: 'x'.repeat(5000), forwarded: true, receiptRef: { runId: 'pipe-1-abcde', nodeId: 'a', attempt: 1 } },
        { id: 's-2', role: 'system', assistantText: '?', receiptRef: { runId: '../x', nodeId: 'a' } },
        { id: 't-2', role: 'admin', userText: 'u', plan: { runId: 'nope' } }
      ]
    });
    const back = await store.load(id);
    assert.deepEqual(back.lead, { autoFollowUp: 'run-end', cliControl: false, runIds: ['pipe-1-abcde'], autoSent: [] });
    assert.deepEqual(back.turns[0].plan, { runId: 'pipe-1-abcde', hash: 'f'.repeat(16) });
    assert.equal(back.turns[1].role, 'system');
    assert.equal(back.turns[1].report.length, 4000);
    assert.equal(back.turns[1].forwarded, true);
    assert.deepEqual(back.turns[1].receiptRef, { runId: 'pipe-1-abcde', nodeId: 'a', attempt: 1 });
    assert.equal(back.turns[2].receiptRef, null);
    assert.equal(back.turns[3].role, undefined);
    assert.equal(back.turns[3].plan, undefined);
    await store.save({ id, provider: 'codex', turns: [] });
    assert.equal((await store.load(id)).lead, undefined, '리드가 아닌 대화에는 lead 칸이 없다');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('읽는 동안 저장해도 저장이 사라지지 않는다(Windows rename EPERM)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-'));
  try {
    const store = createConversationStore({ folder: dir });
    const id = '11111111-2222-4333-8444-55555555555a';
    await store.save({ id, provider: 'claude', turns: [{ id: 't-0', userText: 'x'.repeat(100000) }] });
    let stop = false;
    const reader = (async () => { while (!stop) await store.load(id); })();
    let fails = 0;
    for (let i = 1; i <= 60; i++) {
      await store.save({ id, provider: 'claude', turns: [{ id: 't-' + i, userText: 'x'.repeat(100000) }] }).catch(() => { fails++; });
    }
    stop = true;
    await reader;
    assert.equal(fails, 0);
    assert.equal((await store.load(id)).turns[0].id, 't-60');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('U7-B issue 칸: 정상 값은 소문자 repo로 저장·목록에 포함하고, 비정상 값은 버린다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-issue-'));
  try {
    const store = createConversationStore({ folder: dir });
    const idOk = '22222222-2222-4333-8444-555555555551';
    const idBadUrl = '22222222-2222-4333-8444-555555555552';
    const idBadNum = '22222222-2222-4333-8444-555555555553';
    const idBadAt = '22222222-2222-4333-8444-555555555554';

    await store.save({
      id: idOk, provider: 'claude', lead: { autoFollowUp: 'off' }, updatedAt: 5000,
      issue: { repo: 'Guseoh/Hermit', number: 12, url: 'https://github.com/Guseoh/Hermit/issues/12', fetchedAt: 1700000000000 },
      turns: []
    });
    await store.save({
      id: idBadUrl, provider: 'claude', updatedAt: 4000,
      issue: { repo: 'guseoh/hermit', number: 12, url: 'https://evil.example/issues/12', fetchedAt: 1700000000000 },
      turns: []
    });
    await store.save({
      id: idBadNum, provider: 'claude', updatedAt: 3000,
      issue: { repo: 'guseoh/hermit', number: 0, url: 'https://github.com/guseoh/hermit/issues/0', fetchedAt: 1700000000000 },
      turns: []
    });
    await store.save({
      id: idBadAt, provider: 'claude', updatedAt: 2000,
      issue: { repo: 'guseoh/hermit', number: 12, url: 'https://github.com/guseoh/hermit/issues/12', fetchedAt: 'nope' },
      turns: []
    });

    const loadedOk = await store.load(idOk);
    assert.deepEqual(loadedOk.issue, {
      repo: 'guseoh/hermit',
      number: 12,
      url: 'https://github.com/Guseoh/Hermit/issues/12',
      fetchedAt: 1700000000000
    });
    assert.equal((await store.load(idBadUrl)).issue, undefined);
    assert.equal((await store.load(idBadNum)).issue, undefined);
    assert.equal((await store.load(idBadAt)).issue, undefined);

    const list = await store.list();
    assert.equal(list.length, 4);
    assert.deepEqual(list[0].issue, loadedOk.issue, 'list() 결과에 정상 issue 칸이 실린다');
    assert.equal(list[1].issue, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('D08: 도구 호출에 명시적 parentId가 있을 때만 보존하고 없으면 추가하지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-d08-'));
  try {
    const store = createConversationStore({ folder: dir });
    const id = '11111111-2222-4333-8444-555555555560';
    await store.save({
      id, provider: 'claude', cwd: 'C:\\repo',
      turns: [{
        id: 't-1', userText: '검증', assistantText: '완료', status: 'done',
        tools: [
          { id: 'tu-1', name: 'Agent', input: '{}', output: 'ok', done: true },
          { id: 'tu-2', name: 'Read', input: 'a.js', output: 'code', done: true, parentId: 'tu-1' },
          { id: 'tu-3', name: 'Bash', input: 'ls', output: 'ok', done: true, parentId: '   ' }
        ]
      }]
    });
    const loaded = await store.load(id);
    assert.equal(Object.hasOwn(loaded.turns[0].tools[0], 'parentId'), false);
    assert.equal(loaded.turns[0].tools[1].parentId, 'tu-1');
    assert.equal(Object.hasOwn(loaded.turns[0].tools[2], 'parentId'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B-6 저장 칸: 실행 탭의 기록·검사 결과·원래 폴더·복사한 대화를 남기고, 모르는 모양은 버리고, 두 번 저장해도 같다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-'));
  try {
    const store = createConversationStore({ folder: dir }), id = '11111111-2222-4333-8444-55555555556a', source = '01a2acbb-b8bc-7501-9962-4cca8291c260', big = 'x'.repeat(30000);
    const { emptyConversation, foldAll } = await import('../renderer/core/conversation-events.mjs'), { savedRun } = await import('../renderer/core/talk-run.mjs');
    const run = savedRun(foldAll(emptyConversation(1), [{ type: 'prompt', promptId: 1, text: 'ㄱ', at: 1000 }, { type: 'accepted', promptId: 1 },
      { type: 'plan', planId: 'p', entries: [{ text: '찾기', status: 'completed' }, { text: '고치기', status: 'in_progress' }] },
      { type: 'tool', toolId: 't', kind: 'execute', status: 'done', command: 'npm test', exitCode: 0, at: 1000 },
      { type: 'tool', toolId: 'e', kind: 'edit', status: 'done', at: 1001, diffs: [{ path: 'C:\\w\\a.ts', change: 'edit', before: '1\n', after: '2\n', patch: '' }, { path: 'C:\\w\\b.ts', change: 'edit', before: null, after: '', patch: '' }] },
      { type: 'usage', used: 76000, size: 200000 }, { type: 'idle', reason: 'end' }]), 1);
    const verification = { result: '통과', reason: '', output: '끝', exitCode: 0, duration: 12, counts: { total: 3, failed: 0, skipped: 1, ran: 2 }, changed: false, profile: 'unit', command: 'npm test', at: 5, runId: 'r', worktree: 'C:\\w',
      head: 'a'.repeat(40), headAfter: 'a'.repeat(40), branch: 'main', tree: 'b'.repeat(40), treeAfter: 'b'.repeat(40), profileVersion: 'v1' };
    const conversation = { id, provider: 'codex', cwd: 'C:\\w\\.worktrees\\x', worktree: true, worktreeRoot: 'C:\\w', forkedFrom: source, verification, turns: [{ id: 't-1', userText: 'ㄱ', status: 'done', run }] };
    await store.save(conversation);
    const back = await store.load(id);
    assert.equal(back.version, 1, '이전 판도 읽는다');
    assert.deepEqual([back.worktreeRoot, back.forkedFrom, back.verification, back.turns[0].run], ['C:\\w', source, verification, run]);
    await store.save(back);
    assert.deepEqual(await store.load(id), back, '두 번 읽고 써도 같다');

    await store.save({ ...conversation, worktreeRoot: 3, forkedFrom: '../x', verification: { result: '아마 통과' }, turns: [{ id: 't-1', run: { files: 'x' } }, { id: 't-2', run: 'done' }, { id: 't-3', run: { ...run, context: 'x', tests: { state: '<b>', text: 'y' }, todo: { items: 'x' } } }] });
    const odd = await store.load(id);
    assert.deepEqual([odd.worktreeRoot, odd.forkedFrom, odd.verification, odd.turns[0].run, odd.turns[1].run], [undefined, undefined, undefined, undefined, undefined]);
    assert.deepEqual([odd.turns[2].run.context, odd.turns[2].run.tests, odd.turns[2].run.todo, odd.turns[2].run.report], [null, null, null, run.report], '읽을 수 있는 칸은 살린다');
    await store.save({ ...conversation, verification: { ...verification, output: big }, turns: [{ id: 't-1', run: { ...run, files: { mayMiss: false, items: Array.from({ length: 900 }, () => run.files.items[0]) } } }] });
    const long = await store.load(id);
    assert.deepEqual([long.verification.output.length, long.turns[0].run.files.items.length], [20000, 500]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('B-6 옛 저장본: 새 칸이 없으면 없는 대로 읽고, 다시 저장해도 칸을 지어내지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-'));
  try {
    const store = createConversationStore({ folder: dir }), id = '11111111-2222-4333-8444-55555555556b';
    const old = { version: 1, id, title: '옛 대화', provider: 'codex', model: null, effort: null, permission: 'default', cwd: 'C:\\w', worktree: false, sessionId: null, createdAt: 1, updatedAt: 2,
      turns: [{ id: 't-1', userText: 'ㄱ', attachments: [], at: 1, delivery: null, checkpoint: null, assistantText: 'ㄴ', tools: [], usage: null, durationMs: 0, status: 'done' }] };
    fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(old));
    assert.deepEqual(await store.load(id), old);
    await store.save(await store.load(id));
    assert.deepEqual(await store.load(id), old);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F-2 등록한 외부 공급자의 이름과 긴 대화 번호를 그대로 남긴다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-provider-'));
  try {
    const store = createConversationStore({ folder: dir }), id = '11111111-2222-4333-8444-555555555561', sessionId = 'sess_' + 'a'.repeat(120);
    await store.save({ id, title: 'x', provider: 'my-agent', sessionId, turns: [] });
    assert.deepEqual([(await store.load(id)).provider, (await store.load(id)).sessionId, (await store.list())[0].provider], ['my-agent', sessionId, 'my-agent']);
    await store.save({ id, title: 'x', provider: '../나쁜 이름', sessionId: 'a'.repeat(201), turns: [] });
    assert.deepEqual([(await store.load(id)).provider, (await store.load(id)).sessionId], ['claude', null], '자른 번호는 다른 대화가 된다');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('F-3 갈라진 대화의 묶음과 기준을 남기고, 모양이 틀리면 버린다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-conv-branch-'));
  try {
    const store = createConversationStore({ folder: dir }), id = '11111111-2222-4333-8444-555555555562';
    const compare = { group: '11111111-2222-4333-8444-555555555563', base: 'a'.repeat(40), path: 'C:\\work\\demo', root: 'C:\\work\\demo', branch: 'agent/x-11111111' };
    await store.save({ id, title: 'x', provider: 'agy', forkedFrom: 'sess_abc', compare, turns: [] });
    assert.deepEqual([(await store.load(id)).compare, (await store.load(id)).forkedFrom], [compare, 'sess_abc'], '대화 번호의 모양은 에이전트마다 다르다');
    await store.save({ id, title: 'x', provider: 'agy', forkedFrom: 'sess_abc', forkedAt: 'step-2', turns: [{ id: 't-1', answerId: 'step-1', firstMs: 1800 }, { id: 't-2', answerId: 3, firstMs: 'x' }] });
    const cut = await store.load(id);
    assert.deepEqual([cut.forkedAt, cut.turns.map(turn => [turn.answerId, turn.firstMs])], ['step-2', [['step-1', 1800], [undefined, undefined]]], '고른 답과 첫 응답 시간을 남긴다');
    for (const bad of [{ ...compare, base: '--output=x' }, { ...compare, group: 'x' }, { ...compare, path: 'demo' }, 'x']) {
      await store.save({ id, title: 'x', provider: 'agy', compare: bad, turns: [] });
      assert.equal((await store.load(id)).compare, undefined);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
