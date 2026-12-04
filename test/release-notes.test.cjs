// 릴리스 본문 생성 스크립트(scripts/release-notes.cjs) 단위 테스트.
// PR 0개·1개·여러 개, 조회 실패 대체, 비공개 링크·개인정보 제거, 이전 릴리스 기준점 선택을 검증한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sanitizePublicText,
  extractPrSummary,
  parseSinceMarker,
  selectPreviousAnchor,
  buildReleaseNotes,
  generateReleaseNotes
} = require('../scripts/release-notes.cjs');

test('PR 0개일 때 마지막 커밋 제목으로 릴리스 본문을 만든다', async () => {
  const result = await generateReleaseNotes({
    version: '0.1.20',
    fetchPreviousAnchor: async () => ({ since: '2026-12-01T00:00:00.000Z', source: 'published_at' }),
    fetchMergedPrs: async () => [],
    getFallbackSubject: async () => '터미널 스크롤바를 얇게: 6px',
    getHeadCommitTime: async () => '2026-12-04T06:00:00Z'
  });
  assert.equal(result.usedFallback, true);
  assert.match(result.notes, /^Hermit 0\.1\.20/);
  assert.match(result.notes, /변경: 터미널 스크롤바를 얇게: 6px/);
  assert.match(result.notes, /<!-- hermit-since: 2026-12-04T06:00:00\.000Z -->/);
});

test('PR 1개일 때 PR 제목과 본문의 첫 요약 부분을 사용한다', async () => {
  const prBody = [
    '## Summary',
    '- 설정 화면에 현재 버전과 패치 내역 카드를 추가했습니다.',
    '- 업데이트 뒤 첫 실행에서 변경 내역을 한 번만 보여 줍니다.',
    '',
    '## Test plan',
    '- [x] npm test 통과',
    '- [x] node test/ui-smoke.cjs 통과'
  ].join('\n');

  const result = await generateReleaseNotes({
    version: '0.1.21',
    fetchPreviousAnchor: async () => ({ since: '2026-12-01T00:00:00.000Z', source: 'marker' }),
    fetchMergedPrs: async () => [{ title: '설정 앱 업데이트 정보 및 패치 내역 표시', body: prBody }],
    getFallbackSubject: async () => 'ignored',
    getHeadCommitTime: async () => '2026-12-04T06:30:00Z'
  });

  assert.equal(result.prsCount, 1);
  assert.equal(result.usedFallback, false);
  assert.match(result.notes, /변경: 설정 앱 업데이트 정보 및 패치 내역 표시/);
  assert.match(result.notes, /설정 화면에 현재 버전과 패치 내역 카드를 추가했습니다\./);
  assert.equal(result.notes.includes('Test plan'), false, '테스트 계획 섹션은 제외한다');
  assert.equal(result.notes.includes('npm test'), false);
});

test('PR 여러 개일 때 병합된 PR 제목 목록을 불릿으로 만든다', async () => {
  const result = await generateReleaseNotes({
    version: '0.1.22',
    fetchPreviousAnchor: async () => ({ since: '2026-12-01T00:00:00.000Z', source: 'marker' }),
    fetchMergedPrs: async () => [
      { title: '왼쪽 패널을 터미널 스타일로 정리', body: '긴 본문 A' },
      { title: 'Claude 사용량 스캐너 메모리 최적화', body: '긴 본문 B' },
      { title: '설정 앱 버전과 패치 내역 표시', body: '긴 본문 C' }
    ],
    getFallbackSubject: async () => 'ignored'
  });

  assert.equal(result.prsCount, 3);
  assert.match(result.notes, /주요 변경 사항:\n- 왼쪽 패널을 터미널 스타일로 정리\n- Claude 사용량 스캐너 메모리 최적화\n- 설정 앱 버전과 패치 내역 표시/);
  assert.equal(result.notes.includes('긴 본문 A'), false);
});

test('PR 조회가 실패해도 예외를 던지지 않고 마지막 커밋 제목으로 대체한다', async () => {
  const result = await generateReleaseNotes({
    version: '0.1.23',
    fetchPreviousAnchor: async () => { throw new Error('API rate limit exceeded'); },
    fetchMergedPrs: async () => { throw new Error('unreachable'); },
    getFallbackSubject: async () => '긴급 패치 커밋'
  });
  assert.equal(result.usedFallback, true);
  assert.equal(result.prsCount, 0);
  assert.match(result.notes, /변경: 긴급 패치 커밋/);
});

test('공개 릴리스 본문에서 비공개 저장소 링크·PR 번호·이메일·멘션을 제거한다', () => {
  const dirty = [
    'Fixes #42 참고 [비공개 문서](https://github.com/guseoh/hermit/pull/42)',
    '자세한 링크: https://github.com/guseoh/hermit/commit/abcdef123456',
    '문의 @guseoh 또는 dev@example.com (guseoh/hermit#99)',
    'Co-authored-by: Tester <tester@users.noreply.github.com>'
  ].join('\n');
  const cleaned = sanitizePublicText(dirty);
  assert.equal(cleaned.includes('github.com'), false);
  assert.equal(cleaned.includes('guseoh/hermit'), false);
  assert.equal(cleaned.includes('#42'), false);
  assert.equal(cleaned.includes('#99'), false);
  assert.equal(cleaned.includes('@guseoh'), false);
  assert.equal(cleaned.includes('example.com'), false);
  assert.equal(cleaned.includes('Co-authored-by'), false);
  assert.match(cleaned, /비공개 문서/);

  const notes = buildReleaseNotes({
    version: '0.1.24',
    prs: [{ title: '업데이트 개선 (#15) by @guseoh', body: 'https://github.com/guseoh/hermit/issues/15 수정' }]
  });
  assert.equal(notes.includes('github.com'), false);
  assert.equal(notes.includes('#15'), false);
  assert.equal(notes.includes('@guseoh'), false);
  assert.match(notes, /변경: 업데이트 개선 by/);
});

test('이전 릴리스 기준점은 숨김 주석(hermit-since)을 우선하고 없으면 published_at을 쓴다', () => {
  const withMarker = selectPreviousAnchor({
    body: 'Hermit 0.1.19\n\n변경: 테스트\n\n<!-- hermit-since: 2026-12-03T10:00:00Z -->',
    published_at: '2026-12-03T10:08:00Z'
  });
  assert.deepEqual(withMarker, { since: '2026-12-03T10:00:00.000Z', source: 'marker' });

  const withoutMarker = selectPreviousAnchor({
    body: 'Hermit 0.1.18\n\n변경: 이전 릴리스',
    published_at: '2026-12-02T09:00:00Z'
  });
  assert.deepEqual(withoutMarker, { since: '2026-12-02T09:00:00.000Z', source: 'published_at' });

  assert.equal(parseSinceMarker('주석 없음'), null);
  assert.equal(selectPreviousAnchor(null), null);
  assert.equal(extractPrSummary('## Summary\n\n핵심 요약\n\n---\n기타 내용'), '핵심 요약');
});
