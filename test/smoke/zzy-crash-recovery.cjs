// 4단계: 화면 프로세스가 죽어도 셸이 이어지고, 앱 로그·진단 파일에 흔적이 남는다.
module.exports = async ({ command, evaluate, waitFor, sleep, shot, assert, fixtures, fs, path, profile }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  const log = () => { try { return fs.readFileSync(path.join(profile, 'logs', 'hermit.log'), 'utf8'); } catch { return ''; } };
  assert.match(log(), /info {2}\[start\] Hermit /, '시작이 로그에 남는다');

  // 잡히지 않은 오류와 거절된 약속도 남고, 토큰은 가려진다.
  await evaluate(`(() => { hermitErrorLog.report(new Error('smoke-report ghp_abcdefghijklmnopqrstuvwxyz')); Promise.reject(new Error('smoke-rejection')).catch(e => { dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: e })); }); return true; })()`);
  await waitFor(() => /smoke-rejection/.test(log()) && /smoke-report/.test(log()), 'renderer errors logged');
  assert.ok(!log().includes('ghp_abcdef'), '토큰은 로그에 남지 않는다');

  // 셸 변수와 전체 화면(대체 화면) 프로그램을 만들어 두고 화면을 죽인다.
  const ids = await evaluate(`(async () => {
    const shell = await newShellTab(${cwd}, workAreaFor());
    const tui = await newShellTab(${cwd}, workAreaFor());
    return { shell: shell.id, tui: tui.id };
  })()`);
  const ready = id => waitFor(() => evaluate(`panes.get(${JSON.stringify(id)})?.atPrompt === true`), 'prompt ' + id, 40000);
  await ready(ids.shell); await ready(ids.tui);
  const tui = path.join(profile, 'fake-tui.cjs');
  fs.writeFileSync(tui, `const draw = () => process.stdout.write('\\x1b[2J\\x1b[HTUI ' + process.stdout.columns + 'x' + process.stdout.rows + ' draw');
process.stdin.setRawMode(true); process.stdin.resume(); // 실제 TUI처럼 원시 입력을 읽어야 크기 변경 신호가 온다
process.stdout.write('\\x1b[?1049h\\x1b[?1002h\\x1b[?1006h'); draw(); process.stdout.on('resize', draw); setInterval(() => {}, 1000);`);
  const type = (id, text) => evaluate(`api.input(${JSON.stringify(id)}, ${JSON.stringify(text + '\r')}).then(() => true)`);
  await type(ids.shell, "$survive = 'alive-' + (40 + 2); echo \"before-$survive\"");
  await type(ids.tui, "node '" + tui.replace(/'/g, "''") + "'");
  const screen = id => evaluate(`(() => { const b = panes.get(${JSON.stringify(id)})?.terminal.buffer.active; if (!b) return ''; let s = b.type + '\\n'; for (let i = 0; i < b.length; i++) s += b.getLine(i).translateToString(true) + '\\n'; return s; })()`);
  await waitFor(async () => (await screen(ids.shell)).includes('before-alive-42'), 'shell output');
  await waitFor(async () => /^alternate\nTUI/.test(await screen(ids.tui)), 'tui drawn');
  await sleep(600);
  const mouse = () => evaluate(`JSON.stringify(panes.get(${JSON.stringify(ids.tui)}).terminal.modes)`);
  const modes = await mouse();

  const pids = await evaluate('api.resources().then(r => Object.fromEntries(r.terminals.map(t => [t.id, t.pid])))');
  command('Page.crash', {}).catch(() => {});
  await waitFor(() => /error \[renderer-gone\] /.test(log()), 'crash logged', 20000);
  await waitFor(() => evaluate('document.readyState === "complete" && typeof restoringLayout === "boolean" && !restoringLayout && scrollbackReady').catch(() => false), 'screen reopened', 60000);
  // 가려진 탭도 복원 때 붙는다.
  await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(ids.shell)})?.running && !!panes.get(${JSON.stringify(ids.tui)})?.running`), 'terminals reattached', 30000);
  await waitFor(() => evaluate('[...document.querySelectorAll("body *")].some(e => e.children.length === 0 && e.textContent.includes("화면이 멈춰 다시 열었습니다"))'), 'recovery notice');
  const after = await evaluate('api.resources().then(r => Object.fromEntries(r.terminals.map(t => [t.id, t.pid])))');
  for (const id of Object.values(ids)) assert.equal(after[id], pids[id], '같은 셸 프로세스가 이어진다');
  assert.ok((await screen(ids.shell)).includes('before-alive-42'), '죽기 전 출력이 다시 보인다');
  await type(ids.shell, 'echo "after-$survive"');
  await waitFor(async () => (await screen(ids.shell)).includes('after-alive-42'), 'shell state survives');

  // 전체 화면 프로그램: 대체 화면과 마우스 보고를 되찾고, 지금 크기로 다시 그린다.
  await evaluate(`selectTab(panes.get(${JSON.stringify(ids.tui)}).tab); true`);
  await waitFor(async () => {
    const size = await evaluate(`(() => { const t = panes.get(${JSON.stringify(ids.tui)}).terminal; return t.cols + 'x' + t.rows; })()`);
    return (await screen(ids.tui)).startsWith('alternate\nTUI ' + size + ' draw');
  }, 'tui repainted at the new size');
  assert.equal(await mouse(), modes, '마우스 보고 같은 터미널 모드가 죽기 전과 같다');
  await shot('crash-recovered');

  // 진단: 로그가 들어 있고 홈 폴더 이름은 가려진다. 터미널에 친 글은 없다.
  const text = await evaluate('api.diagnosticsText()');
  assert.match(text, /## 버전[\s\S]*## 상태[\s\S]*renderer-gone/);
  assert.ok(!text.includes('alive-42'), '터미널 출력은 들어가지 않는다');
  assert.ok(!text.toLowerCase().includes(require('node:os').homedir().toLowerCase()), '홈 폴더 경로는 가려진다');
  await evaluate('hermitDiagnostics().then(() => true)');
  await waitFor(() => evaluate('byId("workbench-tools-dialog").open && /Hermit 진단/.test(byId("workbench-tools-dialog").textContent)'), 'diagnostics dialog');
  await shot('app-diagnostics');
  await evaluate('byId("workbench-tools-dialog").close(); 0');
  await evaluate(`closeWorkAreaItems([panes.get(${JSON.stringify(ids.shell)}).tab, panes.get(${JSON.stringify(ids.tui)}).tab]).then(() => true)`);
};
