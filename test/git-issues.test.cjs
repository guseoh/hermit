// U7-A: GitHub Issue 읽기 IPC(main/ipc/git-issues.cjs) 단위 시험(가짜 gh 주입, 네트워크 없음).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createIssueReader } = require('../main/ipc/git-issues.cjs');

test('listIssues: 성공 시 저장소별 캐시 저장, auth 실패 시 이전 목록 + stale 유지, 잘못된 url 제거', async () => {
  let failAuth = false;
  let tick = 1000;
  const repoByCwd = {
    'C:\\repo-a': 'OwnerA/RepoX',
    'C:\\repo-b': 'OwnerB/RepoX'
  };
  const reader = createIssueReader({
    githubRepository: async cwd => repoByCwd[cwd] ?? null,
    now: () => ++tick,
    gh: async (_cwd, repo) => {
      if (failAuth) {
        const err = new Error('gh failed');
        err.stderr = 'To get started with GitHub CLI, please run:  gh auth login';
        throw err;
      }
      return JSON.stringify([
        {
          number: 12,
          title: '첫 Issue ' + repo + ' ' + 'x'.repeat(350),
          labels: Array.from({ length: 12 }, (_, i) => ({ name: 'L' + i })),
          updatedAt: '2026-12-07T00:00:00Z',
          url: `https://github.com/${repo}/issues/12`,
          author: { login: 'guseoh' }
        },
        {
          number: 13,
          title: '잘못된 URL',
          labels: [],
          updatedAt: '2026-12-07T00:00:00Z',
          url: 'https://evil.example/issues/13',
          author: { login: 'mallory' }
        },
        {
          number: 14,
          title: '다른 저장소 URL',
          labels: [],
          updatedAt: '2026-12-07T00:00:00Z',
          url: 'https://github.com/other/repo/issues/14',
          author: { login: 'mallory' }
        }
      ]);
    }
  });

  const resA = await reader.listIssues('C:\\repo-a');
  assert.equal(resA.repository, 'OwnerA/RepoX');
  assert.equal(resA.stale, false);
  assert.equal(resA.error, null);
  assert.equal(resA.issues.length, 1, '올바른 url의 Issue만 남는다');
  assert.equal(resA.issues[0].number, 12);
  assert.equal(resA.issues[0].title.length, 300);
  assert.equal(resA.issues[0].labels.length, 10);
  assert.equal(resA.issues[0].author, 'guseoh');

  const resB = await reader.listIssues('C:\\repo-b');
  assert.equal(resB.repository, 'OwnerB/RepoX');
  assert.equal(resB.issues[0].url, 'https://github.com/OwnerB/RepoX/issues/12');

  // 다음 호출이 auth 실패 → 저장소별 이전 목록 유지 + stale: true, error: 'auth'
  failAuth = true;
  const staleA = await reader.listIssues('C:\\repo-a');
  assert.equal(staleA.repository, 'OwnerA/RepoX');
  assert.equal(staleA.stale, true);
  assert.equal(staleA.error, 'auth');
  assert.equal(staleA.issues.length, 1);
  assert.equal(staleA.issues[0].url, 'https://github.com/OwnerA/RepoX/issues/12');

  const staleB = await reader.listIssues('C:\\repo-b');
  assert.equal(staleB.stale, true);
  assert.equal(staleB.error, 'auth');
  assert.equal(staleB.issues[0].url, 'https://github.com/OwnerB/RepoX/issues/12');
});

test('listIssues: no-gh, network, not-github 오류 분류와 예외 미발생', async () => {
  const noGh = createIssueReader({
    githubRepository: async () => 'a/b',
    gh: async () => { const e = new Error('spawn gh ENOENT'); e.code = 'ENOENT'; throw e; }
  });
  const r1 = await noGh.listIssues('C:\\r');
  assert.deepEqual([r1.stale, r1.error, r1.issues.length], [true, 'no-gh', 0]);

  const net = createIssueReader({
    githubRepository: async () => 'a/b',
    gh: async () => { const e = new Error('timeout'); e.stderr = 'dial tcp: lookup api.github.com: no such host'; throw e; }
  });
  const r2 = await net.listIssues('C:\\r');
  assert.deepEqual([r2.stale, r2.error, r2.issues.length], [true, 'network', 0]);

  const notGh = createIssueReader({
    githubRepository: async () => null,
    gh: async () => { throw new Error('should not call'); }
  });
  const r3 = await notGh.listIssues('C:\\plain');
  assert.deepEqual([r3.repository, r3.error, r3.issues.length], [null, 'not-github', 0]);
});

test('viewIssue: 본문 20KB, 댓글 마지막 5개 각 4KB 자르기 및 번호 검증', async () => {
  const comments = Array.from({ length: 8 }, (_, i) => ({
    author: { login: 'u' + i },
    createdAt: `2026-12-0${i + 1}T00:00:00Z`,
    body: `댓글${i}-` + '가'.repeat(2000)
  }));
  const reader = createIssueReader({
    githubRepository: async () => 'guseoh/hermit',
    now: () => 1700000000000,
    gh: async (_cwd, repo, args) => {
      assert.deepEqual(args, ['issue', 'view', '7', '--json', 'number,title,body,url,labels,comments']);
      return JSON.stringify({
        number: 7,
        title: '상세 이슈',
        body: '한글'.repeat(8000), // 48KB
        url: `https://github.com/${repo}/issues/7`,
        labels: [{ name: 'enhancement' }],
        comments
      });
    }
  });

  const bad = await reader.viewIssue('C:\\r', 0);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'invalid-number');

  const detail = await reader.viewIssue('C:\\r', 7);
  assert.equal(detail.ok, true);
  assert.equal(detail.repository, 'guseoh/hermit');
  assert.equal(detail.fetchedAt, 1700000000000);
  assert.ok(Buffer.byteLength(detail.body, 'utf8') <= 20 * 1024);
  assert.ok(detail.body.endsWith('…[잘림]'));
  assert.equal(detail.comments.length, 5);
  assert.deepEqual(detail.comments.map(c => c.author), ['u3', 'u4', 'u5', 'u6', 'u7']);
  for (const c of detail.comments) {
    assert.ok(Buffer.byteLength(c.body, 'utf8') <= 4 * 1024);
    assert.ok(c.body.endsWith('…[잘림]'));
  }
});
