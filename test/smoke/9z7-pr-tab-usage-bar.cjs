// 푸터 사용량 막대(수치 바로 앞, 남음/사용 전환 시 길이도 바뀜)와 PR 상세 작업 탭(재사용·저장소별 분리·파일 → diff 위치·조회 실패).
module.exports = async ({ evaluate, waitFor, sleep, shot, assert, profile }) => {
  // ── 푸터 사용량 막대 ──
  const prevSb = await evaluate('JSON.stringify(window.hermitStatusbar.getConfig())');
  await evaluate('window.hermitStatusbar.update({ compactUsage: false }); true');
  const nowSec = Math.floor(Date.now() / 1000);
  await evaluate(`window.hermitAgentUsage.setDataForTest({
    codex: { provider: 'codex', installed: true, plan: 'Plus', session: { usedPercent: 30, resetsAt: ${nowSec + 9000} }, weekly: { usedPercent: 80, resetsAt: ${nowSec + 300000} }, status: 'ok', reason: '', updatedAt: Date.now() },
    claude: { provider: 'claude', installed: true, plan: 'Pro', session: { usedPercent: 10, resetsAt: ${nowSec + 9000} }, weekly: null, status: 'ok', reason: '', updatedAt: Date.now() }
  }); true`);
  const part = id => `byId("usage-button").querySelector(".usage-agent[data-provider=${id}]")`;
  const fills = id => evaluate(`[...${part(id)}.querySelectorAll(".usage-mini-fill")].map(node => node.style.width)`);
  const mode = await evaluate('window.hermitAgentUsage.state.prefs.mode');
  const expect = (used, current) => (current === 'remaining' ? 100 - used : used) + '%';
  assert.deepEqual(await fills('codex'), [expect(30, mode), expect(80, mode)]);
  // 막대는 수치 바로 앞, 같은 줄(같은 칸 안).
  const layout = await evaluate(`(() => { const five = ${part('codex')}.querySelector('.usage-5h');
    const pct = five.querySelector('.usage-pct').getBoundingClientRect(); const bar = five.querySelector('.usage-mini-bar').getBoundingClientRect();
    const footer = byId('agent-usage').getBoundingClientRect();
    return { before: bar.right <= pct.left + 0.5 && bar.top >= pct.top - 0.5 && bar.bottom <= pct.bottom + 0.5, inside: bar.bottom <= footer.bottom + 0.5 && pct.top >= footer.top - 0.5, width: bar.width }; })()`);
  assert.ok(layout.before, '막대가 수치 바로 앞, 같은 줄에 있다 ' + JSON.stringify(layout));
  assert.ok(layout.inside, '막대와 수치가 상태바 높이 안에 있다 ' + JSON.stringify(layout));
  assert.ok(layout.width >= 30, '막대 너비 ' + layout.width);
  // 주간 미조회(—)는 빈 트랙.
  assert.equal(await evaluate(`${part('claude')}.querySelector('.usage-week .usage-mini-bar').dataset.empty`), 'true');
  assert.equal(await evaluate(`${part('claude')}.querySelector('.usage-week .usage-pct').textContent`), '—');
  await shot('9z7-usage-bars');

  // 남음/사용 전환: 숫자와 막대 길이가 함께 바뀐다.
  await sleep(350);
  await evaluate('byId("usage-button").click(); 0');
  await waitFor(() => evaluate('byId("agent-usage-popover").matches(":popover-open")'), 'usage popover open');
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  const flipped = mode === 'remaining' ? 'used' : 'remaining';
  assert.deepEqual(await fills('codex'), [expect(30, flipped), expect(80, flipped)]);
  assert.deepEqual(await evaluate(`[...${part('codex')}.querySelectorAll(".usage-pct")].map(node => node.textContent)`), [expect(30, flipped), expect(80, flipped)]);
  await evaluate('byId("agent-usage-popover").querySelector(".usage-mode-btn").click(); 0');
  assert.deepEqual(await fills('codex'), [expect(30, mode), expect(80, mode)]);
  await evaluate('byId("agent-usage-popover").hidePopover(); 0');
  await evaluate(`window.hermitStatusbar.update(${prevSb}); true`);

  // ── PR 상세 작업 탭 ──
  const cwd = JSON.stringify(profile);
  await evaluate(`(() => {
    const diff = ['diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1 +1 @@', '-old', '+new',
      ...Array.from({ length: 120 }, (_, i) => ' filler ' + i),
      'diff --git a/docs/b.md b/docs/b.md', 'new file mode 100644', '--- /dev/null', '+++ b/docs/b.md', '@@ -0,0 +1 @@', '+문서'].join('\\n');
    window.__prCalls = [];
    window.hermitPrTab.setDataForTest(({ repository, number, mode }) => {
      window.__prCalls.push(repository + '#' + number + ':' + mode);
      if (repository === 'broken/repo') return Promise.reject(new Error('PR 상세 정보를 가져오지 못했습니다.'));
      if (mode === 'combined') return diff;
      return { number, title: repository + ' 제목', body: '한글 본문\\n둘째 줄', author: { login: 'me' }, state: 'OPEN', isDraft: false,
        baseRefName: 'main', headRefName: 'feat/x', reviewDecision: 'REVIEW_REQUIRED', additions: 2, deletions: 1,
        files: [{ path: 'src/a.js', additions: 1, deletions: 1 }, { path: 'docs/b.md', additions: 1, deletions: 0 }],
        reviews: [{ author: { login: 'rev' }, state: 'CHANGES_REQUESTED', body: '수정해 주세요' }],
        statusCheckRollup: [{ name: 'ci', conclusion: 'SUCCESS' }, { name: 'lint', conclusion: 'FAILURE' }] };
    });
    return true; })()`);
  const prTabs = 'allWorkAreaTabs().filter(tab => tab.pullRequestTab)';
  await evaluate(`openPullRequestTab({ cwd: ${cwd}, repository: 'owner/repo', number: 7, title: '목록 제목' }); true`);
  await waitFor(() => evaluate(`${prTabs}.length === 1 && ${prTabs}[0].host.querySelector('.pr-tab-file') !== null`), 'PR tab loaded');
  const tab = `${prTabs}[0]`;
  assert.equal(await evaluate(`${tab}.workArea.current === ${tab}`), true, 'PR 탭이 활성 탭');
  assert.equal(await evaluate(`${tab}.host.querySelector('.pr-tab-title').textContent`), '#7 owner/repo 제목');
  assert.match(await evaluate(`${tab}.host.querySelector('.pr-tab-meta').textContent`), /열림 · me · feat\/x → main · 검토 대기 · \+2 −1/);
  assert.equal(await evaluate(`${tab}.host.querySelectorAll('.pr-tab-check[data-tone=fail]').length`), 1);
  assert.equal(await evaluate(`${tab}.host.querySelector('.pr-tab-review-body').textContent`), '수정해 주세요');
  assert.equal(await evaluate(`describeWorkTab(${tab})`), null, '배치 저장에 남지 않는 임시 탭');
  await shot('9z7-pr-tab-top');

  // 같은 PR을 다시 열면 같은 탭(새로 조회하지 않음), 저장소가 다르면 같은 번호라도 새 탭.
  const callsBefore = await evaluate('window.__prCalls.length');
  await evaluate(`openPullRequestTab({ cwd: ${cwd}, repository: 'OWNER/repo', number: 7 }); true`);
  assert.equal(await evaluate(`${prTabs}.length`), 1, '같은 PR은 기존 탭 재사용');
  assert.equal(await evaluate('window.__prCalls.length'), callsBefore);
  await evaluate(`openPullRequestTab({ cwd: ${cwd}, repository: 'fork/repo', number: 7 }); true`);
  await waitFor(() => evaluate(`${prTabs}.length === 2`), 'second repo PR tab');
  assert.deepEqual(await evaluate(`${prTabs}.map(item => item.name)`), ['PR #7', 'repo #7'], '같은 번호의 다른 저장소 탭은 이름으로 구별된다');

  // 파일을 누르면 전체 diff를 불러와 그 파일 구역으로 이동한다.
  await evaluate(`activateWorkAreaTab(${tab}); true`);
  await evaluate(`[...${tab}.host.querySelectorAll('.pr-tab-file')].find(row => row.title.startsWith('docs/b.md')).click(); true`);
  await waitFor(() => evaluate(`${tab}.host.querySelector('.pr-diff-file[data-current]')?.dataset.file === 'docs/b.md'`), 'jump to file in diff');
  assert.equal(await evaluate(`${tab}.host.querySelectorAll('.pr-diff-file').length`), 2);
  assert.equal(await evaluate(`${tab}.host.querySelector('.pr-diff-line[data-kind=add]').textContent`), '+new');
  const visible = await evaluate(`(() => { const body = ${tab}.host.querySelector('.pr-tab-body').getBoundingClientRect();
    const box = ${tab}.host.querySelector('.pr-diff-file[data-current]').getBoundingClientRect(); return box.top >= body.top - 1 && box.top < body.bottom; })()`);
  assert.ok(visible, '선택한 파일 구역이 화면 안으로 스크롤된다');
  await shot('9z7-pr-tab');

  // 조회 실패는 탭 안에 한 줄로 보인다(대화상자 없음).
  await evaluate(`openPullRequestTab({ cwd: ${cwd}, repository: 'broken/repo', number: 1 }); true`);
  await waitFor(() => evaluate(`${prTabs}.find(item => item.repository === 'broken/repo')?.host.querySelector('.pr-tab-error')?.textContent.includes('가져오지 못했습니다')`), 'PR tab error');
  assert.equal(await evaluate('byId("workbench-tools-dialog").open'), false);

  // 정리: 테스트 데이터 해제, 탭 닫기.
  for (let index = 0; index < 3; index++) await evaluate(`(() => { const item = ${prTabs}[0]; return item ? closeDocumentTab(item).then(() => true) : true; })()`);
  assert.equal(await evaluate(`${prTabs}.length`), 0);
  assert.equal(await evaluate('window.hermitPrTab.tabs.size'), 0);
  await evaluate('window.hermitPrTab.setDataForTest(null); delete window.__prCalls; true');
};
