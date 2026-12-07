// U1 스모크: 상태 아이콘(9종)·에이전트 타일(.agent-tile)·절전 위젯 3상태 및 메뉴·흑백 구분 확인.
module.exports = async ({ evaluate, waitFor, sleep, shot, assert }) => {
  // 1) 에이전트 타일과 상태 SVG 확인 + running은 회전하지 않음 확인
  assert.equal(await evaluate('typeof window.hermitGlyphs?.stateIconSvg === "function" && typeof window.hermitGlyphs?.agentTile === "function"'), true);
  assert.ok(await evaluate('!!document.querySelector("#terminal-rows .agent-tile")'), '왼쪽 목록에 agentTile 렌더링');
  const runningAnim = await evaluate(`(() => {
    const svg = window.hermitGlyphs.stateIconSvg('running');
    document.body.append(svg);
    const anim = getComputedStyle(svg).animationName;
    svg.remove();
    return anim;
  })()`);
  assert.equal(runningAnim, 'none', 'running 상태 아이콘은 회전하지 않는다');

  // 2) 절전 위젯 3상태(active coffee 노랑 / standby coffee 회색 / off moon 회색)와 메뉴
  const prevMode = await evaluate('localStorage.getItem("workbench-sleep-mode") || "off"');
  try {
    await evaluate('showSleepState({ mode: "always", active: true }); true');
    assert.equal(await evaluate('[byId("sleep-button").dataset.sleepState, byId("sleep-icon").querySelector("svg")?.dataset.iconName].join(":")'), 'active:coffee');
    await evaluate('byId("sleep-menu").showPopover(); true');
    await sleep(150);
    assert.equal(await evaluate('byId("sleep-menu").querySelectorAll(".sleep-option").length'), 3);
    assert.equal(await evaluate('byId("sleep-menu").querySelector(".sleep-menu-note")?.textContent.includes("화면은 꺼질 수 있습니다")'), true);
    await shot('u1-sleep-always-menu');

    await evaluate('showSleepState({ mode: "terminal", active: false }); true');
    assert.equal(await evaluate('[byId("sleep-button").dataset.sleepState, byId("sleep-icon").querySelector("svg")?.dataset.iconName].join(":")'), 'standby:coffee');
    await shot('u1-sleep-terminal-standby');

    await evaluate('showSleepState({ mode: "off", active: false }); true');
    assert.equal(await evaluate('[byId("sleep-button").dataset.sleepState, byId("sleep-icon").querySelector("svg")?.dataset.iconName].join(":")'), 'off:moon');
    await shot('u1-sleep-off-menu');
    await evaluate('byId("sleep-menu").hidePopover(); true');

    // 3) 흑백 변환본 캡처(모양만으로 상태 구별 확인)
    await evaluate('document.documentElement.style.filter = "grayscale(1)"; true');
    await shot('u1-grayscale');
    await evaluate('document.documentElement.style.filter = ""; true');
  } finally {
    await evaluate('document.documentElement.style.filter = ""; byId("sleep-menu").hidePopover?.(); true').catch(() => {});
    await evaluate(`setSleepMode(${JSON.stringify(prevMode)}).catch(() => {})`);
  }
};
