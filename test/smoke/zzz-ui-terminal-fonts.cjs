// 꾸미기 분석 PR 4(터미널 글꼴·대비·커서·줄 간격·소라 프롬프트·배너)를 실제 창에서 확인한다.
module.exports = async ({ evaluate, waitFor, shot, assert, sleep }) => {
  // 앱에 넣은 글꼴이 실제로 올라온다(설치 안 된 PC에서도).
  const fonts = await evaluate(`Promise.all([document.fonts.load("14px 'D2Coding'", '가'), document.fonts.load("14px 'Symbols Nerd Font Mono'", '\\ue0a0')])
    .then(() => [document.fonts.check("14px 'D2Coding'", '가'), document.fonts.check("14px 'Symbols Nerd Font Mono'", '\\ue0a0')])`);
  assert.deepEqual(fonts, [true, true], 'D2Coding·Symbols Nerd Font Mono를 불러와야 한다');

  const id = await evaluate('newShellTab().then(pane => pane.id)');
  await waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.running === true && panes.get(${JSON.stringify(id)}).atPrompt === true`), 'shell at prompt');
  const opts = await evaluate(`(() => { const p = panes.get(${JSON.stringify(id)}); const o = p.terminal.options;
    return { contrast: o.minimumContrastRatio, line: o.lineHeight, cursor: o.theme.cursor, font: o.fontFamily,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent-1').trim(),
      section: getComputedStyle(p.section).backgroundColor, holder: getComputedStyle(p.section.closest('.terminal-tab')).backgroundColor }; })()`);
  assert.equal(opts.contrast, 4.5);
  assert.equal(opts.line, 1.1);
  assert.equal(opts.cursor, opts.accent, '커서는 강조색: ' + JSON.stringify(opts));
  assert.match(opts.font, /Symbols Nerd Font Mono/);
  assert.match(opts.font, /D2Coding/);
  assert.equal(opts.holder, opts.section, '터미널 둘레와 xterm 바탕이 같은 색: ' + JSON.stringify(opts));

  // 소라 프롬프트: 강조색 truecolor로 경로를 그린다(prompt.ps1 → HERMIT_PROMPT_ACCENT).
  const rgb = opts.accent.match(/[0-9a-f]{2}/gi).map(h => parseInt(h, 16)).join(';');
  const prompt = await evaluate(`(() => { const t = panes.get(${JSON.stringify(id)}).terminal; const b = t.buffer.active;
    for (let y = 0; y < b.length; y++) { const line = b.getLine(y); if (!line) continue; const text = line.translateToString(true);
      if (text.includes('❯')) { let top = y - 1; while (b.getLine(top)?.isWrapped) top--; // 좁으면 경로 줄이 넘어간다. 첫 줄의 첫 칸이 경로다
        const c = b.getLine(top)?.getCell(0); return { text: b.getLine(top)?.translateToString(true), rgb: c ? c.getFgColor() : -1, mode: c?.isFgRGB() }; } }
    return null; })()`);
  assert.ok(prompt, '프롬프트 화살표 줄이 있어야 한다');
  const expected = rgb.split(';').map(Number).reduce((n, v) => n * 256 + v, 0);
  assert.equal(prompt.mode, true, '경로는 truecolor여야 한다: ' + JSON.stringify(prompt));
  assert.equal(prompt.rgb, expected, '경로 색이 강조색이어야 한다: ' + JSON.stringify(prompt));
  await evaluate(`panes.get(${JSON.stringify(id)}).terminal.write('\\r\\n한글 줄 간격 확인 \\ue0a0 main  \\x1b[90m흐린 글자\\x1b[0m\\r\\n'); 0`);
  await sleep(400);
  await shot('zzz-ui-terminal-fonts');

  // 대비 보정 끄면 1, 커서 강조색 끄면 스킴 커서.
  await evaluate('hermitTerminalConfig.update({ contrastBoost: false, accentCursor: false }); 0');
  const off = await evaluate(`(() => { const o = panes.get(${JSON.stringify(id)}).terminal.options; return { contrast: o.minimumContrastRatio, cursor: o.theme.cursor }; })()`);
  assert.equal(off.contrast, 1);
  assert.notEqual(off.cursor, opts.accent);
  await evaluate('hermitTerminalConfig.update({ contrastBoost: true, accentCursor: true }); 0');
};
