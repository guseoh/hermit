// UI 13단계-5: 터미널 결과 드래그 칠하기 선택·해제(§3)와 지연 미리보기(P3) 스모크 검증.
module.exports = async ({ ui, evaluate, waitFor, assert, shot }) => {
  await evaluate(`(() => {
    const pane = currentPane() ?? [...panes.values()][0];
    if (!pane) return false;
    selectTab(pane.tab, false);
    openReview("results");
    pane.records = Array.from({ length: 7 }, (_, i) => ({
      id: "drag-rec-" + i,
      label: "cmd-" + i,
      text: "cmd-" + i + "\\noutput-" + i,
      output: "output-" + i,
      ok: i !== 6,
      exitCode: i === 6 ? 2 : undefined,
      duration: i === 5 ? 3200 : 120,
      at: Date.now(),
      selected: false
    }));
    renderResults();
    return true;
  })()`);
  await ui.showRecords();
  await waitFor(() => evaluate('byId("commands").querySelectorAll(".result-row").length === 7'), '7 result rows');
  if (ui.next) {
    // 새 화면은 '선택'을 누르기 전에는 체크박스가 없고, 끌어도 골라지지 않는다.
    assert.equal(await evaluate('[...byId("commands").querySelectorAll(".result-row input[type=checkbox]")].filter(node => node.getClientRects().length).length'), 0, '고르기 전에는 체크박스가 없다');
  }

  // U4-D 결과 카드 머리 한 줄: 상태 SVG · 명령 · 종료 코드/시간, 바닥: 시각.
  const headInfo = i => evaluate(`(() => {
    const r = byId("commands").querySelectorAll(".result-row")[${i}];
    return [
      r.querySelector(".result-card-glyph svg.status-svg")?.getAttribute("viewBox"),
      r.querySelector(".command-line")?.textContent,
      r.querySelector(".command-exit")?.textContent,
      r.querySelector(".command-duration")?.textContent,
      r.querySelector(".command-time")?.textContent.replace(/[0-9]{2}:[0-9]{2}/, "HH:MM")
    ];
  })()`);
  if (ui.next) {
    // 새 화면의 줄은 판정(실패만 글자로)·명령·시각이다. 종료 코드와 걸린 시간은 펼친 상세에 있다.
    const row = i => evaluate(`(() => { const r = byId("commands").querySelectorAll(".result-row")[${i}]; return [r.querySelector(".result-card-glyph svg.status-svg")?.getAttribute("viewBox"), r.querySelector(".command-line").textContent, r.querySelector(".result-verdict").textContent, /^[0-9]{2}:[0-9]{2}$/.test(r.querySelector(".result-card-head-meta").textContent)]; })()`);
    assert.deepEqual([await row(0), await row(6)], [['0 0 16 16', 'cmd-0', '', true], ['0 0 16 16', 'cmd-6', '실패', true]]);
    const detail = i => evaluate(`(() => { const r = byId("commands").querySelectorAll(".result-row")[${i}]; r.querySelector(".result-open").click(); const text = r.innerText; r.querySelector(".result-open").click(); return text; })()`);
    assert.match(await detail(5), /종료 코드 0[\s\S]*3\.2s/);
    assert.match(await detail(6), /종료 코드 2[\s\S]*120ms/);
  } else {
  assert.deepEqual(await headInfo(0), ['0 0 16 16', 'cmd-0', 'exit 0', '120ms', 'HH:MM']);
  assert.deepEqual(await headInfo(5), ['0 0 16 16', 'cmd-5', 'exit 0', '3.2s', 'HH:MM']);
  assert.deepEqual(await headInfo(6), ['0 0 16 16', 'cmd-6', 'exit 2', '120ms', 'HH:MM']);
  }
  await ui.selecting(true);
  // 결과 카드(v4): 머리줄(상태 기호·판정·exit·시간)이 한 줄, 그 아래 명령 한 줄이다. 머리줄이 감겨 세 줄 이상이 되면 안 된다.
  const cards = await evaluate(`[...byId("commands").querySelectorAll(".command-body")].map(n => {
    const tops = [".result-card-glyph", ".result-verdict", ".result-card-head-meta"].map(s => n.querySelector(s)).filter(e => e?.childNodes.length).map(e => e.getBoundingClientRect().top); // 새 화면은 성공이면 판정 글자가 비어 있다
    return { h: Math.round(n.getBoundingClientRect().height), headSpread: Math.round(Math.max(...tops) - Math.min(...tops)) };
  })`);
  assert.ok(cards.every(c => c.h <= 48 && c.headSpread <= 6), '카드는 머리줄 한 줄 + 명령 한 줄: ' + JSON.stringify(cards));
  // 두 개를 고르면 아래 선택 막대가 나타난다(스크린샷용). 다음 확인 전에 풀어 둔다.
  const pick = on => evaluate('(() => { const pane = currentPane() ?? [...panes.values()][0]; pane.records.forEach((r, i) => { r.selected = ' + on + ' && (i === 1 || i === 2); }); renderResults(); return !byId("results-actions").hidden; })()');
  assert.equal(await pick(true), true, '고르면 선택 막대');
  await shot('89-results-rows');
  assert.equal(await pick(false), false, '안 고르면 막대 없음');

  // P3: 접힌 미리보기는 <pre>가 아직 없다.
  assert.equal(await evaluate('byId("commands").querySelectorAll(".command-preview pre").length'), 0, 'P3: 펼치기 전에는 <pre>가 없어야 한다');

  const paintDrag = (fromIdx, toIdx) => evaluate(`(() => {
    const rows = [...byId("commands").querySelectorAll(".result-row")];
    const startEl = rows[${fromIdx}].querySelector(".command");
    const r1 = startEl.getBoundingClientRect();
    const r2 = rows[${toIdx}].querySelector(".command").getBoundingClientRect();
    const x1 = r1.left + 12, y1 = r1.top + r1.height / 2;
    const x2 = r2.left + 12, y2 = r2.top + r2.height / 2;
    startEl.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, buttons: 1, isPrimary: true, pointerId: 1, clientX: x1, clientY: y1 }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 0, buttons: 1, isPrimary: true, pointerId: 1, clientX: x2, clientY: y2 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, buttons: 0, isPrimary: true, pointerId: 1, clientX: x2, clientY: y2 }));
    return true;
  })()`);

  // 1~3번 행을 한 번 드래그해 칠하기 선택.
  await paintDrag(1, 3);
  await waitFor(() => evaluate('byId("commands").querySelectorAll(".result-row[data-selected=true]").length === 3'), '3 rows painted selected');
  assert.equal(await evaluate('byId("selected-count").textContent'), '3개 선택');

  // 같은 범위를 다시 드래그해 해제.
  await paintDrag(1, 3);
  await waitFor(() => evaluate('byId("commands").querySelectorAll(".result-row[data-selected=true]").length === 0'), '3 rows painted unselected');

  // Ctrl+A 전체 선택 → Esc 해제
  await evaluate('byId("commands").querySelector(".result-row").focus(); byId("commands").dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true })); 0');
  assert.equal(await evaluate('byId("commands").querySelectorAll(".result-row[data-selected=true]").length'), 7);
  await evaluate('byId("commands").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); 0');
  assert.equal(await evaluate('byId("commands").querySelectorAll(".result-row[data-selected=true]").length'), 0);
  await ui.selecting(false);
};
