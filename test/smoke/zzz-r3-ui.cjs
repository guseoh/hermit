// 3차 분석 체감 UI(C1~C5)와 출력 중 DOM 쓰기 줄이기(A1·A2·B4) 스모크.
module.exports = async ({ ui, evaluate, waitFor, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  try {
    await evaluate(`newShellTab(${cwd}, workAreaFor()).then(p => { window.__r3ui = p; return true; })`);
    await waitFor(() => evaluate('__r3ui.running && __r3ui.atPrompt === true'), 'r3 ui shell');
    await evaluate('selectTab(__r3ui.tab, true); tasksSidebar(); 0');

    // C2: 도크 기본 접힘 이전 기록을 한 번 지웠다는 표시가 남는다.
    assert.equal(await evaluate('localStorage.getItem("hermit-dock-default-v3")'), '1');

    // C5(2026-12-22부터 머리줄로 합침).
    // 지금 터미널의 상태와 실행 시간은 머리줄 둘째 줄에 있고, 같은 정보를 되풀이하던 카드는 없다.
    await evaluate('openReview("results"); hermitReviewHeader.render(); 0');
    if (ui.next) {
      // 새 화면은 대상 줄에 이름만 두고, 상태와 시간은 왼쪽 줄과 패널 머리가 말한다.
      const target = await evaluate(`(() => { const n = document.querySelector('#review-task-header .review-target-pick'); return { name: n?.querySelector('strong')?.textContent, title: hermitSidePanel.title(terminalItems().find(i => i.pane === __r3ui)), shown: !!n && n.getBoundingClientRect().height > 0, card: !!byId('dock-session-card'), again: !!document.querySelector('#review-task-header .review-task-status') }; })()`);
      assert.deepEqual([target.name, target.shown, target.card, target.again], [target.title, true, false, false], JSON.stringify(target));
    } else {
    const line = await evaluate(`(() => { const n = document.querySelector('#review-task-header .review-task-status'); return { text: n?.textContent, shown: !!n && n.getBoundingClientRect().height > 0, card: !!byId('dock-session-card') }; })()`);
    assert.match(line.text, /·? ?(방금 시작|\d+분째)$/);
    assert.equal(line.shown, true);
    assert.equal(line.card, false);
    }

    // C1: 연결된 폴더가 없으면 변경 보기의 범위·필터 도구줄을 숨기고 안내만 보인다.
    await evaluate('setReview("changes"); noteChanges("연결된 폴더가 없습니다.", "no-folder", "안내"); 0');
    const empty = await evaluate(`(() => { const v = byId('changes-view'); const shown = sel => { const n = v.querySelector(sel); return !!n && getComputedStyle(n).display !== 'none'; };
      return { kind: v.dataset.empty, toolbar: shown(':scope > .changes-toolbar'), scope: shown('.review-scope-bar'), hint: v.querySelector('#changes-list .empty-hint')?.textContent }; })()`);
    assert.deepEqual(empty, { kind: 'no-folder', toolbar: false, scope: false, hint: '안내' });
    await evaluate('refreshGit(true); setReview("results"); 0');

    // C3: 같은 group의 알림은 한 장에 묶이고 '모아 보기'로 바뀐다.
    const grouped = await evaluate(`(() => {
      const group = name => ({ key: 'r3-test', item: name, summary: names => names.length + '개 터미널 · 시작 실패 · ' + names.join(', '), open: () => {} });
      toast('가 · 시작 실패', { kind: 'error', action: { label: '작업 열기', run: () => {} }, group: group('가') });
      toast('나 · 시작 실패', { kind: 'error', action: { label: '작업 열기', run: () => {} }, group: group('나') });
      const nodes = [...document.querySelectorAll('#toasts .toast[data-group="r3-test"]')];
      const out = { count: nodes.length, text: nodes[0]?.querySelector('.toast-text').textContent, action: nodes[0]?.querySelector('.toast-action').textContent };
      nodes.forEach(n => n.remove());
      return out;
    })()`);
    assert.deepEqual(grouped, { count: 1, text: '2개 터미널 · 시작 실패 · 가, 나', action: '모아 보기' });

    // C4: 왼쪽 목록의 에이전트 마크는 타일이고(26px), 상태 배지는 타일 위에 겹친다.
    const rowId = await evaluate('__r3ui.id');
    const tile = await evaluate(`(() => { const row = ${ui.row(rowId)}; const t = row.querySelector('.agent-tile').getBoundingClientRect();
      return { w: Math.round(t.width), h: Math.round(t.height) }; })()`);
    // 새 화면은 타일 없이 16px 마크만 두고 상태는 오른쪽 칸에 둔다.
    assert.deepEqual(tile, ui.next ? { w: 16, h: 16 } : { w: 26, h: 26 });

    // A1·A2·B4: 가려진 터미널이 출력하는 동안 '새 출력' 단추·도크 레일·상태 칩·작업 탭 설명을 같은 값으로 다시 쓰지 않는다.
    await evaluate(`newShellTab(${cwd}, workAreaFor()).then(p => { window.__r3bg = p; return true; })`);
    await waitFor(() => evaluate('__r3bg.running && __r3bg.atPrompt === true'), 'r3 background shell');
    await evaluate('selectTab(__r3ui.tab, true); 0');
    const churn = await evaluate(`(async () => {
      const counts = {};
      const observer = new MutationObserver(list => { for (const m of list) { if (m.target.closest?.('.xterm')) continue; const key = (m.target.id || m.target.className || m.target.nodeName) + ':' + (m.attributeName || m.type); counts[key] = (counts[key] || 0) + 1; } });
      observer.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
      for (let i = 0; i < 40; i++) { __r3bg.terminal.write('line ' + i + '\\r\\n'); await new Promise(r => setTimeout(r, 25)); }
      await new Promise(r => setTimeout(r, 300));
      observer.disconnect();
      const newOutput = Object.entries(counts).filter(([k]) => k.startsWith('terminal-new-output')).reduce((s, [, v]) => s + v, 0);
      return { newOutput, total: Object.values(counts).reduce((a, b) => a + b, 0) };
    })()`);
    console.log('R3 hidden-output mutations', JSON.stringify(churn));
    assert.ok(churn.newOutput <= 2, '가려진 출력 중 새 출력 단추 쓰기: ' + JSON.stringify(churn));
  } finally {
    await evaluate(`(async () => { for (const p of [window.__r3ui, window.__r3bg]) if (p && panes.has(p.id)) await closePane(p, { confirm: false }); delete window.__r3ui; delete window.__r3bg; return true; })()`).catch(() => {});
  }
};
