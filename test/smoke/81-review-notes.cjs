// diff 줄별 리뷰 노트(renderer/git/review-notes-panel.mjs): 줄 선택 → 노트 저장 → 줄 아래 카드·목록·저장소별 보관 →
// 고치기 → 지우기. 80번 시나리오가 커밋한 commit-smoke.txt를 다시 고쳐 변경을 만든다(GitHub 게시는 하지 않는다).
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const repo = fixtures[1].cwd;
  fs.writeFileSync(path.join(repo, 'commit-smoke.txt'), 'commit box\nreview me\n');
  const file = '".change-file[data-file=\\"commit-smoke.txt\\"]"';
  await evaluate('(() => { const tab = sessionTabs.get(' + JSON.stringify(fixtures[1].id) + '); if (tab?.workArea) { activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); } openReview("changes"); refreshGit(true); return true; })()');
  await waitFor(() => evaluate('reviewCwd() === ' + JSON.stringify(repo) + ' && !!byId("changes-list").querySelector(' + file + ')'), 'changed file listed');
  // 앞 시나리오가 연 터미널이 포커스를 가져가 검토 폴더가 바뀌면 diff 열기가 취소될 수 있어, 이 작업 패널에 포커스를 두고 연다.
  // 파일 감시가 보낸 새로고침이 diff를 여는 중에 겹치면 선택이 풀릴 수 있어, 열릴 때까지 몇 번 다시 누른다.
  const patchReady = 'chosenPatch?.name === "commit-smoke.txt" && chosenPatch.order.length >= 2';
  for (let attempt = 0; attempt < 3 && !await evaluate(patchReady); attempt++) {
    await evaluate('byId("changes-list").querySelector(' + file + ')?.closest(".change-row").querySelector(".diff-preview").click(); 0');
    for (let wait = 0; wait < 15 && !await evaluate(patchReady); wait++) await new Promise(resolve => setTimeout(resolve, 200));
  }
  await waitFor(() => evaluate(patchReady), 'patch rows').catch(async error => {
    error.message += '\n' + await evaluate('JSON.stringify({ review: reviewCwd(), repo: ' + JSON.stringify(repo) + ', patch: chosenPatch?.name, rows: chosenPatch?.order?.length, focused: focusedPanel?.workArea?.current?.name })');
    throw error;
  });

  // 더한 줄 하나를 골라 노트를 단다.
  await evaluate('chosenPatch.order.find(entry => entry.text === "+review me").row.click(); 0');
  assert.equal(await evaluate('byId("add-review-note").disabled'), false);
  await evaluate('byId("add-review-note").click(); 0');
  await waitFor(() => evaluate('!!document.querySelector(".review-note-editor textarea")'), 'note editor');
  await evaluate('(() => { const input = document.querySelector(".review-note-editor textarea"); input.value = "이 줄을 확인해 주세요"; '
    + 'input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); return true; })()');
  await waitFor(() => evaluate('!!byId("patch-lines").querySelector(".review-note-card")'), 'inline note card');
  assert.equal(await evaluate('!!document.querySelector(".review-note-editor")'), false, '저장하면 입력칸이 닫힌다');
  assert.deepEqual(await evaluate('[byId("review-notes").hidden, byId("review-notes-count").textContent]'), [false, '리뷰 노트 1개']);
  const stored = JSON.parse(await evaluate('localStorage.getItem("workbench-review-notes-v1")'));
  const notes = Object.values(stored)[0];
  assert.equal(notes.length, 1);
  assert.equal(notes[0].file, 'commit-smoke.txt');
  assert.equal(notes[0].body, '이 줄을 확인해 주세요');
  await shot('81-review-note');

  // 고치기: 카드를 숨기고 입력칸을 열며, 저장하면 본문이 바뀐다.
  const card = 'byId("patch-lines").querySelector(".review-note-card")';
  await evaluate('[...' + card + '.querySelectorAll("button")].find(node => node.textContent === "고치기").click(); 0');
  await waitFor(() => evaluate('!!document.querySelector(".review-note-editor textarea")'), 'edit editor');
  await evaluate('(() => { const input = document.querySelector(".review-note-editor textarea"); input.value = "고친 노트"; '
    + '[...document.querySelectorAll(".review-note-editor button")].find(node => node.textContent === "저장").click(); return true; })()');
  await waitFor(() => evaluate(card + '?.textContent.includes("고친 노트") && !' + card + '.hidden'), 'edited note');

  // 지우기: 마지막 노트를 지우면 목록 패널이 숨는다.
  await evaluate('[...' + card + '.querySelectorAll("button")].find(node => node.textContent === "지우기").click(); 0');
  await waitFor(() => evaluate('byId("review-notes").hidden && !byId("patch-lines").querySelector(".review-note-card")'), 'note removed');
  assert.equal(await evaluate('localStorage.getItem("workbench-review-notes-v1")'), '{}');
};
