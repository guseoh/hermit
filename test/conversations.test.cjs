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
