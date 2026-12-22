// T11-1: 휠 정책(실제 휠 사건)과 크기. 일반 버퍼 스크롤백·마우스 추적 앱·Shift+휠·대체 화면 막음/앱 전달,
// 숨은 탭을 다시 보일 때 실제 크기로 맞춤, 빠른 크기 변경 뒤 셸이 보는 PTY 크기 = 터미널 크기.
module.exports = async ({ command, evaluate, waitFor, sleep, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  const metrics = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async()=>{
    const a=await newShellTab(${cwd},workAreaFor()), b=await newShellTab(${cwd},workAreaFor());
    window.__t11={a,b,sent:[],prior:hermitTerminalConfig.get().altScrollArrows};
    a.terminal.onData(d=>__t11.sent.push(d));
    hermitTerminalConfig.update({altScrollArrows:false});
    selectTab(a.tab); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    await new Promise(r=>a.terminal.write(Array.from({length:300},(_,i)=>'wheel '+String(i).padStart(4,'0')).join('\\r\\n')+'\\r\\n',r));
    a.terminal.scrollToBottom();
    return true;
  })()`);
  const center = await evaluate(`(()=>{const r=__t11.a.host.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  const wheel = async (deltaY, modifiers = 0) => {
    await evaluate('__t11.a.lastWheel=undefined;__t11.sent.length=0;0');
    await command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: center.x, y: center.y, deltaX: 0, deltaY, modifiers });
    await sleep(120);
    return evaluate(`(()=>{const t=__t11.a.terminal,b=t.buffer.active,out={buffer:b.type,top:b.viewportY,base:b.baseY,action:__t11.a.lastWheel??'native',sent:__t11.sent.join('').replace(/\\x1b\\[[IO]/g,'')};__t11.sent.length=0;return out;})()`);
  };
  const write = text => evaluate(`new Promise(r=>__t11.a.terminal.write(${JSON.stringify(text)},()=>r(true)))`);
  const results = {};
  try {
    // 일반 버퍼: 스크롤백.
    let s = await wheel(-300);
    // xterm 6은 일반 버퍼 스크롤을 자체 스크롤 요소가 먼저 소비해 사용자 처리기를 부르지 않는다('native').
    results.normal = [s.action, s.top < s.base, s.sent];
    await evaluate('__t11.a.terminal.scrollToBottom();0');
    // 일반 버퍼 + 마우스 추적(SGR): 앱으로, 화면은 그대로. Shift+휠은 스크롤백.
    await write('\x1b[?1000h\x1b[?1006h');
    s = await wheel(-300);
    results.tracking = [s.action, s.top === s.base, /\x1b\[<64;/.test(s.sent)];
    s = await wheel(-300, 8);
    results.shift = [s.action, s.top < s.base, s.sent];
    await evaluate('__t11.a.terminal.scrollToBottom();0');
    // 대체 화면(마우스 추적 없음, 화살표 변환 끔): 막음, 입력 0.
    await write('\x1b[?1000l\x1b[?1006l\x1b[?1049h');
    s = await wheel(-300);
    results.alternate = [s.buffer, s.action, s.sent];
    // 대체 화면 + 마우스 추적: 앱으로.
    await write('\x1b[?1002h\x1b[?1006h');
    s = await wheel(-300);
    results.alternateApp = [s.action, /\x1b\[<64;/.test(s.sent)];
    // Shift+휠도 보통 휠과 똑같이 앱으로 간다(Shift가 붙은 신호 68·가로 스크롤이 아니다).
    s = await wheel(-300, 8);
    results.alternateShift = [s.action, /\x1b\[<64;/.test(s.sent), /\x1b\[<(?!64;)/.test(s.sent)];
    // Shift+PageUp/PageDown은 앱의 페이지 이동으로 간다.
    await evaluate('__t11.a.terminal.focus();__t11.sent.length=0;0');
    for (const [key, code] of [['PageUp', 33], ['PageDown', 34]]) for (const type of ['rawKeyDown', 'keyUp'])
      await command('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, modifiers: 8 });
    await sleep(120);
    results.shiftPage = await evaluate(`__t11.sent.join('').replace(/\\x1b\\[[IO]/g,'')`);
    await write('\x1b[?1002l\x1b[?1006l\x1b[?1049l');
    await evaluate('document.querySelector(".terminal-tui-hint")?.remove();0');
    assert.deepEqual(results, {
      normal: ['native', true, ''], tracking: ['app', true, true], shift: ['scrollback', true, ''],
      alternate: ['alternate', 'block', ''], alternateApp: ['app', true],
      alternateShift: ['app', true, false], shiftPage: '\x1b[5~\x1b[6~'
    });

    // 숨은 탭을 다시 보일 때 실제 크기로: b를 앞에 두고 창 크기를 바꾼 뒤 a를 다시 보인다.
    await evaluate('selectTab(__t11.b.tab);0');
    await sleep(150);
    for (const [w, h] of [[1000, 600], [1360, 820], [1180, 700]]) { await metrics(w, h); await sleep(60); }
    await sleep(200);
    const hidden = await evaluate('[__t11.a.terminal.cols,__t11.a.terminal.rows]');
    await evaluate('selectTab(__t11.a.tab);0');
    let shown;
    await waitFor(async () => {
      shown = await evaluate(`(()=>{const a=__t11.a,d=a.fit.proposeDimensions();return {term:[a.terminal.cols,a.terminal.rows],proposed:[d.cols,d.rows],sent:[a.size?.cols??null,a.size?.rows??null],running:a.running,exited:!!a.exited,retried:!!a.ptyResizeRetried};})()`);
      return shown.term[0] === shown.proposed[0] && shown.term[1] === shown.proposed[1]
        && shown.sent[0] === shown.term[0] && shown.sent[1] === shown.term[1];
    }, 'shown tab fit and PTY size', 5000).catch(() => {});
    assert.deepEqual(shown.term, shown.proposed, 'shown tab fits real size ' + JSON.stringify({ hidden, shown }));
    assert.deepEqual(shown.sent, shown.term, 'PTY size sent ' + JSON.stringify({ hidden, shown }));

    // 빠른 크기 변경(분할선 끌기와 같은 연속 변경) 뒤 마지막 크기가 셸에 닿는다.
    for (let i = 0; i < 10; i++) { await metrics(1000 + i * 37, 560 + (i % 3) * 41); await sleep(15); }
    await sleep(900);
    const expected = await evaluate('[__t11.a.terminal.cols,__t11.a.terminal.rows]');
    await evaluate(`api.input(__t11.a.id, 'Write-Output ("PTYSIZE" + [Console]::WindowWidth + "x" + [Console]::WindowHeight)\\r').then(()=>true)`);
    let reported = null;
    await waitFor(async () => {
      reported = await evaluate(`(()=>{const b=__t11.a.terminal.buffer.active;for(let i=b.length-1;i>=Math.max(0,b.length-60);i--){const m=/^PTYSIZE(\\d+)x(\\d+)/.exec(b.getLine(i)?.translateToString(true)??'');if(m)return [+m[1],+m[2]];}return null;})()`);
      return !!reported;
    }, 'PTY size report', 20000);
    assert.deepEqual(reported, expected, 'shell sees final PTY size');
    console.log('T11 wheel/size', JSON.stringify({ results, hidden, shown, expected, reported }));
  } finally {
    await command('Emulation.clearDeviceMetricsOverride', {});
    await evaluate(`(async()=>{const t=__t11;hermitTerminalConfig.update({altScrollArrows:t.prior});
      for(const p of [t.a,t.b])await closePane(p,{confirm:false});delete window.__t11;return true;})()`).catch(() => {});
  }
};
