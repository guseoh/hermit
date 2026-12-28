// 터미널 WebGL 렌더러(renderer/core/terminal-webgl.mjs).
// 애드온이 설치돼 있고 WebGL을 쓸 수 있으면 새 터미널은 WebGL, 아니면 DOM 렌더러로 열리고 앱은 그대로 동작해야 한다.
// WebGL이면 컨텍스트를 일부러 잃게 해 DOM으로 돌아가는지 본다(애드온은 복구를 3초 기다린 뒤 onContextLoss를 낸다).
module.exports = async ({ command, evaluate, waitFor, assert }) => {
  // 기본은 일반 렌더러다. WebGL 경로(컨텍스트 잃음 → DOM)를 보려고 켜고, 끝나면 되돌린다.
  const wasWebgl = await evaluate('(() => { const was = hermitTerminalConfig.get().webgl; hermitTerminalConfig.update({ webgl: true }); return was; })()');
  await waitFor(() => evaluate('["ready", "unavailable"].includes(hermitTerminalRenderer.state)'), 'WebGL addon load attempt');
  const loader = await evaluate('({ state: hermitTerminalRenderer.state, reason: hermitTerminalRenderer.reason })');
  console.log('terminal renderer:', loader.state, loader.reason);
  const id = await evaluate('newShellTab().then(pane => pane.id)');
  // 프롬프트가 뜰 때까지 기다린다. 셸이 처음 화면을 그리기 전에 쓴 글은 셸의 첫 출력(화면 지우기)에 지워져,
  // 아래 확인이 45초를 기다리다 들쭉날쭉하게 실패했다(릴리스 CI 0.1.81·0.1.82).
  await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.running === true && panes.get(${JSON.stringify(id)}).atPrompt === true`), 'shell prompt for renderer check');
  const pane = await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)}); return { renderer: p.renderer, reason: p.rendererReason, canvases: p.host.querySelectorAll('canvas').length };})()`);
  console.log('new pane renderer:', pane.renderer, pane.reason);
  assert.ok(['webgl', 'dom'].includes(pane.renderer));
  if (loader.state !== 'ready') assert.equal(pane.renderer, 'dom', 'without the addon the pane stays on the DOM renderer');
  // 어느 렌더러든 출력이 화면 버퍼에 들어온다.
  await evaluate(`panes.get(${JSON.stringify(id)}).terminal.write('hermit-renderer-check\\r\\n'); 0`);
  await waitFor(() => evaluate(`(()=>{const b=panes.get(${JSON.stringify(id)}).terminal.buffer.active; for (let i=0;i<b.length;i++) if (b.getLine(i)?.translateToString(true).includes('hermit-renderer-check')) return true; return false;})()`), 'terminal output in buffer');
  if (pane.renderer === 'webgl') {
    assert.ok(pane.canvases > 0, 'WebGL renderer draws on a canvas');
    // 닫을 때 문맥을 놓으려면 애드온 내부의 _renderer._gl이 있어야 한다(애드온을 올려 경로가 바뀌면 여기서 걸린다).
    assert.equal(await evaluate(`(()=>{const gl=hermitTerminalRenderer.contextOf(panes.get(${JSON.stringify(id)}).webgl); return !!gl && typeof gl.getExtension === 'function';})()`), true, 'addon-webgl internal _renderer._gl is reachable');
    assert.equal(await evaluate('hermitTerminalRenderer.contextPathMissing'), false);
    // 포커스가 있는 채로 DOM 렌더러로 돌아가도 커서는 활성 모양(xterm-focus)이어야 깜빡인다.
    // 앱 창이 앞에 없으면 포커스 사건이 오지 않으므로 포커스를 흉내 낸다.
    await command('Emulation.setFocusEmulationEnabled', { enabled: true });
    await evaluate(`panes.get(${JSON.stringify(id)}).terminal.focus(); 0`);
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)}).terminal.element.classList.contains('focus')`), 'terminal focused');
    await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)}); for (const c of p.host.querySelectorAll('canvas')) { const gl=c.getContext('webgl2'); gl?.getExtension('WEBGL_lose_context')?.loseContext(); } return 0;})()`);
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)}).renderer === 'dom'`), 'DOM fallback after context loss');
    assert.equal(await evaluate(`panes.get(${JSON.stringify(id)}).webgl`), null);
    assert.ok(await evaluate(`!!panes.get(${JSON.stringify(id)}).host.querySelector('.xterm-rows')`), 'DOM renderer rows are back');
    assert.deepEqual(await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)}); return [p.terminal.element.classList.contains('focus'), !!p.host.querySelector('.xterm-rows.xterm-focus')];})()`), [true, true], 'cursor stays active after the DOM fallback');
    await command('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  // DOM 렌더러로 돌아와도 폭 측정용 글자에는 앱 전체 스타일을 적용하지 않는다.
  const measurement = await evaluate(`(() => {
    const host = panes.get(${JSON.stringify(id)}).host;
    const root = host.querySelector('.xterm-width-cache-measure-container')?.shadowRoot;
    const spans = [...(root?.querySelectorAll('.xterm-char-measure-element') ?? [])];
    return [spans.length, spans.every(s => getComputedStyle(s).visibility === 'hidden'), spans.some(s => s.offsetWidth > 0)];
  })()`);
  assert.deepEqual(measurement, [4, true, true]);
  await evaluate(`(()=>{const p=panes.get(${JSON.stringify(id)}); if (p) closeTab(p.tab); hermitTerminalConfig.update({ webgl: ${wasWebgl} }); return 0;})()`);
};
