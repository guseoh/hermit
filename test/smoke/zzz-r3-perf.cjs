// 3차 분석 B5: 성능 래칫. 가려진 셸 N개가 0.1초마다 한 줄씩 내는 동안 보이는 화면이 하는 일을 재고,
// 한번 줄인 숫자가 되돌아가지 않게 상한을 건다(oh-my-hermes bench/many·ratchet.mjs 방식).
// - 가려진 터미널 그리기 0, 사이드바 다시 그리기는 주기 갱신 한 번까지(출력은 목록 줄 하나만 고친다).
// - 터미널 밖 DOM 변경: 상한(3차 분석 전 8초 892~960번, 그중 '새 출력' 단추가 682번).
// - 50ms 넘는 프레임: 상한. 키 에코 시간은 러너마다 달라 기록만 한다(HERMIT_PERF_STRICT=1이면 단언).
const HIDDEN = 4;
const SECONDS = 4;
// sidebarRenders 1: 주기 갱신(시간 표시 등) 한 번은 정당하다. 출력 때문이라면 수십 번이 된다.
const limits = { sidebarRenders: 1, hiddenRenders: 0, domMutOutsideXterm: 100, newOutputWrites: 0, longFrames: 3 };

module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  try {
    await evaluate(`(async () => { window.__r3p = []; for (let i = 0; i <= ${HIDDEN}; i++) __r3p.push(await newShellTab(${cwd}, workAreaFor())); return true; })()`);
    await waitFor(() => evaluate('__r3p.every(p => p.running && p.atPrompt === true)'), 'perf shells ready', 90000);
    await evaluate('selectTab(__r3p.at(-1).tab, true); 0');
    await sleep(800);
    const result = await evaluate(`(async () => {
      const shown = __r3p.at(-1), hidden = __r3p.slice(0, -1);
      // 가려진 셸마다 0.1초마다 한 줄(에이전트 상태 줄처럼). PowerShell 반복은 실제 PTY 출력이다.
      // 명령이 시작되며 목록 줄이 '실행 중'으로 바뀌는 것은 정당한 갱신이라, 시작한 뒤부터 잰다.
      for (const p of hidden) api.input(p.id, '1..' + (${SECONDS} * 10 + 10) + ' | % { "perf $_"; Start-Sleep -Milliseconds 100 }\\r');
      await new Promise(r => setTimeout(r, 900));
      const renders = () => hermitSidePanel.stats().renders, renders0 = renders();
      let hiddenRenders = 0;
      const subs = hidden.map(p => p.terminal.onRender(() => { hiddenRenders++; }));
      const counts = {};
      let statusWrites = 0;
      const status = new MutationObserver(list => { statusWrites += list.length; });
      for (const pane of __r3p) status.observe(pane.section.querySelector('.hermit-codex-line'), { attributes: true, attributeFilter: ['hidden'] });
      const observer = new MutationObserver(list => { for (const m of list) { if (m.target.closest?.('.xterm')) continue; const key = (m.target.id || String(m.target.className || m.target.nodeName).split(' ')[0]) + ':' + (m.attributeName || m.type); counts[key] = (counts[key] || 0) + 1; } });
      observer.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
      let longFrames = 0, last = performance.now(), run = true;
      const tick = now => { if (now - last > 50) longFrames++; last = now; if (run) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      // 그동안 보이는 셸의 키 에코: 한 글자를 보내고 커서가 움직여 그려질 때까지.
      const echo = [];
      const t = shown.terminal;
      for (let k = 0; k < 12; k++) {
        const start = performance.now(), b0 = t.buffer.active, x0 = b0.cursorX, y0 = b0.cursorY;
        const done = new Promise(r => { const d = t.onWriteParsed(() => { const b = t.buffer.active; if (b.cursorX !== x0 || b.cursorY !== y0) { d.dispose(); const r2 = t.onRender(() => { r2.dispose(); r(performance.now() - start); }); } }); });
        api.input(shown.id, 'x');
        echo.push(await Promise.race([done, new Promise(r => setTimeout(() => r(999), 2000))]));
        await new Promise(r => setTimeout(r, ${SECONDS} * 1000 / 14));
      }
      api.input(shown.id, '\\x15');
      await new Promise(r => setTimeout(r, 600));
      run = false; observer.disconnect(); status.disconnect(); subs.forEach(s => s.dispose());
      echo.sort((a, b) => a - b);
      const newOutputWrites = Object.entries(counts).filter(([k]) => k.startsWith('terminal-new-output')).reduce((s, [, v]) => s + v, 0);
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
      return { sidebarRenders: renders() - renders0, hiddenRenders, statusWrites, domMutOutsideXterm: Object.values(counts).reduce((a, b) => a + b, 0), newOutputWrites, longFrames,
        echoP50: Math.round(echo[6]), echoMax: Math.round(echo.at(-1)), renderer: shown.renderer, top };
    })()`);
    console.log('PERF r3 ' + JSON.stringify(result));
    assert.equal(result.statusWrites, 0, '일반 셸 출력마다 숨긴 CLI 상태줄을 다시 쓰지 않는다');
    // 셸이 실제로 출력했는지(측정이 빈손이 아닌지) 확인한다.
    await waitFor(() => evaluate(`(() => { const b = __r3p[0].terminal.buffer.active; for (let i = 0; i < b.length; i++) if (/^perf \\d+/.test(b.getLine(i)?.translateToString(true) ?? '')) return true; return false; })()`), 'hidden shell output');
    for (const [key, max] of Object.entries(limits)) assert.ok(result[key] <= max, 'perf ' + key + ' ' + result[key] + ' > ' + max + ' ' + JSON.stringify(result));
    if (process.env.HERMIT_PERF_STRICT === '1') assert.ok(result.echoP50 <= 80, 'echo p50 ' + result.echoP50);
  } finally {
    await evaluate(`(async () => { for (const p of window.__r3p ?? []) { api.input(p.id, '\\x03'); if (panes.has(p.id)) await closePane(p, { confirm: false }); } delete window.__r3p; return true; })()`).catch(() => {});
  }
};
