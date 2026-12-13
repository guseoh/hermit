// C5 세로 스크롤 체감과 C6 결과 누적 재현(고도화 #25).
// C5: 대체 화면(TUI)에서 휠을 처음 쓸 때 한 번만 안내, 인계로 연 패인의 '이전 터미널 기록 보기',
//     출력이 폭주하는 동안 읽던 위치와 한글 조합 상태가 그대로인지.
// C6: 권한 화면 열기·닫기(Ink처럼 그렸다 지우는 상자)를 고정 폭·분할선 드래그·창 리사이즈와 곱해 돌리고
//     스크롤백 줄 수·남은 상자·중복 줄·PTY resize 횟수를 잰다. 고정 폭만 0을 요구하고 나머지는 기록한다
//     (HERMIT_SMOKE_SHOTS가 있으면 그 폴더에 c6-report.json).
module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, fixtures }) => {
  const newShell = async () => {
    const id = await evaluate('newShellTab().then(pane => pane.id)');
    await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.atPrompt === true`), 'shell prompt', 30000);
    return id;
  };
  const paneRef = id => `panes.get(${JSON.stringify(id)})`;
  // api.input은 xterm onData를 거치지 않아 atPrompt가 그대로다. 끝은 새 명령 기록(다음 프롬프트)으로 안다.
  const recordCount = id => evaluate(`${paneRef(id)}.records.length`);
  const finished = (id, count) => evaluate(`${paneRef(id)}.records.length > ${count}`);
  const runCommand = async (id, text, until, timeout = 60000) => {
    const count = await recordCount(id);
    await evaluate(`api.input(${JSON.stringify(id)}, ${JSON.stringify(text + '\r')}).then(() => 0)`);
    if (until !== false) await waitFor(() => finished(id, count), 'command done: ' + text, timeout);
    return count;
  };
  const close = id => evaluate(`closeTab(${paneRef(id)}.tab, { confirm: false }).then(() => 0)`);

  // ---- C5-1) TUI 휠 안내: 대체 화면에서 처음 휠을 쓸 때 한 번만.
  const a = await newShell();
  await evaluate(`(() => { localStorage.removeItem('hermit-tui-wheel-hint-v1'); const p = ${paneRef(a)}; p.terminal.write('\\x1b[?1049h'); return 0; })()`);
  await waitFor(() => evaluate(`${paneRef(a)}.terminal.buffer.active.type === 'alternate'`), 'alternate buffer');
  const wheel = `${paneRef(a)}.section.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }))`;
  await evaluate(`${wheel}; 0`);
  assert.equal(await evaluate(`${paneRef(a)}.section.querySelector('.terminal-tui-hint')?.textContent`), 'TUI 화면 · 기록 스크롤은 CLI가 처리');
  await shot('9zc-tui-wheel-hint');
  await evaluate(`${paneRef(a)}.section.querySelector('.terminal-tui-hint').click(); ${wheel}; 0`);
  assert.equal(await evaluate(`!!${paneRef(a)}.section.querySelector('.terminal-tui-hint')`), false, '두 번째부터는 띄우지 않는다');
  await evaluate(`${paneRef(a)}.terminal.write('\\x1b[?1049l'); 0`);
  await waitFor(() => evaluate(`${paneRef(a)}.terminal.buffer.active.type === 'normal'`), 'normal buffer');
  await evaluate(`localStorage.removeItem('hermit-tui-wheel-hint-v1'); ${wheel}; 0`);
  assert.equal(await evaluate(`!!${paneRef(a)}.section.querySelector('.terminal-tui-hint')`), false, '일반 화면 휠은 안내하지 않는다');

  // ---- C5-2) 인계로 연 패인의 '이전 터미널 기록 보기'(executeHandoff가 붙인다). 원래 터미널이 닫히면 인계 때 기록.
  await runCommand(a, 'Write-Output history-mark-1');
  const b = await newShell();
  const handoff = await evaluate(`(async () => {
    const source = ${paneRef(a)}, target = ${paneRef(b)};
    const real = openTaskSession;
    openTaskSession = async () => target.tab;
    const before = tasks.length;
    try { await executeHandoff(resolveHandoffSource(source), 'codex', '이어서', { migrateQueue: false }); }
    finally { openTaskSession = real; }
    const added = tasks.splice(before);
    added.forEach(task => openTasks.delete(task.id)); persist();
    return { link: target.section.querySelector('.pane-history-link .pane-history-open')?.textContent, source: target.previousHistory?.sourceId === source.id, added: added.length };
  })()`);
  assert.deepEqual(handoff, { link: '이전 터미널 기록 보기', source: true, added: 1 });
  await evaluate(`activateWorkAreaTab(${paneRef(b)}.tab); 0`);
  await shot('9zc-history-link');
  const viewerText = () => evaluate(`(() => { const tab = workAreaFor().current; const text = tab.textViewer ? tab.host.querySelector('.text-viewer-body').textContent : null; const info = tab.host.querySelector('.text-viewer-info')?.textContent; if (tab.textViewer) closeWorkAreaItems([tab]); return { text, info }; })()`);
  await evaluate(`${paneRef(b)}.section.querySelector('.pane-history-open').click(); 0`);
  const live = await viewerText();
  assert.ok(live.text.includes('history-mark-1'), '원래 터미널의 기록');
  assert.doesNotMatch(live.info, /인계 때 기록/);
  await runCommand(a, 'Write-Output history-mark-2');
  await close(a);
  await evaluate(`activateWorkAreaTab(${paneRef(b)}.tab); ${paneRef(b)}.section.querySelector('.pane-history-open').click(); 0`);
  const saved = await viewerText();
  assert.ok(saved.text.includes('history-mark-1') && !saved.text.includes('history-mark-2'), '닫힌 뒤에는 인계 때 떠 둔 기록');
  assert.match(saved.info, /인계 때 기록/);
  await evaluate(`activateWorkAreaTab(${paneRef(b)}.tab); ${paneRef(b)}.section.querySelector('.pane-history-hide').click(); 0`);
  assert.equal(await evaluate(`!!${paneRef(b)}.section.querySelector('.pane-history-link')`), false);

  // ---- C5-3) 출력 폭주 중 읽던 위치와 한글 조합.
  for (let i = 1; i <= 3; i++) await runCommand(b, `1..40 | ForEach-Object { "before-${i}-$_" }`);
  await evaluate(`(() => { const p = ${paneRef(b)}; activateWorkAreaTab(p.tab); selectPane(p, true); p.terminal.focus(); p.terminal.scrollToLine(10); return 0; })()`);
  const topLine = `(() => { const p = ${paneRef(b)}; const buf = p.terminal.buffer.active; return { y: buf.viewportY, base: buf.baseY, text: buf.getLine(buf.viewportY).translateToString(true) }; })()`;
  const reading = await evaluate(topLine);
  assert.equal(reading.y, 10);
  const floodCount = await runCommand(b, '1..6000 | ForEach-Object { "flood $_" }', false);
  await waitFor(() => evaluate(`${paneRef(b)}.terminal.buffer.active.baseY > ${reading.base + 500}`), 'flood started', 20000);
  // 한글 조합을 시작한다(커밋 전). 조합 중에는 화면이 맨 아래로 끌려가지 않고 조합 글자가 보인다.
  await command('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await command('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  await sleep(200);
  const during = await evaluate(`(() => { const r = ${topLine}; const view = ${paneRef(b)}.host.querySelector('.composition-view'); return { ...r, composing: view?.classList.contains('active'), shown: view?.textContent }; })()`);
  await command('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await waitFor(() => finished(b, floodCount), 'flood done', 120000);
  const after = await evaluate(`(() => { const r = ${topLine}; const view = ${paneRef(b)}.host.querySelector('.composition-view'); return { ...r, composing: view?.classList.contains('active'), shown: view?.textContent }; })()`);
  assert.deepEqual([during.y, during.text], [reading.y, reading.text], '폭주 중에도 읽던 줄이 맨 위');
  assert.deepEqual([during.composing, during.shown], [true, '하'], '폭주 중 조합 상태');
  assert.deepEqual([after.y, after.text, after.composing, after.shown], [reading.y, reading.text, true, '한'], '폭주가 끝나도 위치·조합 그대로');
  await waitFor(() => evaluate(`(() => { const p = ${paneRef(b)}; const buf = p.terminal.buffer.active; const line = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? ''; return line.includes('❯') || line.includes('>'); })()`), 'prompt rendered after flood', 10000);
  await evaluate(`(() => { const p = ${paneRef(b)}; window.__c5Sent = []; window.__c5Sub = p.terminal.onData(d => window.__c5Sent.push(d)); return 0; })()`);
  await command('Input.insertText', { text: '한' });
  try {
    await waitFor(() => evaluate(`typedCommand(${paneRef(b)}).includes('한')`), 'composed text reaches the prompt', 10000);
  } catch (error) {
    const diag = await evaluate(`(() => { const p = ${paneRef(b)}, buf = p.terminal.buffer.active; const tail = []; for (let i = Math.max(0, buf.length - 8); i < buf.length; i++) tail.push(buf.getLine(i)?.translateToString(true)); return { typed: typedCommand(p), sent: window.__c5Sent, activeTag: document.activeElement?.tagName, activeClass: document.activeElement?.className, composing: p.host.querySelector('.composition-view')?.classList.contains('active'), shown: p.host.querySelector('.composition-view')?.textContent, promptLine: p.prompt?.marker?.line, promptCol: p.prompt?.column, baseY: buf.baseY, cursorY: buf.cursorY, running: p.running, atPrompt: p.atPrompt, tail }; })()`);
    console.log('DIAG9ZC-IME ' + JSON.stringify(diag));
    throw error;
  } finally {
    await evaluate('window.__c5Sub?.dispose(); delete window.__c5Sub; delete window.__c5Sent; 0').catch(() => {});
  }
  await evaluate(`api.input(${JSON.stringify(b)}, '\\x1b').then(() => 0)`);
  await close(b);

  // ---- C6) 권한 화면 열기·닫기 × (고정 폭 · 분할선 드래그 · 창 리사이즈).
  const script = path.join(fixtures[0].cwd, 'perm-sim.ps1');
  fs.writeFileSync(script, [
    'param([int]$n = 16)',
    '$e = [char]27',
    "Write-Host 'SIM-START'",
    'for ($i = 1; $i -le $n; $i++) {',
    // 줄이 꺾이면 '세 줄 위로 지우기'가 어긋나므로 가장 좁은 창(1024에서 줄인 폭)에서도 한 행에 들어가게 짧게 쓴다.
    "  Write-Host ('work {0:d3}' -f $i)",
    "  Write-Host 'PERM-BOX'",
    "  Write-Host ' 1. Yes'",
    "  Write-Host ' 2. No'",
    '  Start-Sleep -Milliseconds 160',
    '  [Console]::Write("$e[3F$e[0J")',
    '  Start-Sleep -Milliseconds 40',
    '}',
    "Write-Host 'SIM-DONE'"
  ].join('\r\n'), 'utf8');
  const viewport = /^(\d+)x(\d+)$/.exec(process.env.HERMIT_SMOKE_VIEWPORT ?? '');
  const restoreViewport = () => viewport
    ? command('Emulation.setDeviceMetricsOverride', { width: Number(viewport[1]), height: Number(viewport[2]), deviceScaleFactor: 0, mobile: false })
    : command('Emulation.clearDeviceMetricsOverride', {});
  const measure = id => evaluate(`(() => {
    const p = ${paneRef(id)}, buf = p.terminal.buffer.normal;
    const rows = []; for (let i = 0; i < buf.length; i++) { const l = buf.getLine(i); rows.push({ text: l.translateToString(false), wrapped: l.isWrapped }); }
    const lines = hermitCommandBlocks.unwrapRows(rows);
    const start = lines.findLastIndex(l => l.includes('SIM-START') && !l.includes('perm-sim')), end = lines.findLastIndex(l => l.trim() === 'SIM-DONE');
    const sim = lines.slice(start + 1, end);
    const work = sim.filter(l => /^work \\d{3}$/.test(l.trim()));
    return { bufferLines: buf.length, simLines: sim.length, leftoverBoxes: sim.filter(l => l.includes('PERM-BOX')).length,
      workLines: work.length, duplicateWork: work.length - new Set(work.map(l => l.trim())).size, padLines: lines.filter(l => /^pad \\d+$/.test(l.trim())).length,
      distinctPad: new Set(lines.filter(l => /^pad \\d+$/.test(l.trim())).map(l => l.trim())).size,
      ptyResizes: p.ptyResizes ?? 0, cols: p.terminal.cols, rows: p.terminal.rows };
  })()`);
  const report = [];
  for (const mode of ['fixed', 'drag', 'window', 'window-continuous']) {
    const id = await newShell();
    await evaluate(`(() => { const p = ${paneRef(id)}; activateWorkAreaTab(p.tab); selectPane(p, true); return 0; })()`);
    // 화면을 채워 상자가 스크롤백이 있는 맨 아래에서 그려지게 한다(누적은 스크롤백에서 생긴다).
    await runCommand(id, '1..150 | ForEach-Object { "pad $_" }');
    const resizesBefore = await evaluate(`${paneRef(id)}.ptyResizes ?? 0`);
    let dragResizes = null;
    const simCount = await runCommand(id, `& '${script}' -n 16`, false);
    await waitFor(() => evaluate(`${paneRef(id)}.terminal.buffer.active.getLine(${paneRef(id)}.terminal.buffer.active.baseY + ${paneRef(id)}.terminal.buffer.active.cursorY)?.translateToString(true) !== undefined && [...Array(${paneRef(id)}.terminal.rows).keys()].some(i => ${paneRef(id)}.terminal.buffer.active.getLine(${paneRef(id)}.terminal.buffer.active.baseY + i)?.translateToString(true).includes('PERM-BOX'))`), 'sim started', 15000);
    const done = () => finished(id, simCount);
    if (mode === 'drag') {
      const divider = await evaluate(`(() => { const panel = ${paneRef(id)}.tab.workArea.panel; const split = panel.parentElement.closest('.workspace-split') ?? panel.parentElement;
        const d = [...split.children].find(n => n.classList?.contains('workspace-divider')); if (!d) return null; const r = d.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, axis: split.dataset.axis, ratio: split.style.getPropertyValue('--panel-ratio') }; })()`);
      if (divider) {
        const horizontal = divider.axis !== 'vertical';
        const at = offset => horizontal ? { x: divider.x + offset, y: divider.y } : { x: divider.x, y: divider.y + offset };
        await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...at(0), button: 'left', clickCount: 1 });
        // 천천히 끌기: 대부분은 150ms 안에 이어지고 가끔 멈춘다(멈출 때마다 PTY resize가 나간다).
        for (let step = 0; step < 60 && !(await done()); step++) {
          await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(Math.round(90 * Math.sin(step / 3))), button: 'left', buttons: 1 });
          await sleep(step % 8 === 7 ? 220 : 50);
        }
        dragResizes = (await evaluate(`${paneRef(id)}.ptyResizes ?? 0`)) - resizesBefore;
        await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at(0), button: 'left', clickCount: 1 });
        await evaluate(`(() => { const split = ${paneRef(id)}.tab.workArea.panel.parentElement.closest('.workspace-split') ?? ${paneRef(id)}.tab.workArea.panel.parentElement;
          split.style.setProperty('--panel-ratio', ${JSON.stringify(divider.ratio || '50%')}); scheduleFit(); return 0; })()`);
      }
    } else if (mode === 'window') {
      const base = await evaluate('[innerWidth, innerHeight]');
      for (let step = 0; step < 24 && !(await done()); step++) {
        const width = base[0] - [0, 240, 120, 300][step % 4], height = base[1] - [0, 120, 60, 180][(step + 1) % 4];
        await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
        await sleep(260);
      }
      await restoreViewport();
    } else if (mode === 'window-continuous') {
      // 창 가장자리를 끄는 것처럼 30ms마다 조금씩 바꾼다(멈추지 않는다).
      const base = await evaluate('[innerWidth, innerHeight]');
      for (let step = 0; step < 400 && !(await done()); step++) {
        const phase = Math.sin(step / 12);
        await command('Emulation.setDeviceMetricsOverride', { width: base[0] - Math.round(150 + 150 * phase), height: base[1] - Math.round(90 + 90 * phase), deviceScaleFactor: 0, mobile: false });
        await sleep(30);
      }
      await restoreViewport();
    }
    await waitFor(done, 'sim done (' + mode + ')', 60000);
    await sleep(400);
    const result = { mode, ...(await measure(id)) };
    result.ptyResizes -= resizesBefore;
    if (dragResizes !== null) result.resizesWhileDragging = dragResizes;
    result.duplicatePad = result.padLines - result.distinctPad;
    result.missingPad = 150 - result.distinctPad;
    report.push(result);
    if (mode !== 'fixed') await shot('9zc-c6-' + mode);
    await close(id);
  }
  console.log('C6 report ' + JSON.stringify(report));
  if (process.env.HERMIT_SMOKE_SHOTS) fs.writeFileSync(path.join(process.env.HERMIT_SMOKE_SHOTS, process.env.HERMIT_C6_REPORT || 'c6-report.json'), JSON.stringify(report, null, 2));
  const fixed = report.find(r => r.mode === 'fixed');
  assert.deepEqual([fixed.leftoverBoxes, fixed.duplicateWork, fixed.workLines, fixed.padLines], [0, 0, 16, 150], '고정 폭: 상자가 남지 않고 줄이 겹치지 않는다(하니스 기준선)');
  const drag = report.find(r => r.mode === 'drag');
  if ('resizesWhileDragging' in drag) assert.equal(drag.resizesWhileDragging, 0, '분할선을 끄는 동안에는 PTY 크기를 보내지 않는다');
  fs.rmSync(script, { force: true });
};
