// Task 07.2: 검토 패널 변경 보기 — 다른 폴더의 같은 이름 파일(REPORT.md 두 개)을 상위 경로로 구별하고,
// 누르면 가운데 diff 탭에 그 파일이 열리며 목록 선택이 남는다. 상태 글자 열, 묶음 접기, `변경` 탭의 개수.
module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, fixtures }) => {
  const repo = fixtures[1].cwd;
  const files = ['docs/a/REPORT.md', 'docs/b/REPORT.md'];
  for (const [index, file] of files.entries()) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), '# report ' + (index ? 'B' : 'A') + '\n');
  }
  const savedWidth = await evaluate('document.body.style.getPropertyValue("--results-custom")');
  const row = file => `byId("changes-list").querySelector('.change-file[data-file="${file}"]')`;
  try {
    await evaluate('(() => { const tab = sessionTabs.get(' + JSON.stringify(fixtures[1].id) + '); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); openReview("changes"); refreshGit(true); return true; })()');
    await waitFor(() => evaluate(row(files[0]) + ' && !!' + row(files[1])), 'both reports listed');
    assert.deepEqual(await evaluate(`[${row(files[0])}.querySelector(".change-folder").textContent, ${row(files[1])}.querySelector(".change-folder").textContent, ${row(files[1])}.querySelector(".change-code").textContent]`),
      ['docs/a', 'docs/b', '??']);

    // 두 번째 REPORT.md를 누르면 그 파일의 diff 탭이 가운데에 열리고, 목록에서 그 행이 선택으로 남는다.
    await evaluate(row(files[1]) + '.click(); 0');
    await waitFor(() => evaluate('workAreaFor().current?.diffEntry?.name === ' + JSON.stringify(files[1]) + ' && !!workAreaFor().current.host.querySelector(".diff-line.add")'), 'diff tab for docs/b');
    assert.match(await evaluate('workAreaFor().current.host.textContent'), /report B/);
    assert.equal(await evaluate(row(files[1]) + '.getAttribute("aria-current")'), 'true');
    assert.equal(await evaluate('byId("patch-review").hidden'), true, '오른쪽 미리보기는 보조 동작');

    // 새 파일 묶음을 접었다 편다.
    const heading = 'byId("changes-list").querySelector(".change-group[data-kind=new]")';
    await evaluate(heading + '.click(); 0');
    await waitFor(() => evaluate(heading + '?.getAttribute("aria-expanded") === "false" && !' + row(files[0])), 'group collapsed');
    await evaluate(heading + '.click(); 0');
    await waitFor(() => evaluate(heading + '?.getAttribute("aria-expanded") === "true" && !!' + row(files[0])), 'group expanded');
    assert.equal(await evaluate(row(files[1]) + '.getAttribute("aria-current")'), 'true', '다시 그려도 선택이 남는다');

    // 글자 탭 `변경`에 파일 수가 붙고, 도구 줄은 브랜치 없이 개수만 보인다(브랜치는 머리줄에 있다).
    // (앞 시나리오가 같은 저장소에 파일을 남길 수 있어 개수는 2 이상, 탭과 도구 줄이 같은지 본다.)
    const [tabCount, toolbar] = await evaluate('[byId("review-changes-count").textContent, byId("git-branch").textContent]');
    assert.ok(Number(tabCount) >= 2, tabCount);
    assert.match(toolbar, new RegExp('^파일 ' + tabCount + '( |$|\\+)'));
    // 좁은 패널에서도 탭 글자를 줄이지 않는다(넘치면 가로로 넘긴다).
    const fits = await evaluate('[...document.querySelectorAll(".review-tabs button")].map(b => b.scrollWidth <= b.clientWidth + 1)');
    assert.ok(fits.length >= 6 && fits.every(Boolean), '탭 글자가 잘리지 않는다(활동은 실행 안에 있어 6칸): ' + JSON.stringify(fits));
    await evaluate('document.body.style.setProperty("--results-custom", "520px"); true');
    await shot('9e-review-views');
  } finally {
    await evaluate(savedWidth ? 'document.body.style.setProperty("--results-custom", ' + JSON.stringify(savedWidth) + '); true' : 'document.body.style.removeProperty("--results-custom"); true').catch(() => {});
    await evaluate('(() => { const tabs = [...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(panel => [...panel.workArea.tabs]).filter(tab => tab.diffEntry?.name?.endsWith("REPORT.md")); return Promise.all(tabs.map(tab => closeDocumentTab(tab))).then(() => true); })()').catch(() => {});
    fs.rmSync(path.join(repo, 'docs'), { recursive: true, force: true });
  }
};
