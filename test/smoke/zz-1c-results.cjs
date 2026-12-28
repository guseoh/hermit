// 결과의 의미와 검토 대상(재설계 U09·U13·U15·U16).
module.exports = async ({ evaluate, waitFor, sleep, shot, assert }) => {
  await evaluate('openShellRecords(false); localStorage.removeItem("hermit-shell-records-v1"); true'); // 앞 시험이 펴 둔 기록을 접는다
  // 왼쪽 칸은 검토할 터미널, 오른쪽 칸은 입력할 터미널.
  const ids = await evaluate(`(async () => { const cwd = tasks[0].cwd, one = await newShellTab(cwd); const two = await newSplitTerminal(one.tab.workArea.panel, 'right', cwd, 'shell'); return { '검토할 작업': one.id, '입력할 작업': two.id }; })()`);
  for (const id of Object.values(ids)) await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.atPrompt === true`), '프롬프트', 30000);
  const pick = name => `panes.get(${JSON.stringify(ids[name])})`;
  const seed = (name, rows) => evaluate(`(() => { const p = ${pick(name)}; p.records = ${JSON.stringify(rows)}.map((r, i) => ({ id: p.id + i, text: r[0], label: r[0], command: r[0], output: r[1], ok: r[2], exitCode: r[2] ? 0 : 1, duration: 12, at: Date.now() - i * 1000, sourceCwd: p.cwd, selected: false })); return p.records.length; })()`);
  await seed('검토할 작업', [['cd one', '', true], ['npm test', 'FAIL a.test.js', false], ['cd two', '', true]]);
  await seed('입력할 작업', [['cd three', '', true]]);
  const focus = name => evaluate(`(() => { const p = ${pick(name)}; activateWorkAreaTab(p.tab); selectPane(p, true); return true; })()`);
  await focus('검토할 작업');
  await evaluate('openReview("results"); setReview("results"); renderResults(); window.hermitTopBar.refreshCmdChip(); true');
  const read = () => evaluate(`({ badge: byId("review-results-count").textContent, rows: byId("commands").querySelectorAll(".result-row").length,
    empty: [...byId("commands").querySelectorAll(".rp-empty")].map(n => n.textContent), head: byId("commands").querySelector(".shell-records-toggle")?.textContent ?? "",
    chip: byId("status-cmd-chip").hidden, boxes: [...byId("commands").querySelectorAll("input[type=checkbox]")].filter(n => n.getClientRects().length).length,
    target: document.querySelector(".review-target-pick small")?.textContent ?? "" })`);

  let now = await read();
  assert.equal(now.badge, '', '셸 기록만 있으면 작업 결과 수는 없다');
  assert.deepEqual([now.rows, now.head, now.empty], [0, '셸 기록 3건 · 실패 1', []], '셸 기록이 있으면 중복 빈 안내를 표시하지 않는다');
  assert.equal(now.chip, true, '성공한 cd는 하단에 올리지 않는다');
  await evaluate('byId("commands").querySelector(".shell-records-toggle").click(); true');
  now = await read();
  assert.deepEqual([now.rows, now.boxes], [3, 0], '펼치면 행이 보이고 체크박스는 선택 전에는 없다');
  assert.equal(await evaluate('byId("commands").innerText.includes("exit 0") || byId("commands").innerText.includes("성공")'), false);
  await evaluate('byId("commands").querySelector("[data-status=failed] .result-open").click(); true');
  assert.equal(await evaluate('byId("commands").querySelector("[data-status=failed] .result-card-output").getClientRects().length > 0'), true, '실패 보기가 출력을 편다');
  await shot('zz-1c-results.png');
  await evaluate('[...byId("commands").querySelectorAll(".shell-records-head button")].find(b => b.textContent === "선택").click(); true');
  assert.equal((await read()).boxes, 3, '선택을 누르면 체크박스가 보인다');
  await evaluate('[...byId("commands").querySelectorAll(".shell-records-head button")].find(b => b.textContent === "선택 끝내기").click(); true');

  // 검토를 고정하고 다른 칸에 입력한다. 정리는 고정한 터미널에만 닿아야 한다.
  await evaluate('document.querySelector(".review-target-pin").click(); true');
  await focus('입력할 작업');
  await waitFor(async () => /^입력 #\d+ · 검토 #\d+$/.test((await read()).target), '입력과 검토 대상 표시');
  assert.equal(await evaluate('document.querySelector(".review-target-pin").textContent'), '고정 해제');
  assert.equal((await read()).head, '셸 기록 3건 · 실패 1', '다른 칸에 입력해도 고정한 터미널의 기록이다');
  await shot('zz-1c-pinned.png');
  const menu = label => evaluate(`(async () => { byId("commands").querySelector(".shell-records-more").click(); await new Promise(r => setTimeout(r, 80));
    const item = [...document.querySelectorAll("[role=menuitem], .context-menu button")].find(n => n.textContent.includes(${JSON.stringify(label)})); item?.click(); return Boolean(item); })()`);
  const counts = () => evaluate(`[${pick('검토할 작업')}, ${pick('입력할 작업')}].map(p => [p.records.length, p.records.filter(r => r.hidden).length])`);
  assert.equal(await menu('이 목록에서 숨기기'), true);
  assert.deepEqual(await counts(), [[3, 3], [1, 0]]);
  await evaluate('[...document.querySelectorAll(".toast-action")].find(n => n.textContent === "실행 취소").click(); true');
  assert.deepEqual(await counts(), [[3, 0], [1, 0]], '숨김은 되돌릴 수 있다');
  await evaluate(`(() => { const p = ${pick('검토할 작업')}; toggleResultPin(p, p.records[1]); return true; })()`);
  assert.equal(await menu('기록 삭제'), true);
  await waitFor(() => evaluate('[...document.querySelectorAll("dialog[open]")].some(d => d.innerText.includes("보관한 결과 1건은 남습니다"))'), '삭제 확인');
  assert.deepEqual(await counts(), [[3, 0], [1, 0]], '묻는 동안에는 지우지 않는다');
  await evaluate('[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent === "2건 삭제").click(); true');
  await sleep(150);
  assert.deepEqual(await counts(), [[1, 0], [1, 0]], '보관한 것과 다른 터미널의 기록은 남는다');

  // 고정한 터미널이 닫혀도 다른 터미널을 대신 보여 주지 않는다.
  await evaluate(`closeTab(${pick('검토할 작업')}.tab); true`);
  await waitFor(() => evaluate('document.querySelector(".review-task-header").innerText.includes("닫힘")'), '닫힌 고정 표시');
  assert.equal((await read()).rows, 0);
  assert.equal(await evaluate('reviewCwd() == null && !!document.querySelector("#review-task-header .review-reselect")'), true, '고정 종료 후에는 대체 폴더에 쓰지 않고 직접 고른다');
  await evaluate('window.hermitReviewPin.unpin(); resultPins = []; localStorage.removeItem(resultPinsKey); true');

  // 시작할 때 묶음 파일보다 먼저 그리라고 해도 오류를 내지 않고, 이미 그린 것을 지우지 않는다.
  const early = await evaluate(`(() => { const { hermitRunPanel, hermitResultModel } = window; const list = byId('commands'), before = list.childElementCount; delete window.hermitRunPanel; delete window.hermitResultModel;
    try { renderResults(); return list.childElementCount === before ? 'ok' : '지워짐'; } catch (error) { return error.message; } finally { Object.assign(window, { hermitRunPanel, hermitResultModel }); } })()`);
  assert.equal(early, 'ok');

  // 결과 탭을 열어 둔 채 답이 오면 맨 위 요약이 바로 바뀐다(탭을 다시 열지 않아도).
  await focus('입력할 작업');
  await evaluate(`(() => { const p = ${pick('입력할 작업')}; Object.assign(p, { agentState: 'started', agentName: 'claude', runId: 'smoke-reply' });
    window.__reply = (text, at) => trackRun({ id: 'smoke-reply', paneId: p.id, agent: 'claude', status: 'done', prompt: '요청', tools: [], startedAt: at, lastEventAt: at, reply: { text, at } });
    __reply('첫 번째 답', Date.now()); renderResults(); return true; })()`);
  const answer = () => evaluate('byId("commands").querySelector(".rp-result .rp-answer")?.textContent ?? null');
  await waitFor(async () => await answer() === '첫 번째 답', '요약에 답');
  await evaluate('document.querySelector(".rp-return-toggle").click();0');
  assert.equal(await evaluate('document.querySelectorAll(".rp-return-row").length'), 3);
  await evaluate('document.querySelector(".rp-return [data-act=summary-log]").click();0');
  assert.match(await evaluate('document.querySelector(".rp-return-log").textContent'), /로그가 없습니다/);
  await shot('zz-summary-return');
  await evaluate('document.querySelector(".rp-return [data-act=summary-read]").click();0');
  assert.equal(await evaluate('document.querySelector(".rp-return-toggle").getAttribute("aria-expanded")'), 'false');
  await evaluate(`__reply('두 번째 답', Date.now()); true`);
  await waitFor(async () => await answer() === '두 번째 답', '열어 둔 요약이 새 답으로 바뀐다', 3000);
  assert.match(await evaluate('document.querySelector(".rp-return-toggle").textContent'), /새 답변/);
  await evaluate(`liveRuns.get('smoke-reply').files = [{path:'demo.js'}]; renderResults(); document.querySelector('.rp-return-toggle').click(); 0`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.rp-return-row[data-changed]')].map(b=>b.dataset.act)`), ['commit']);
  await shot('zz-return-delta');
  await evaluate(`(() => { const p = ${pick('입력할 작업')}; liveRuns.delete('smoke-reply'); Object.assign(p, { agentState: undefined, agentName: null, runId: undefined }); delete window.__reply; tasksSidebar(); return true; })()`);
};
