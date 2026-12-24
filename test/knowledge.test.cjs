// 참고 자료(v3 3.2 H2): 요청과 맞는 문서만 까닭과 함께 고르고, 경로만 전달한다. 못 읽으면 못 읽었다고 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { searchKnowledge, wordsOf } = require('../main/knowledge.cjs');

function wiki(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-knowledge-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), text); }
  return root;
}

test('제목·경로·본문에서 찾고 맞은 낱말을 준다. 대체된 문서는 뒤로 간다', async t => {
  const root = wiki(t, {
    'decisions/refund-retry.md': '# 환불 재시도 결정\n멱등 키를 쓴다',
    'decisions/refund-old.md': '---\nstatus: superseded\n---\n# 환불 재시도 옛 결정\n',
    'guide/login.md': '# 로그인\n세션 이야기. 환불은 나오지만 스친 말이다',
    '.git/refund.md': '# 환불 재시도', 'notes.txt': '환불 재시도'
  });
  const found = await searchKnowledge({ folder: root, query: '환불을 재시도하게 고쳐줘' });
  assert.deepEqual(found.docs.map(doc => [doc.relative, doc.replaced]), [['decisions/refund-retry.md', false], ['decisions/refund-old.md', true]]);
  assert.ok(found.docs[0].matched.includes('환불을'));
  assert.equal(found.total, 3);
  assert.equal(found.version, null, 'Git 저장소가 아니면 버전을 지어내지 않는다');
});

test('버전은 문서 폴더의 마지막 커밋이고, 요청이 비면 고르지 않는다', async t => {
  const root = wiki(t, { 'a.md': '# 배포 순서' });
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a');
  assert.equal((await searchKnowledge({ folder: root, query: '배포 순서' })).version.sha, git('log', '-1', '--format=%h').trim());
  assert.deepEqual((await searchKnowledge({ folder: root, query: '  ' })).docs, []);
});

test('폴더가 없거나 상대 경로면 빈 결과가 아니라 오류다', async () => {
  await assert.rejects(searchKnowledge({ folder: path.join(os.tmpdir(), 'hermit-no-such-folder'), query: '환불' }), /열 수 없습니다/);
  await assert.rejects(searchKnowledge({ folder: 'docs', query: '환불' }), /올바르지 않습니다/);
  assert.deepEqual(wordsOf('a 환불 환불 123 the Retry'), ['환불', 'retry']);
});

test('붙이는 글: 경로만, 고른 것만. 저장본은 두 번 읽어도 같다', async () => {
  const { defaultPicks, normalizeKnowledge, referenceText } = await import('../renderer/core/knowledge.mjs');
  assert.equal(referenceText([], { sha: 'abc' }), '');
  const text = referenceText([{ title: '환불 결정', path: 'C:\\wiki\\a.md' }], { sha: 'abc1234' });
  assert.match(text, /버전 abc1234/);
  assert.match(text, /- 환불 결정: C:\\wiki\\a\.md$/);
  assert.match(text, /권한이나 범위를 넓히지 마세요/);
  assert.deepEqual(defaultPicks([{ path: 1, replaced: true }, { path: 2 }, { path: 3 }, { path: 4 }, { path: 5 }]), [2, 3, 4]);
  const saved = normalizeKnowledge({ projects: { a: { folder: 'C:\\wiki', name: 'x' }, b: { folder: 'relative' }, c: 1 } });
  assert.deepEqual(saved, { version: 1, projects: { a: { folder: 'C:\\wiki', name: 'x' } } });
  assert.deepEqual(normalizeKnowledge(JSON.parse(JSON.stringify(saved))), saved);
});
