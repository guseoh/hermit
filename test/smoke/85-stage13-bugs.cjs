// UI 13단계 1차 버그 수정 검증:
// B1(.work-document flex 복구), B2(작업 탭 클릭 시 스크래치 유지), §2(탭 이름 중복 없음),
// §7(일괄 닫기 + 다시 열기), §8(노트 제목 추출).
module.exports = async ({ evaluate, waitFor, shot, assert, fixtures }) => {
  const repo = fixtures[0].cwd;

  // B1 + §8: 노트 열기 → .work-document가 flex이고 편집 영역이 높이를 채우며, '- 할 일 하나' 제목이 '할 일 하나'가 된다.
  await evaluate('(() => { newNote(); return true; })()');
  await waitFor(() => evaluate('!!document.querySelector(".note-workspace:not([hidden])")'), 'note workspace');
  const noteCheck = await evaluate(`(() => {
    const ws = document.querySelector(".note-workspace:not([hidden])");
    const fields = ws.querySelector(".note-fields");
    const display = getComputedStyle(ws).display;
    const editor = ws.querySelector(".note-source");
    editor.value = "- 할 일 하나\\n본문 내용";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    const title = document.querySelector(".floating-notes .work-tab[data-active=true] .work-tab-label")?.textContent
      ?? primaryPanel.workArea?.current?.name;
    return { display, wsH: ws.getBoundingClientRect().height, fieldsH: fields.getBoundingClientRect().height, title };
  })()`);
  assert.equal(noteCheck.display, 'flex', 'B1: .work-document는 flex여야 한다');
  assert.ok(noteCheck.fieldsH > noteCheck.wsH * 0.5, 'B1: 노트 편집 영역이 창 높이를 채워야 한다');
  assert.equal(noteCheck.title, '할 일 하나', '§8: 목록 기호가 제목에서 제거돼야 한다');
  // 닫아 정리
  await evaluate('(() => { const close = document.querySelector(".floating-notes .work-tab[data-active=true] button:last-child"); if (close) close.click(); return true; })()');
  // T13: 노트 폴더가 없는 임시 메모에 글이 있으면 닫을 때 저장할지 묻는다 → 버리기. 대화상자를 열어 둔 채 넘어가면 이후 시나리오의 키보드 포커스를 가둔다.
  await waitFor(() => evaluate('byId("confirm-dialog").open && byId("confirm-dialog").textContent.includes("임시 메모를 저장할까요")'), 'temporary note save prompt');
  await evaluate('byId("confirm-secondary").click(); 0');
  await waitFor(() => evaluate('!byId("confirm-dialog").open'), 'save prompt closed');

  // B2: 서랍에 셸이 열린 채 작업 탭을 클릭해도 서랍 화면이 숨지 않는다.
  // (새 스크래치 셸은 일반 탭으로 열리므로, 서랍은 영역 없이 연 셸로 채운다.)
  await evaluate('(setDrawer(true), openProfileTerminal(' + JSON.stringify(repo) + ', undefined, null)).then(() => true)');
  await waitFor(() => evaluate('dockTabs().length > 0 && !byId("floating-terminal").hidden'), 'scratch shell open');
  await evaluate('(() => { const tab = sessionTabs.get(' + JSON.stringify(fixtures[0].id) + '); if (tab?.workArea) activateWorkAreaTab(tab); return true; })()');
  const b2 = await evaluate(`(() => {
    const tab = dockTabs().at(-1);
    return { floatingHidden: byId("floating-terminal").hidden, hostHidden: tab.host.hidden, activeChip: !!byId("scratch-tabs").querySelector('.scratch-tab[data-active=true]') };
  })()`);
  assert.equal(b2.floatingHidden, false);
  assert.equal(b2.hostHidden, false, 'B2: 작업 탭 클릭 뒤에도 스크래치 셸 화면이 보여야 한다');
  assert.equal(b2.activeChip, true, 'B2: 스크래치 칩 강조가 유지돼야 한다');
  await shot('85-stage13-b2');
  await evaluate('closeWorkAreaItems(dockTabs()).then(() => { setDrawer(false); return true; })');
  await waitFor(() => evaluate('dockTabs().length === 0'), 'scratch closed');

  // §2 + §7: 같은 폴더에 셸 3개 열기 → 이름 중복 없음 → 가운데 닫고 새로 열면 빈 번호(2) 재사용 → 일괄 닫기 + 다시 열기.
  await evaluate(`(async () => {
    const area = workAreaFor();
    await newShellTab(${JSON.stringify(repo)}, area);
    await newShellTab(${JSON.stringify(repo)}, area);
    await newShellTab(${JSON.stringify(repo)}, area);
    return true;
  })()`);
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length >= 3'), '3 shells opened');
  const names3 = await evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).slice(-3).map(t => t.name)');
  assert.equal(new Set(names3).size, 3, '§2: 같은 탭바에서 이름이 겹치지 않아야 한다: ' + JSON.stringify(names3));
  assert.ok(/\s\d+$/.test(names3[1]) && /\s\d+$/.test(names3[2]), '§2: 겹칠 때 번호가 붙는다: ' + JSON.stringify(names3));

  // 가운데 탭 닫기 → 새 셸 → 방금 빈 번호 재사용
  const middleName = names3[1];
  await evaluate('closeTab(orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).slice(-2)[0], { confirm: false }).then(() => true)');
  await evaluate('newShellTab(' + JSON.stringify(repo) + ', workAreaFor()).then(() => true)');
  const afterReopenName = await evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).at(-1).name');
  assert.equal(afterReopenName, middleName, '§2: 닫은 뒤 가장 작은 빈 번호를 재사용한다');

  // §7: 셸 3개를 일괄 닫기(확인 없이 닫히고 토스트에 '다시 열기' 버튼이 뜬다)
  await evaluate('closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).slice(-3)).then(() => true)');
  await waitFor(() => evaluate('[...byId("toasts").querySelectorAll(".toast")].some(n => n.dataset.text === "탭 3개를 닫았습니다")'), 'reopen toast');
  const countBeforeReopen = await evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length');
  await evaluate('[...byId("toasts").querySelectorAll(".toast")].find(n => n.dataset.text === "탭 3개를 닫았습니다").querySelector(".toast-action").click(); 0');
  await waitFor(() => evaluate('orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).length === ' + (countBeforeReopen + 3)), 'shells reopened');
  // 정리
  await evaluate('closeWorkAreaItems(orderedAreaTabs(workAreaFor()).filter(t => t.panes && !t.task).slice(-3)).then(() => true)');
};
