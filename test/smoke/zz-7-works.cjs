// 7단계: 작업 하나에 세션 여럿(구현·리뷰·셸)을 붙여 왼쪽 목록에서 한데 보고, 같은 파일을 고친 두 세션에 양쪽 다 알린다. 끄면 흔적이 없다.
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[1].cwd);
  const was = await evaluate('hermitUi.get()');
  const works = () => evaluate('[...document.querySelectorAll("#side-next .sn-work")].map(node => [node.querySelector(".sn-text").textContent, node.querySelectorAll(".sn-stage").length, [...node.querySelectorAll(".sn-role")].map(role => role.textContent)])');
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate('hermitUi.set("next"); window.hermitControl?.close(); 0');
    await evaluate(`(async () => { window.__w7 = []; for (let i = 0; i < 3; i++) __w7.push(await newShellTab(${cwd}, workAreaFor())); return true; })()`);
    await waitFor(() => evaluate('__w7.every(pane => pane.running && pane.atPrompt === true)'), 'three shells');
    await evaluate(`(() => { const now = Date.now();
      __w7.slice(0, 2).forEach((pane, i) => { pane.launcher = i ? 'codex' : 'claude'; pane.runId = 'zz7-' + i;
        liveRuns.set('zz7-' + i, { id: 'zz7-' + i, agent: pane.launcher, hook: true, status: 'running', startedAt: now - 60000, lastEventAt: now, firstPrompt: i ? '재시도 리뷰' : '환불 재시도', prompt: { text: i ? '재시도 리뷰' : '환불 재시도' }, tools: [], files: [], turns: [], waits: [], edits: [{ path: ${cwd} + '\\\\src\\\\refund.js', at: now - i * 1000 }] }); });
      tasksSidebar(); return 0; })()`);

    // 같은 파일 경고: 두 줄 모두와 프로젝트 카드에. 추정이 아니면 '추정'이라고 쓰지 않는다.
    await waitFor(() => evaluate('document.querySelectorAll("#side-next .sn-overlap").length === 2'), 'overlap marks');
    assert.equal(await evaluate('document.querySelector("#side-next [data-act=overlap]").textContent'), '같은 파일 1');
    assert.match(await evaluate('document.querySelector("#side-next .sn-overlap").title'), /src\/refund\.js · /);
    await evaluate("hermitFeatures.set('editOverlap', false); 0");
    await waitFor(() => evaluate('!document.querySelector("#side-next .sn-overlap, #side-next [data-act=overlap]")'), 'overlap off');
    await evaluate("hermitFeatures.set('editOverlap', true); 0");

    await evaluate(`(() => { __w7.slice(0, 2).forEach(pane => { pane.hookState = 'working'; }); tasksSidebar(); return 0; })()`);

    // 묶기 전에는 묶음이 없고, 셋을 붙이면 한 묶음이 된다. 역할이 줄에 보인다.
    assert.deepEqual(await works(), []);
    await evaluate(`(() => { const items = terminalItems().filter(item => __w7.includes(item.pane)); window.__w7id = crypto.randomUUID();
      items.forEach(item => hermitWorkGroups.join(item, __w7id, ['build', 'review', 'shell'][__w7.indexOf(item.pane)])); hermitWorkGroups.rename(__w7id, '환불 재시도'); return 0; })()`);
    await waitFor(async () => (await works()).length === 1, 'work box');
    const [box] = await works();
    assert.equal(box[0], '환불 재시도');
    assert.equal(box[1], 3);
    assert.deepEqual([...box[2]].sort(), ['구현', '리뷰', '셸'].sort());
    await sleep(300);
    await shot('zz-7-work');
    // 접으면 상태 개수만 남는다.
    await evaluate('document.querySelector("#side-next .sn-work [data-act=work]").click(); 0');
    await waitFor(async () => (await works())[0]?.[1] === 0, 'folded');
    assert.equal(await evaluate('document.querySelector("#side-next .sn-work .sn-count[data-state=working]").textContent'), '2');
    await shot('zz-7-work-folded');
    await evaluate('document.querySelector("#side-next .sn-work [data-act=work]").click(); 0');
    await waitFor(async () => (await works())[0]?.[1] === 3, 'open again');
    // 메뉴: 세션 추가·역할·빼기. 하나를 빼면 둘이 남고, 저장본은 다시 읽어도 같다.
    const names = await evaluate('hermitWorkGroups.menu(terminalItems().find(item => item.pane === __w7[2]))[1].filter(Boolean).map(entry => entry[0])');
    for (const name of ['구현 세션 추가…', '리뷰 세션 추가…', '셸 추가', '이 세션의 역할', '작업에서 빼기']) assert.ok(names.includes(name), names.join());
    await evaluate('hermitWorkGroups.leave(terminalItems().find(item => item.pane === __w7[2])); 0');
    await waitFor(async () => (await works())[0]?.[1] === 2, 'left the work');
    assert.equal(await evaluate('Object.values(JSON.parse(localStorage.getItem("hermit-work-groups-v1")).sessions).filter(entry => entry.workId === __w7id).length'), 2);
    // '셸 추가'는 새 셸을 그 작업에 붙인다.
    await evaluate('Promise.resolve(hermitWorkGroups.menu(terminalItems().find(item => item.pane === __w7[0]))[1].find(entry => entry?.[0] === "셸 추가")[1]()).then(() => true)');
    await waitFor(async () => (await works())[0]?.[1] === 3, 'shell added');
    // 끄면 묶음과 메뉴가 사라지고 세션은 그대로다.
    await evaluate("hermitFeatures.set('workGroups', false); 0");
    await waitFor(async () => (await works()).length === 0, 'groups off');
    assert.equal(await evaluate('hermitWorkGroups.menu(terminalItems().find(item => item.pane === __w7[0]))'), null);
    await evaluate("hermitFeatures.set('workGroups', true); 0");
    // 설정의 선택 기능 카드: 다섯 개를 따로 켜고 끈다. 동작을 바꾸는 둘은 꺼진 채 시작한다.
    await evaluate("openAppSettings(); hermitSettingsHub.selectPage('work'); 0");
    await waitFor(() => evaluate('document.querySelectorAll("[data-feature]").length === 5'), 'feature switches');
    assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-feature]")].filter(input => !input.checked).map(input => input.dataset.feature)'), ['limitResume', 'sleep']);
    await evaluate('document.querySelector("[data-feature]").scrollIntoView({ block: "center" }); 0');
    await sleep(300);
    await shot('zz-7-features');
  } finally {
    await evaluate(`(async () => { document.getElementById('app-settings').close?.(); hermitFeatures.set('editOverlap', true); hermitFeatures.set('workGroups', true);
      for (const pane of [...panes.values()].filter(pane => window.__w7?.includes(pane) || hermitWorkGroups.workIdOf({ tab: pane.tab, task: pane.tab.task }) === window.__w7id)) await closeTab(pane.tab, { confirm: false });
      liveRuns.delete('zz7-0'); liveRuns.delete('zz7-1'); localStorage.removeItem('hermit-work-groups-v1'); return true; })()`).catch(() => {});
    await evaluate(`hermitUi.set(${JSON.stringify(was)}); 0`);
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
