// T10: 모델·추론 메뉴를 실제 마우스·키보드 사건으로 고른다. 두 경로가 같은 결과를 내고, 더블클릭·연타·누르고 있는 Enter에도
// 설정 적용은 한 번만 나간다. 메뉴는 열릴 때 고른 항목에 초점을 두고, 적용·Esc 뒤 초점은 원래 단추로 돌아온다.
module.exports = async ({ command, evaluate, assert, fixtures, sleep, waitFor, shot }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  // 같은 메뉴가 이전 화면에서는 에이전트 띠에, 새 화면에서는 패널 머리에 붙는다. 두 자리에서 같은 결과를 내야 한다.
  const next = await evaluate('Boolean(window.hermitUi?.isNext())');
  const [trigger, pop, triggerClass] = next ? ['.ph-model', '.ph-popover', 'ph-model'] : ['.agent-strip-model', '.agent-strip-popover', 'agent-strip-chip agent-strip-model'];
  const click = async (point, count = 1) => {
    for (let n = 1; n <= count; n++) for (const type of ['mousePressed', 'mouseReleased'])
      await command('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: n });
  };
  const key = async (name, { repeat = 0 } = {}) => {
    const info = { Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, ' ': { code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
      ArrowRight: { code:'ArrowRight', windowsVirtualKeyCode:39 }, ArrowDown: { code: 'ArrowDown', windowsVirtualKeyCode: 40 }, Escape: { code: 'Escape', windowsVirtualKeyCode: 27 } }[name];
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: name, ...info });
    for (let i = 0; i < repeat; i++) await command('Input.dispatchKeyEvent', { type: 'keyDown', key: name, autoRepeat: true, ...info });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: info.code, windowsVirtualKeyCode: info.windowsVirtualKeyCode });
  };
  const at = selector => evaluate(`(()=>{const el=__t10.root().querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block:'nearest'}); const r=__t10.vis(el); return r.ok?{x:r.x,y:r.y}:null;})()`);
  // 새 화면의 머리는 칸이 480px보다 좁으면 모델 단추를 ⋯ 메뉴로 옮긴다. 단추를 재는 시험이므로 창을 넓힌다.
  if (next) await command('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async()=>{
    const strip=hermitAgentStrip,dock=hermitComposerDock,ms=hermitModelSwitch;
    const pane=await newShellTab(${cwd},workAreaFor());
    window.__t10={pane,root:()=>${next}?pane.tab.workArea.panel:pane.section,prior:[strip.isEnabled(),dock.isOpen()],apply:ms.applyTerminalConfig,calls:[],vis:${require('../visible-control.cjs')},
      caps:hermitComposerBar.capsCache.get('codex')};
    strip.setEnabled(true); dock.setOpen(false);
    ms.applyTerminalConfig=(p,patch)=>{__t10.calls.push(patch);};
    Object.assign(pane,{agentName:'codex',agentState:'started',nextModel:null,nextEffort:null});
    hermitSessions.setForTest(pane.id,{provider:'codex',model:'gpt-5.4'});
    hermitComposerBar.capsCache.set('codex',{model:{supported:true},effort:{supported:true,values:['low','medium','high']}});
    strip.syncPane(pane);if(${next})hermitPaneHead.sync(pane.tab.workArea);
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return true;
  })()`);
  const state = () => evaluate(`(()=>{const pop=__t10.root().querySelector('${pop}'),a=document.activeElement;
    return {open:pop.matches(':popover-open'),calls:__t10.calls.length,focus:a.dataset.modelId??a.dataset.effort??a.className,
      model:pop.querySelector('[data-model-id][data-active=true]')?.dataset.modelId??null,effort:pop.querySelector('.cmp-effort-btn[aria-pressed=true]')?.dataset.effort??null};})()`);
  try {
    // ── 마우스 ──
    await click(await at(trigger));
    // 첫 조회 중 보이는 기본 목록과 이후 CLI 목록은 서로 다를 수 있다.
    const loaded = () => waitFor(()=>evaluate(`!__t10.root().querySelector("${pop} .cmp-model-list .cmp-pop-title").textContent.includes("조회 중")`),'model catalog',30000);
    await loaded();
    let s = await state();
    assert.equal(s.open, true, 'mouse open');
    await shot('v3-model-summary');
    assert.equal(s.focus, 'cmp-model-toggle');
    await click(await at('.cmp-model-toggle'));
    s = await state();
    assert.equal(s.focus, '', 'mouse open focuses chosen row (CLI 기본값 행 data-model-id="")');
    await shot('v3-model-list');
    await click(await at('.cmp-effort-btn[data-effort=high]'), 2);                 // 더블클릭
    const models = await evaluate(`[...__t10.root().querySelectorAll('${pop} [data-model-id]')].map(r=>r.dataset.modelId).filter(Boolean)`);
    assert.ok(models.length >= 2, 'models ' + models);
    // 행 선택 직후 목록이 접히므로 같은 좌표는 터미널을 가리킨다. 다시 펼쳐 동일 ID를 재선택한다.
    for (let n = 0; n < 2; n++) {
      if (n) await click(await at('.cmp-model-toggle'));
      await click(await at(`[data-model-id="${models[0]}"]`));
      assert.equal((await state()).focus, 'cmp-model-toggle');
    }
    s = await state();
    assert.deepEqual([s.model, s.effort, s.calls], [models[0], 'high', 0], 'mouse draft');
    const apply = await evaluate(`(()=>{const b=[...__t10.root().querySelectorAll('.cmp-model-actions button')].find(b=>['다음 시작에 적용','적용'].includes(b.textContent)); b.scrollIntoView({block:'nearest'}); return __t10.vis(b);})()`);
    assert.ok(apply.ok, JSON.stringify(apply));
    await click(apply);
    await sleep(60);
    s = await state();
    assert.deepEqual([s.open, s.calls, s.focus], [false, 1, triggerClass], 'mouse apply, focus back');
    await click(apply);                                                              // 연타: 닫힌 뒤 같은 자리를 또 눌러도 적용은 그대로 1회
    await sleep(60);
    assert.equal((await state()).calls, 1, 'mouse apply once');

    // ── 키보드 ── 같은 결과(다른 모델 + medium)를 키만으로 만든다.
    await evaluate(`Object.assign(__t10.pane,{nextModel:null,nextEffort:null}); hermitAgentStrip.syncPane(__t10.pane); __t10.root().querySelector('${trigger}').focus(); 0`);
    await key('Enter', { repeat: 3 });                                               // 누르고 있어도 한 번만 열림
    await loaded();
    s = await state();
    assert.equal(s.focus, 'cmp-model-toggle');
    await key('Enter');
    s = await state();
    assert.deepEqual([s.open, s.focus], [true, ''], 'keyboard open focuses chosen row');
    // 모델 행까지 화살표로 이동 후 Enter(반복 포함).
    const maxSteps = await evaluate(`__t10.root().querySelectorAll('${pop} button:not(:disabled)').length`);
    for (let i = 0; i < maxSteps; i++) {
      if ((await state()).focus === models[1]) break;
      await key('ArrowDown');
    }
    assert.equal((await state()).focus, models[1], 'arrow reaches model row');
    await key('Enter', { repeat: 4 });
    await evaluate(`__t10.root().querySelector('.cmp-effort-track').focus(); 0`);
    await key('ArrowRight');
    await key('ArrowRight');
    s = await state();
    assert.deepEqual([s.model, s.effort, s.calls], [models[1], 'medium', 1], 'keyboard draft');
    await evaluate(`[...__t10.root().querySelectorAll('.cmp-model-actions button')].find(b=>['다음 시작에 적용','적용'].includes(b.textContent)).focus(); 0`);
    await key('Enter', { repeat: 5 });                                               // 누르고 있는 Enter
    await sleep(120);
    s = await state();
    assert.deepEqual([s.open, s.calls, s.focus], [false, 2, triggerClass], 'keyboard apply once, no reopen');
    const calls = await evaluate('__t10.calls');
    assert.deepEqual(calls.map(c => Object.keys(c).sort()), [['effort', 'model', 'nextOnly', 'source'], ['effort', 'model', 'nextOnly', 'source']], 'same shape');
    assert.deepEqual(calls.map(c => [c.model, c.effort, c.nextOnly]), [[models[0], 'high', true], [models[1], 'medium', true]]);

    // Esc: 열고 닫으면 실행 0회, 초점은 단추로.
    await key('Enter'); await sleep(80); await key('Escape'); await sleep(80);
    s = await state();
    assert.deepEqual([s.open, s.calls, s.focus], [false, 2, triggerClass], 'escape');
    console.log('T10 menu', JSON.stringify(calls));
  } finally {
    await evaluate(`(async()=>{const t=__t10; hermitModelSwitch.applyTerminalConfig=t.apply;
      if(t.caps)hermitComposerBar.capsCache.set('codex',t.caps);else hermitComposerBar.capsCache.delete('codex');
      hermitAgentStrip.setEnabled(t.prior[0]); hermitComposerDock.setOpen(t.prior[1]);
      await closePane(t.pane,{confirm:false}); delete window.__t10; return true;})()`).catch(() => {});
    if (next) await command('Emulation.clearDeviceMetricsOverride');
  }
};
