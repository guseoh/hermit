// 6단계: 상태 파이프와 hermit 명령. 앱 터미널 안의 `hermit status`, 외부 PowerShell의 실행 등록(셸 pid),
// 외부 제어는 설정에서 켰을 때만, 설정 카드.
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

module.exports = async ({ evaluate, waitFor, shot, assert, fs, path, sleep }) => {
  const info = await evaluate('api.statusInfo()');
  assert.ok(fs.existsSync(info.file), '연결 파일이 있다');
  assert.ok(fs.existsSync(info.profile) && fs.existsSync(info.script));

  // 앱 터미널 안: prompt.ps1의 hermit 함수 + HERMIT_STATUS_FILE.
  const shellPane = await evaluate(`(() => { const pane = [...panes.values()].find(p => p.tab.workArea && !p.tab.task && !isAgentLauncher(p.launcher) && !p.exited && p.prompt); return pane?.id ?? null; })()`);
  assert.ok(shellPane, '프롬프트가 뜬 셸이 있어야 한다');
  // 좁은 창(CI 러너 1024px)에서는 출력이 접힌다. 접힌 줄(isWrapped)은 앞줄에 이어 붙여 논리 줄 단위로 찾는다.
  const has = text => `(() => { const b = panes.get(${JSON.stringify(shellPane)}).terminal.buffer.active; let all = ""; for (let i = Math.max(0, b.length - 80); i < b.length; i++) { const line = b.getLine(i); if (line) all += (line.isWrapped ? "" : "\\n") + line.translateToString(true); } return all.includes(${JSON.stringify(text)}); })()`;
  await evaluate(`api.input(${JSON.stringify(shellPane)}, "hermit status\\r").then(() => true)`);
  await waitFor(() => evaluate(has('Hermit · 터미널')), 'hermit status inside Hermit terminal', 30000).catch(async error => {
    // 셸이 무엇을 하고 있었는지 남긴다.
    error.message += ' ' + await evaluate(`(() => { const p = panes.get(${JSON.stringify(shellPane)}), b = p.terminal.buffer.active, out = []; for (let i = Math.max(0, b.length - 40); i < b.length; i++) out.push(b.getLine(i).translateToString(true)); return JSON.stringify({ atPrompt: p.atPrompt, running: p.running, cols: p.terminal.cols, out: out.filter(Boolean).slice(-12) }); })()`).catch(String);
    throw error;
  });
  // 목록에 이 터미널 ID가 보인다(출력이 다 올 때까지 기다린다). 실패하면 화면 끝을 보여 준다.
  await waitFor(() => evaluate(has('[' + shellPane.slice(0, 8) + ']')), 'own terminal id listed', 15000).catch(async error => {
    console.log(await evaluate(`(() => { const b = panes.get(${JSON.stringify(shellPane)}).terminal.buffer.active; const out = []; for (let i = Math.max(0, b.length - 25); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true)); return out.join("\\n"); })()`));
    throw error;
  });
  await evaluate(`activateWorkAreaTab(panes.get(${JSON.stringify(shellPane)}).tab); 0`);
  await shot('9o-hermit-status');

  // 외부 PowerShell: hermit-profile.ps1을 점 소싱하고 가짜 claude를 친다. 실행 중에는 외부 실행으로 보이고(셸 pid), 끝나면 사라진다.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-ext-'));
  const during = path.join(temp, 'during.json');
  fs.writeFileSync(path.join(temp, 'claude.cmd'), `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "${info.script}" status -Json > "${during}"\r\nexit /b 3\r\n`);
  const env = { ...process.env, HERMIT_STATUS_FILE: info.file, PATH: temp + path.delimiter + process.env.PATH };
  delete env.WORKBENCH_PANE;
  const external = await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `. "${info.profile}"; claude; "exit=$LASTEXITCODE pid=$PID"; (hermit status -Json | ConvertFrom-Json).external.Count`], { encoding: 'utf8', env });
  const lines = external.stdout.trim().split(/\r?\n/);
  const pid = Number(/pid=(\d+)/.exec(external.stdout)?.[1]);
  assert.match(external.stdout, /exit=3/, 'CLI 종료 코드는 그대로');
  const seen = JSON.parse(fs.readFileSync(during, 'utf8').replace(/^﻿/, ''));
  assert.equal(seen.external.length, 1, '실행 중에는 외부 셸 실행 하나');
  assert.equal(seen.external[0].agent, 'claude');
  assert.equal(seen.external[0].shellPid, pid, '셸 pid로 등록');
  assert.equal(lines.at(-1), '0', '끝나면 외부 실행 목록에서 빠진다');
  fs.rmSync(temp, { recursive: true, force: true });

  // 외부 제어: 기본 꺼짐 → 켜면 hermit send가 터미널에 글을 보낸다 → 다시 끈다.
  // 출력은 UTF-8로 받는다(외부 콘솔의 기본 코드 페이지는 949).
  const send = async () => execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & "${info.script}" send ${shellPane.slice(0, 8)} Write-Output sent-by-hermit-cli`],
    { encoding: 'utf8', env: { ...process.env, HERMIT_STATUS_FILE: info.file } }).catch(error => error);
  assert.match((await send()).stdout, /외부 제어가 꺼져 있습니다/);
  await evaluate('window.hermitStatusControl.set(true)');
  await send();
  await waitFor(() => evaluate(has('sent-by-hermit-cli')), 'hermit send reaches terminal', 15000);
  // 에이전트가 도는 터미널(실행 기록이 열린 터미널)은 '에이전트 터미널도 허용'을 켜야 받는다.
  const run = await evaluate(`api.runReport({ kind: "run-start", paneId: ${JSON.stringify(shellPane)}, agent: "claude" }).then(result => result?.run?.id ?? null)`);
  assert.ok(run, '셸 터미널에 에이전트 실행을 연다');
  try {
    assert.match((await send()).stdout, /에이전트 터미널은 따로 허용해야/);
    assert.equal(await evaluate('window.hermitStatusControl.getAgents()'), false, '기본 꺼짐');
  } finally {
    await evaluate(`api.runReport({ kind: "run-end", paneId: ${JSON.stringify(shellPane)}, runId: ${JSON.stringify(run)} }).then(() => true)`);
  }
  await evaluate('window.hermitStatusControl.set(false)');

  // 설정 카드: $PROFILE 줄과 외부 제어 스위치.
  await evaluate("openAppSettings(); hermitSettingsHub.selectTab(\"workspace\"); 0");
  await waitFor(() => evaluate(`[...document.querySelectorAll("#app-settings .settings-hub-code")].some(c => c.textContent.includes("hermit-profile.ps1"))`), 'settings card shows profile line');
  assert.equal(await evaluate('document.querySelector("#app-settings input[aria-label=\'외부 제어 허용\']").checked'), false);
  assert.equal(await evaluate('document.querySelector("#app-settings input[aria-label=\'에이전트 터미널도 허용\']").checked'), false);
  await shot('9o-settings-card');
  await evaluate('byId("app-settings").close(); 0');
  await sleep(100);
};
