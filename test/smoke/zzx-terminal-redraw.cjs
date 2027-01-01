// 5단계: 한 줄만 고쳐 쓰는 출력은 갱신 한 번에 화면을 한 번만 그린다. 찾기 눈금·선택 영역·명령 여백 선은 그대로 보인다.
module.exports = async ({ command, evaluate, waitFor, sleep, assert, fixtures, fs, path, profile }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  await evaluate(`newShellTab(${cwd}, workAreaFor()).then(pane => { window.__redraw = pane; return true; })`);
  await waitFor(() => evaluate('__redraw.atPrompt === true'), 'prompt', 40000);
  assert.equal(await evaluate('hermitXtermTuning.missing'), '', 'xterm 내부 구조가 그대로다(버전을 올렸다면 xterm-tuning.mjs 확인)');
  assert.deepEqual(await evaluate(`(() => { const c = __redraw.terminal._core; return [Object.hasOwn(c._overviewRulerRenderer, '_queueRefresh'), Object.hasOwn(c._selectionService, 'refresh')]; })()`), [true, true]);
  try {
    const spin = path.join(profile, 'spin.cjs');
    fs.writeFileSync(spin, `let n = 0; setInterval(() => process.stdout.write('\\r\\x1b[2KWorking ' + ++n), 100);`);
    // 직접 친 것처럼 xterm을 거쳐 넣어야 '실행 중' 명령으로 잡힌다.
    await evaluate(`__redraw.terminal.input(${JSON.stringify("node '" + spin.replace(/'/g, "''") + "'")}, true); true`);
    await sleep(400);
    await evaluate(`__redraw.terminal.input('\\r', true); true`);
    const text = `(() => { const b = __redraw.terminal.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\\n'; return s; })()`;
    await waitFor(async () => /Working \d{2}/.test(await evaluate(text)), 'spinner');
    // 2초 동안: 그린 횟수, 눈금 캔버스를 다시 그린 횟수, 여백 선이 새로 예약한 프레임 수.
    const counts = await evaluate(`(async () => {
      const t = __redraw.terminal, ruler = t._core._overviewRulerRenderer, out = { render: 0, ruler: 0, frames: 0 };
      const draw = ruler._refreshDecorations, raf = window.requestAnimationFrame;
      ruler._refreshDecorations = function () { out.ruler++; return draw.call(this); };
      window.requestAnimationFrame = callback => { if (/command-gutter/.test(new Error().stack)) out.frames++; return raf.call(window, callback); };
      const seen = t.onRender(() => out.render++);
      await new Promise(resolve => setTimeout(resolve, 2000));
      seen.dispose(); delete ruler._refreshDecorations; window.requestAnimationFrame = raf;
      return out;
    })()`);
    assert.ok(counts.render >= 8, '출력이 그려진다 ' + JSON.stringify(counts));
    assert.ok(counts.ruler <= 1 && counts.frames <= 1, '바뀐 것이 없으면 다음 프레임을 부르지 않는다 ' + JSON.stringify(counts));
    // 커서: 출력 중에는 켜 둔 채로, 조용해지면 다시 깜빡인다.
    // 앱은 창이 뒤에 있으면 애니메이션을 모두 멈춘다(data-window-active). 여러 앱을 함께 시험하면 뒤로 가므로 앞에 있는 것으로 두고 잰다.
    const blinking = `(() => { document.documentElement.dataset.windowActive = 'true'; const e = __redraw.host.querySelector('.xterm-cursor-blink'); return e ? getComputedStyle(e).animationName : '없음'; })()`;
    await command('Emulation.setFocusEmulationEnabled', { enabled: true });
    await evaluate('selectPane(__redraw, true); __redraw.terminal.focus(); true');
    await sleep(500);
    assert.equal(await evaluate(blinking), 'none', '출력 중에는 깜빡이지 않는다');
    // 실행 중 표시(여백 선)는 줄이 멈춰 있어도 보인다.
    assert.equal(await evaluate(`[...__redraw.host.querySelectorAll('.command-gutter-bar[data-status=running]')].filter(e => !e.hidden && e.offsetHeight > 0).length`), 1);

    // 선택: 보이고, 지우면 사라진다.
    const marks = `__redraw.host.querySelectorAll('.xterm-selection > div').length`;
    await evaluate('__redraw.terminal.selectLines(0, 0); true');
    await waitFor(() => evaluate(marks + ' > 0'), 'selection drawn');
    await evaluate('__redraw.terminal.clearSelection(); true');
    await waitFor(() => evaluate(marks + ' === 0'), 'selection cleared');

    // 찾기 눈금: 생기고, 닫으면 사라진다.
    const zones = '__redraw.terminal._core._overviewRulerRenderer._colorZoneStore.zones.length';
    await evaluate(`(() => { const t = __redraw.terminal; window.__mark = t.registerDecoration({ marker: t.registerMarker(0), overviewRulerOptions: { color: '#ff0000' } }); return true; })()`);
    await waitFor(() => evaluate(zones + ' === 1'), 'ruler mark drawn');
    await evaluate('__mark.dispose(); true');
    await waitFor(() => evaluate(zones + ' === 0'), 'ruler mark removed');
    await evaluate(`api.input(__redraw.id, '\\x03').then(() => true)`);
    await waitFor(() => evaluate('__redraw.section.dataset.streaming === undefined'), 'output settled');
    await evaluate('__redraw.terminal.focus(); true');
    try { await waitFor(() => evaluate(blinking + '.startsWith("blink_")'), 'cursor blinks again'); }
    catch (error) {
      // 어느 조건이 어긋났는지 남긴다: 포커스, 렌더러, 출력 중 표시, 커서 요소.
      error.message += ' ' + await evaluate(`(() => { const p = __redraw, e = p.terminal.element, on = document.activeElement; return JSON.stringify({ animation: ${blinking}, docFocus: document.hasFocus(), active: on?.className || on?.tagName, own: p.host.contains(on),
        focus: e.classList.contains('focus'), rows: e.querySelector('.xterm-rows')?.className, cursor: e.querySelector('.xterm-cursor')?.className, renderer: p.renderer, why: p.rendererReason, blink: p.terminal.options.cursorBlink,
        streaming: p.section.dataset.streaming, atPrompt: p.atPrompt, hidden: p.tab.host.hidden, windowActive: document.documentElement.dataset.windowActive }); })()`).catch(String);
      throw error;
    }
    // Windows의 동작 줄이기는 애니메이션 자체를 0ms로 끝낸다. 이 구간만 일반 모션으로 검사한다.
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const cursor = '__redraw.host.querySelector(".xterm-cursor-blink")';
    await evaluate('__redraw.terminal.blur(); document.documentElement.dataset.windowActive = "true"; __redraw.terminal.focus(); true');
    await waitFor(() => evaluate(`${cursor}?.getAnimations().some(a=>a.animationName?.startsWith('blink_'))`), '일반 모션에서 커서 다시 시작');
    assert.deepEqual(await evaluate(`(() => {
      const input = __redraw.terminal.element.querySelector('.xterm-helper-textarea');
      return [input === document.activeElement, getComputedStyle(input).opacity, getComputedStyle(input).caretAnimation];
    })()`), [true, '0', 'manual'], '포커스를 유지하고 숨은 입력칸의 커서만 멈춘다');
    assert.deepEqual(await evaluate(`(() => {
      const el = ${cursor}, anim = el.getAnimations().find(a=>a.animationName?.startsWith('blink_'));
      if (!anim || anim.effect.getTiming().iterations !== 10) return [getComputedStyle(el).animation, anim?.effect.getTiming().iterations];
      anim.currentTime = 0;
      const visible = getComputedStyle(el).backgroundColor;
      anim.finish();
      return [getComputedStyle(el).backgroundColor === visible, anim.playState, __redraw.terminal.options.cursorBlink];
    })()`), [true,'finished',true], '유휴 커서는 켜 둔 채로 멈추고 설정은 유지한다');
    await evaluate("api.input(__redraw.id, 'x').then(() => true)");
    await waitFor(() => evaluate(`${cursor}?.getAnimations().some(a=>a.playState === 'running')`), '입력 후 커서 깜빡임 재개');
  } finally {
    await command('Emulation.setEmulatedMedia', { features: [] });
    await command('Emulation.setFocusEmulationEnabled', { enabled: false });
    await evaluate(`api.input(__redraw.id, '\\x03').then(() => true)`).catch(() => {});
    await sleep(500);
    await evaluate('closeWorkAreaItems([__redraw.tab]); delete window.__redraw; delete window.__mark; 0').catch(() => {});
  }
};
