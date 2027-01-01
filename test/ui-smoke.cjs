// Windows Electron regression test with a disposable profile and no live agent turns.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { inspect } = require('node:util');

// CI의 임시 폴더는 짧은 이름(RUNNER~1)이라 셸이 알려 주는 긴 경로와 다르다. 실제 경로로 맞춘다.
require('./temp-scope.cjs').isolateTemp();
const { createCleaner, failureLines, inspectMain, loadScenario, tail } = require('./smoke-trace.cjs');
const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-ui-')));
const repo = path.resolve(__dirname, '..');
const stateFile = path.join(profile, 'workbench-state.json');
const fixtures = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Codex sample', provider: 'codex', cwd: profile },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Claude sample', provider: 'claude', cwd: path.join(profile, 'work') }
];
fs.mkdirSync(fixtures[1].cwd);
fs.writeFileSync(stateFile, JSON.stringify({ version: 1, values: {
  'agent-workbench-tasks-v1': JSON.stringify(fixtures),
  'agent-open-tasks': JSON.stringify(fixtures.map(task => task.id)),
  // 예전에 '이전 화면'을 고른 사용자의 저장값. 이제 읽지 않으므로 모든 화면 시험이 이 값을 가진 채로 지금 화면을 본다.
  'hermit-ui-v1': 'classic',
  // 실제 에이전트 CLI가 뜨지 않게 없는 실행 파일을 지정한다(작업 세션은 PowerShell만 남는다).
  'agent-exe-codex': path.join(profile, 'missing-codex.exe'),
  'agent-exe-claude': path.join(profile, 'missing-claude.exe'),
  'agent-exe-agy': path.join(profile, 'missing-agy.exe')
} }));

let app;
let socket;
let serial = 0;
let port = null;
let stderr = '';
const failedScenarios = [];
const errors = [];
// 기록에 남길 이름과 가리는 규칙. 공개된 CI 기록에 남으므로 경로와 비밀 값은 늘 clean을 거쳐 찍는다.
let current = '본 흐름';
let stalled = null;
const errorScenario = new Map(); // 화면에서 난 오류 → 그때 돌던 시나리오
const clean = createCleaner({ '<프로필>': profile, '<저장소>': repo });
const report = text => console.log(clean(text));

// 시간으로 기다린다(시도 횟수가 아니라). 부하가 큰 PC에서 셸 시작·토스트가 늦어도 45초까지는 기다린다.
// 시나리오가 더 길게 주면 그만큼(짧게 준 값은 45초로 올린다).
async function waitFor(read, label, ms = 0) {
  const deadline = Date.now() + Math.max(ms, 45000);
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() >= deadline) break;
    await sleep(200);
  }
  throw new Error('Timed out waiting for ' + label + '\n' + errors.join('\n'));
}

// 다른 창에 가려지면 Chromium이 창을 hidden으로 보고 requestAnimationFrame·타이머를 멈춰,
// rAF로 그리는 화면을 기다리다 시간 초과가 났다(이 PC에서 가끔 시작부터 hidden). 테스트에서만 끈다.
const keepRendering = [
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion'
];

async function launch(extraArgs = []) {
  stderr = '';
  port = null;
  app = spawn(require('electron'), [...keepRendering, '--remote-debugging-port=0', '.', ...extraArgs], {
    // CLAUDE_CONFIG_DIR: 사용량 집계가 이 PC의 실제 Claude Code 기록(~/.claude)을 읽지 않게 빈 폴더를 준다.
    // 단, 실제 에이전트 턴 시험(HERMIT_REAL_AGENT=1, tg4)은 로그인된 실제 설정이 있어야 하므로 그대로 둔다.
    // HERMIT_LINK_LOG: 터미널·문서 링크가 실제 브라우저를 띄우지 않고 기록만 남긴다(T12). 실제 브라우저 확인(native)은 끈다.
    // HERMIT_MCP_REGISTER_DRY: 설정의 'Hermit MCP 등록' 버튼이 실제 claude·codex 설정을 바꾸지 않고 부를 명령만 돌려준다(T24-c).
    // HERMIT_REMOTE_TRANSPORT: 원격 실행이 ssh 대신 이 프로필 안 '원격 홈'을 로컬 node로 쓴다(T26, 스모크는 실제 ssh를 부르지 않음).
    cwd: repo, env: { ...process.env, AGENT_WORKBENCH_PROFILE: profile, HERMIT_MCP_REGISTER_DRY: '1',
      HERMIT_REMOTE_TRANSPORT: 'local:' + path.join(profile, 'remote-home'), HERMIT_REMOTE_FAKE_AGENT: path.join(__dirname, 'fixtures', 'fake-remote', 'agent.cjs'),
      HERMIT_TALK_FAKE_AGENT: path.join(__dirname, 'fixtures', 'fake-acp.cjs'), // 대화 연결로 도는 Codex 채팅이 진짜 Codex를 부르지 않는다
      HERMIT_TALK_FAKE_AGY: path.join(__dirname, 'fixtures', 'fake-acp-v1.cjs'),
      ...(process.env.HERMIT_REAL_AGENT === '1' ? {} : { CLAUDE_CONFIG_DIR: path.join(profile, 'claude-config') }),
      ...(process.env.HERMIT_NATIVE_ACCEPTANCE === '1' ? {} : { HERMIT_LINK_LOG: path.join(profile, 'links.log') }) }, windowsHide: true
  });
  app.stdout.resume();
  app.stderr.on('data', data => { stderr = (stderr + data).slice(-8000); });
  port = await waitFor(() => {
    if (app.exitCode !== null) throw new Error(stderr);
    return /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1];
  }, 'Electron DevTools');
  // fetch와 WebSocket은 몇몇 포트(5061 따위)를 막는다. 임시 포트가 거기 걸리면 앱이 멀쩡해도 붙지 못하므로 다시 띄운다.
  const blocked = await fetch('http://127.0.0.1:' + port + '/json/version').then(() => false, error => error.cause?.message === 'bad port');
  if (blocked) { await stop(); return launch(extraArgs); }
  const target = await waitFor(async () => {
    const response = await within(fetch('http://127.0.0.1:' + port + '/json/list'), 'DevTools target list');
    return (await response.json()).find(entry => entry.url.endsWith('/index.html'));
  }, 'Hermit renderer');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await within(once(socket, 'open'), 'DevTools connection');
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method !== 'Runtime.exceptionThrown') return;
    errors.push(message.params.exceptionDetails.exception?.description);
    errorScenario.set(errors.at(-1), current);
  });
  await command('Runtime.enable');
  // HERMIT_SMOKE_VIEWPORT=1024x738: 화면이 작은 CI 러너(1024×768)처럼 좁은 창에서 돌린다(창 크기는 그대로, 화면 영역만 줄인다).
  const viewport = /^(\d+)x(\d+)$/.exec(process.env.HERMIT_SMOKE_VIEWPORT ?? '');
  if (viewport) await command('Emulation.setDeviceMetricsOverride', { width: Number(viewport[1]), height: Number(viewport[2]), deviceScaleFactor: 0, mobile: false });
  await waitFor(() => evaluate('document.readyState === "complete" && typeof restoringLayout === "boolean" && !restoringLayout && sessionTabs.size >= 2'), 'workspace restoration');
}

// 앱을 띄우는 동안 메인 프로세스가 멈추면 연결 요청에는 끝이 없다. waitFor와 같은 45초에서 실패로 끝낸다.
async function within(promise, label) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out waiting for ' + label)), 45000); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}

// 답이 없을 때 무엇이 멈췄는지 가른다: 메인 프로세스, 화면 스크립트, 그리기(프레임), IPC. 앱의 마지막 출력도 함께 남긴다.
// 같은 시나리오에서 또 멈추면 메인의 상태만 다시 적는다(풀렸는지 알 수 있게).
async function reportStall(what) {
  const line = text => report('SMOKE-STALL ' + current + ' ' + text);
  const again = stalled === current;
  stalled = current;
  line('답 없음: ' + clean(what).replace(/\s+/g, ' ').slice(0, 300)); // 가린 뒤에 자른다. 잘린 토큰은 가리는 규칙이 알아보지 못한다.
  const main = await inspectMain({ child: app, port });
  line('메인 프로세스: ' + main);
  if (again) return;
  if (main.includes('DevTools 답함')) {
    const ask = async (label, expression) => {
      const started = Date.now();
      const answer = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 5000).then(({ result }) => result.value, error => error.message.split('\n')[0].slice(0, 80));
      line(`${label} ${Date.now() - started}ms ${JSON.stringify(answer)}`);
    };
    await ask('스크립트', '1 + 1');
    await ask('프레임', 'new Promise(resolve => { requestAnimationFrame(() => resolve("그려짐")); setTimeout(() => resolve("프레임 없음"), 3000); })');
    await ask('메인', 'Promise.race([api.home().then(() => "응답"), new Promise(resolve => setTimeout(() => resolve("IPC 없음"), 3000))])');
    await ask('상태', '({ visible: document.visibilityState, focus: document.hasFocus(), panes: panes.size, webgl: [...panes.values()].filter(pane => pane.webgl).length, dialogs: document.querySelectorAll("dialog[open]").length })');
  }
  let log = '';
  try { log = fs.readFileSync(path.join(profile, 'logs', 'hermit.log'), 'utf8'); } catch {}
  // stderr는 끝 8000자만 모으므로 꽉 찼으면 잘린 첫 줄을 버린다.
  for (const [label, text] of [['앱 stderr', stderr.length < 8000 ? stderr : stderr.slice(stderr.indexOf('\n') + 1)], ['앱 로그(hermit.log)', log]]) {
    const lines = tail(clean(text), 30);
    line(label + (lines.length ? ' 마지막 ' + lines.length + '줄' : ' 없음'));
    for (const item of lines) console.log('  | ' + item.slice(0, 500));
  }
}

// probe: 멈춤을 살피는 물음에 주는 짧은 제한 시간(ms). 이때는 멈춤을 다시 보고하지 않는다.
function command(method, params, probe = 0) {
  const client = socket;
  const id = ++serial;
  const caller = new Error(); // 제한 시간은 타이머에서 나므로, 부른 자리(시나리오의 줄)를 여기서 적어 둔다.
  return new Promise((resolve, reject) => {
    const timer = setTimeout(async () => {
      const what = params?.expression ?? method;
      client.removeEventListener('message', onMessage);
      if (!probe && !client.stopped) await reportStall(what).catch(error => report('SMOKE-STALL 상태를 읽지 못함: ' + error.message));
      finish(new Error((probe ? '무응답: ' : 'DevTools command timed out: ') + what + '\n' + errors.join('\n')));
    }, probe || 25000);
    function finish(error, result) {
      clearTimeout(timer);
      client.removeEventListener('message', onMessage);
      if (!error) { resolve(result); return; }
      error.stack = 'Error: ' + error.message + '\n' + caller.stack.split('\n').slice(2).join('\n');
      reject(error);
    }
    function onMessage({ data }) {
      const message = JSON.parse(data);
      if (message.id !== id) return;
      const error = message.error ?? message.result?.exceptionDetails;
      finish(error && new Error(JSON.stringify(error)), message.result);
    }
    client.addEventListener('message', onMessage);
    client.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  return (await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
}

// HERMIT_SMOKE_SHOTS=<폴더>를 주면 주요 화면을 PNG로 남긴다(눈으로 확인용, 기본은 건너뜀).
async function shot(name) {
  const folder = process.env.HERMIT_SMOKE_SHOTS;
  if (!folder) return;
  await sleep(250);
  // 스크린샷은 눈으로 보는 용도다. 찍지 못해도 시험을 실패시키지 않는다.
  let data;
  try { ({ data } = await command('Page.captureScreenshot', { format: 'png' })); }
  catch (error) { console.warn('screenshot skipped: ' + name + ' (' + String(error.message).split('\n')[0] + ')'); return; }
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name + '.png'), Buffer.from(data, 'base64'));
}

async function stop() {
  if (socket) { socket.stopped = true; socket.close(); }
  if (!app?.pid || app.exitCode !== null || app.signalCode !== null) return;
  const stopped = once(app, 'exit');
  if (app.kill()) await stopped;
}

async function drag(from, target) {
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, x: from[0], y: from[1] });
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, x: from[0] + 12, y: from[1] + 12 });
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 1, x: target[0], y: target[1] });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: target[0], y: target[1] });
}

async function run() {
  await launch();
  // 셸 시작 진단 알림(3차 분석 B1)은 그 시나리오(zzz-r3-shell-start)만 본다. 느린 러너에서 다른 시나리오의 알림을 흔들지 않게 미룬다.
  // (setTimeout은 2^31ms를 넘으면 바로 불리므로 Infinity가 아니라 큰 수를 쓴다.)
  await evaluate('Object.assign(window.hermitShellStart, { slowMs: 1e9, stuckMs: 1e9 }); 0');
  await evaluate('byId("resource-menu").showPopover()');
  await waitFor(() => evaluate('byId("resource-rows").rows.length >= 2'), 'app-only memory snapshot');
  assert.match(await evaluate('byId("resource-rows").rows[0].cells[1].textContent'), /^[1-9]\d*\.\d MiB$/);
  await evaluate('byId("resource-menu").hidePopover()');

  // 스크래치 셸: Ctrl+`는 아래 서랍이 아니라 지금 작업 영역의 일반 탭으로 연다.
  await evaluate('toggleTerminalPanel().then(() => true)');
  await waitFor(() => evaluate('scratchShellTabs().some(t => t === active)'), 'scratch shell tab opened');
  assert.equal(await evaluate('byId("floating-terminal").hidden'), true, '아래 서랍은 열리지 않는다');
  await evaluate('closeWorkAreaItems(scratchShellTabs()).then(() => true)');
  await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch shell closed');

  // 작업 세션: 작업을 고르면 그 작업 폴더에서 에이전트 CLI를 실행하는 터미널 탭이 열린다.
  // (시험에서는 에이전트 실행 파일을 없는 경로로 두어 실제 CLI는 뜨지 않고, PowerShell만 남는다.)
  await evaluate('chooseTask(tasks[1]); 0');
  await waitFor(() => evaluate('!!sessionTabs.get(tasks[1].id)?.activePane?.running'), 'Claude session terminal');
  assert.deepEqual(await evaluate('(()=>{const tab=sessionTabs.get(tasks[1].id); return [tab.task===tasks[1], tab.name, tab.activePane.launcher, tab.activePane.cwd, uuidPattern.test(tasks[1].sessionId), tab.workArea.current===tab];})()'),
    [true, fixtures[1].name, 'claude', fixtures[1].cwd, true, true]);
  await waitFor(() => evaluate('sessionTabs.get(tasks[1].id).activePane.agentState === "missing"'), 'missing agent CLI reported');
  assert.deepEqual(await evaluate('(()=>{const p=sessionTabs.get(tasks[1].id).activePane;return [p.badge.textContent,p.failure?.kind,p.hookState,p.running]})()'),
    ['시작 실패','launch','failed',true], 'CLI 시작 실패 뒤에도 셸은 유지되고 상태는 실패로 남는다');
  // 평소의 셸 터미널은 상태 배지를 숨긴다(연결됨은 보이지 않는다).
  await evaluate('newShellTab(tasks[0].cwd).then(() => true)');
  await waitFor(() => evaluate('workAreaFor().current?.activePane?.running && workAreaFor().current.activePane.launcher === "shell"'), 'plain shell tab');
  assert.equal(await evaluate('workAreaFor().current.activePane.badge.hidden'), true);
  await evaluate('window.shellTab=workAreaFor().current; 0');

  // 균일한 탭바: 작업 탭을 오른쪽 가장자리로 끌어 분할하면 두 패널의 탭바가 같은 높이에 같은 높이로 선다.
  await evaluate('activateWorkAreaTab(sessionTabs.get(tasks[1].id)); 0');
  const [from, edge] = await evaluate('(() => {const tab = document.querySelector(".work-tab[data-task-id=\\"' + fixtures[1].id + '\\"] .work-tab-select").getBoundingClientRect();const panel = sessionTabs.get(tasks[1].id).workArea.panel.getBoundingClientRect();return [[tab.left+tab.width/2, tab.top+tab.height/2],[panel.right-10,panel.top+panel.height/2]]})()');
  await drag(from, edge);
  await waitFor(() => evaluate('document.querySelectorAll("#panel-tree .workspace-panel").length === 2'), 'dragged task tab into a split');
  assert.deepEqual(await evaluate('(()=>{const bars=[...document.querySelectorAll("#panel-tree .pane-tabbar")].map(bar=>bar.getBoundingClientRect()); return [bars.length, new Set(bars.map(rect=>Math.round(rect.top))).size, new Set(bars.map(rect=>Math.round(rect.height))).size, Math.round(bars[0].height)];})()'), [2, 1, 1, 36], '탭 줄 높이 = 맨 위 줄(이전 화면 32px, 새 화면 36px)');
  await shot('split-tabbars');
  assert.equal(await evaluate('reviewCwd()'), fixtures[1].cwd);
  // 아래로 분할한 패널도 같은 높이의 탭바를 갖는다.
  await evaluate('splitArea(sessionTabs.get(tasks[1].id).workArea, "down").then(() => true)');
  await waitFor(() => evaluate('document.querySelectorAll("#panel-tree .workspace-panel").length === 3'), 'split down');
  assert.equal(await evaluate('new Set([...document.querySelectorAll("#panel-tree .pane-tabbar")].map(bar=>Math.round(bar.getBoundingClientRect().height))).size'), 1);
  // 탭 우클릭 메뉴(모든 탭 공통)와 가운데 클릭 닫기.
  await evaluate('(()=>{const tab=workAreaFor().current; showTabMenu(tab, 200, 120); return true;})()');
  assert.deepEqual(await evaluate('[...document.querySelector(".context-menu").querySelectorAll("button")].map(node=>node.textContent)'),
    ['이름 변경', '같은 폴더에서 새 터미널', '옮기기', '오른쪽으로 분할해 옮기기', '아래로 분할해 옮기기', '스크래치로 내리기', '폴더', '경로 복사', '탐색기에서 열기', '닫기Ctrl+Shift+W', '여러 탭 닫기', '다른 탭', '왼쪽 탭', '오른쪽 탭', '이 패널의 탭 모두', '모든 패널의 탭 모두']);
  await evaluate('document.querySelector(".context-menu").hidePopover(); 0');
  await evaluate('(()=>{const row=[...document.querySelectorAll(".work-tab")].find(node=>node.workspaceTab===workAreaFor().current); row.querySelector(".work-tab-select").dispatchEvent(new MouseEvent("auxclick",{button:1,bubbles:true})); return true;})()');
  await waitFor(() => evaluate('document.querySelectorAll("#panel-tree .workspace-panel").length === 2'), 'middle click closes the tab and its empty panel');

  await evaluate('window.noteFixture=buildNoteTab({id:"fixture-note",name:"Test note",text:"- 항목",cwd:tasks[0].cwd,view:"source"}); attachWorkAreaTab(noteFixture,shellTab.workArea);');
  await evaluate('(()=>{const input=noteFixture.host.querySelector(".note-source");input.setSelectionRange(4,4);input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));})()');
  assert.equal(await evaluate('noteFixture.host.querySelector(".note-source").value'), '- 항목\n- ');
  await evaluate('noteFixture.text="- 항목"; noteFixture.setView("rich")');
  await waitFor(() => evaluate('!!noteFixture.host.querySelector(".tiptap li")'), 'rich note list');
  // 편집기는 다음 프레임에 스스로 포커스를 잡는다. 커서를 놓은 직후에 그 포커스가 오면 커서가 맨 앞으로 되돌아가므로 먼저 기다린다.
  await waitFor(() => evaluate('document.activeElement === noteFixture.host.querySelector(".tiptap")'), 'rich note focus');
  await evaluate('(()=>{const editor=noteFixture.host.querySelector(".tiptap"); const p=editor.querySelector("li p"); editor.focus(); const r=document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r);})()');
  const enter = () => command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await enter();
  // 개수만 보면 커서가 맨 앞에 있어 빈 항목이 앞에 생긴 때도 지나간다. 둘째가 빈 항목인지 본다.
  await waitFor(() => evaluate('noteFixture.host.querySelectorAll(".tiptap li").length === 2'), 'continued rich bullet');
  assert.deepEqual(await evaluate('[...noteFixture.host.querySelectorAll(".tiptap li")].map(li => li.textContent)'), ['항목', '']);
  // 두 번째 Enter 전에 커서를 빈 둘째 항목에 다시 둔다(그 사이 포커스가 다른 곳으로 가면 Enter가 엉뚱한 곳에 간다).
  await evaluate('(()=>{const editor=noteFixture.host.querySelector(".tiptap"); const p=[...editor.querySelectorAll("li p")].at(-1); editor.focus(); const r=document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r);})()');
  await enter();
  await waitFor(() => evaluate('noteFixture.host.querySelectorAll(".tiptap li").length === 1'), 'exit empty rich bullet');
  await evaluate('noteFixture.setView("source",false)');
  const sourceNote = await evaluate('noteFixture.text');
  await evaluate('void openPreviewPanel(shellTab.workArea, { cwd: tasks[0].cwd });');
  await evaluate('byId("resource-menu").showPopover()');
  await waitFor(() => evaluate('byId("resource-rows").rows.length >= 3'), 'terminal memory snapshot');
  await evaluate('byId("resource-menu").hidePopover()');

  // 관제: 칸 위에 겹쳐 열리고, 기다리는 작업이 맨 위 '답할 것'에 카드로 놓인다.
  await evaluate("focusWorkspacePanel(shellTab.workArea.panel); hermitControl.open({ view: 'flow' }); 0");
  await evaluate('(()=>{const state=runtime(tasks[1]); state.tuiState="waiting"; updateTaskStatus(tasks[1]); return true;})()');
  await waitFor(() => evaluate('Boolean(document.querySelector(".ct-need[data-kind=waiting]"))'), 'control need card');
  assert.equal(await evaluate('document.querySelector(".work-tab[data-task-id=\\"' + fixtures[1].id + '\\"] .state-glyph").dataset.state'), 'waiting');
  await shot('control-needs');
  await evaluate('(()=>{const state=runtime(tasks[1]); state.tuiState=undefined; updateTaskStatus(tasks[1]); activateWorkAreaTab(shellTab,false); return true;})()');

  // 재시작 후 복원: 분할 트리, 작업 세션 탭(보이는 것만 실행), 셸·노트·미리보기.
  await evaluate('saveWorkbenchLayout()');
  const saved = await evaluate('localStorage.getItem(workspaceLayoutKey)');
  await waitFor(() => JSON.parse(fs.readFileSync(stateFile, 'utf8')).values['agent-workspace-layout-v3'] === saved, 'layout saved on disk');
  await stop();
  await launch();
  assert.equal(await evaluate('document.querySelectorAll("#panel-tree .workspace-panel").length'), 2);
  assert.equal(await evaluate('sessionTabs.get(tasks[1].id).workArea.panel !== sessionTabs.get(tasks[0].id).workArea.panel'), true);
  assert.equal(await evaluate('[...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(panel=>[...panel.workArea.tabs]).filter(tab => tab.overlay).length'), 0, '관제는 탭으로 되살리지 않는다');
  assert.equal(await evaluate('noteTabs.get("fixture-note").text'), sourceNote);
  await waitFor(() => evaluate('!!sessionTabs.get(tasks[1].id)?.activePane?.running'), 'visible task session started after restart');

  await evaluate('window.confirmResult=confirmAction({title:"확인",target:"C:/repo\\nmain → origin/main",result:"푸시합니다.",confirmLabel:"푸시",danger:true}); 0');
  assert.equal(await evaluate('byId("confirm-dialog").open && document.activeElement.id'), 'confirm-cancel');
  assert.equal(await evaluate('[...byId("confirm-details").children].map(node=>node.textContent).join("|")'), '대상|C:/repo\nmain → origin/main|결과|푸시합니다.');
  // 대화상자를 연 직후 몇 ms 안의 Esc는 Chromium이 놓칠 수 있어(사람은 그렇게 빨리 누르지 않는다) 잠시 기다린다.
  await sleep(300);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor(() => evaluate('!byId("confirm-dialog").open'), 'confirm closed with Escape');
  assert.equal(await evaluate('Promise.race([confirmResult, new Promise(resolve => setTimeout(() => resolve("pending"), 2000))])'), false);
  await evaluate('window.confirmResult=confirmAction({title:"확인",result:"지웁니다.",details:[["파일","3개"]]}); 0');
  assert.deepEqual(await evaluate('[byId("confirm-details").hidden, byId("confirm-details").childElementCount, byId("confirm-note").hidden, byId("confirm-accept").textContent, byId("confirm-accept").className]'), [false, 4, true, "계속", ""]);
  await evaluate('byId("confirm-accept").click()');
  assert.equal(await evaluate('confirmResult'), true);
  await evaluate('window.confirmResult=confirmAction({title:"확인"}); byId("confirm-cancel").click()');
  assert.equal(await evaluate('confirmResult'), false);

  // 파일 탐색·내용 검색: 트리를 펼쳐 파일을 소스 탭으로 열고, 검색 결과를 누르면 그 줄로 간다. 선택한 줄은 활성 터미널에 붙여 넣는다.
  fs.mkdirSync(path.join(fixtures[0].cwd, 'hermit-src'), { recursive: true });
  fs.writeFileSync(path.join(fixtures[0].cwd, 'hermit-src', 'main.js'), 'function login() { return true; }\nconst token = "abc";\n' + Array(80).fill('// filler').join('\n') + '\nlogin();\n');
  await evaluate('(()=>{const tab=sessionTabs.get(tasks[0].id); activateWorkAreaTab(tab,false); focusWorkspacePanel(tab.workArea.panel); openReview("files"); return true;})()');
  await waitFor(() => evaluate('!!byId("files-tree").querySelector(".files-row[data-path=\\"hermit-src\\"]")'), 'files tree root');
  await evaluate('byId("files-tree").querySelector(".files-row[data-path=\\"hermit-src\\"]").click(); 0');
  await waitFor(() => evaluate('!!byId("files-tree").querySelector(".files-row[data-path=\\"hermit-src/main.js\\"]")'), 'folder expanded');
  await evaluate('byId("files-tree").querySelector(".files-row[data-path=\\"hermit-src/main.js\\"]").click(); 0');
  await waitFor(() => evaluate('!!workAreaFor().current?.sourceFile'), 'source tab opened');
  const sourceTab = 'workAreaFor().current';
  assert.deepEqual(await evaluate('(()=>{const host=' + sourceTab + '.host; return [' + sourceTab + '.sourceFile.path, host.querySelector(".source-gutter").textContent.split("\\n").length, host.querySelector(".source-code .tok-keyword").textContent];})()'), ['hermit-src/main.js', 84, 'function']);
  assert.equal(await evaluate('!!' + sourceTab + '.host.querySelector(".editor-open button")'), true, 'source tab offers opening in an external editor');
  await evaluate('(()=>{openReview("search"); const input=byId("search-query"); input.value="login()"; byId("search-form").requestSubmit(); return true;})()');
  await waitFor(() => evaluate('byId("search-results").querySelectorAll(".search-match").length === 2'), 'search results');
  assert.match(await evaluate('byId("search-summary").textContent'), /^파일 1개 · 2곳/);
  assert.equal(await evaluate('byId("search-results").querySelector(".search-match mark").textContent'), 'login()');
  await evaluate('byId("search-results").querySelectorAll(".search-match")[1].click(); 0');
  await waitFor(() => evaluate(sourceTab + '.sourceLine === 83'), 'jump to search match line');
  await shot('source-tab');
  await evaluate('(()=>{const code=' + sourceTab + '.host.querySelector(".source-code"); const walker=document.createTreeWalker(code, NodeFilter.SHOW_TEXT); let node; while ((node=walker.nextNode()) && !node.textContent.includes("token")); const start=node.textContent.indexOf("token"); const range=document.createRange(); range.setStart(node,start); range.setEnd(node,start+5); getSelection().removeAllRanges(); getSelection().addRange(range); window.pasted=[]; window.realMenu=window.ptyBridge.openTargetMenu; window.ptyBridge.openTargetMenu=(trigger,text,options)=>{pasted.push([text,options.label,trigger.getAttribute("aria-haspopup")]);}; [...' + sourceTab + '.host.querySelectorAll("button")].find(b=>b.textContent.includes("터미널로…")).click(); return true;})()');
  await waitFor(() => evaluate('pasted.length === 1'), 'source lines pasted');
  assert.deepEqual(await evaluate('(()=>{window.ptyBridge.openTargetMenu=realMenu; return pasted[0];})()'), ['hermit-src/main.js:L2\n```js\nconst token = "abc";\n```', 'hermit-src/main.js:L2', 'menu']);
  // 실제 붙여넣기: 활성 터미널(작업 세션의 PowerShell)에 글이 들어가고 Enter는 보내지 않는다.
  // 이 터미널은 앞에서 탭을 고른 때에야 켜진다. 시작 전이면 글은 클립보드로만 가므로 프롬프트를 기다리고, 붙여 넣었는지도 확인한다.
  await waitFor(() => evaluate('(()=>{const pane=sessionTabs.get(tasks[0].id).activePane; return pane?.running && pane.atPrompt;})()'), 'task terminal at prompt');
  assert.equal(await evaluate('(()=>{const pane=sessionTabs.get(tasks[0].id).activePane; return window.ptyBridge.pasteToActiveTerminal("hermit-paste-probe", { pane, focus: false, label: "시험" });})()'), true, '터미널에 붙여 넣음');
  await waitFor(() => evaluate('(()=>{const pane=sessionTabs.get(tasks[0].id).activePane; return readTerminalRows(pane.terminal.buffer.active, 0, pane.terminal.buffer.active.length).includes("hermit-paste-probe");})()'), 'pasted text echoed by the shell');
  await evaluate('api.input(sessionTabs.get(tasks[0].id).activePane.id, String.fromCharCode(3)).then(()=>true)');
  await evaluate('saveWorkbenchLayout(); 0');
  assert.equal(await evaluate('localStorage.getItem(workspaceLayoutKey).includes(\'"type":"source","root"\')'), true);
  await evaluate('(()=>{const tab=' + sourceTab + '; closeDocumentTab(tab); openReview("changes"); return true;})()');

  // diff: Shift+클릭으로 범위를 고르면 선택 옆에 액션이 뜨고, 파일 diff를 새 탭에서 한 줄·좌우로 본다.
  const { execFileSync } = require('node:child_process');
  const gitIn = (...args) => execFileSync('git', ['-C', fixtures[1].cwd, ...args], { stdio: 'ignore' });
  gitIn('init', '-q');
  gitIn('config', 'user.email', 'smoke@example.com');
  gitIn('config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(fixtures[1].cwd, 'calc.js'), 'const a = 1;\nconst b = 2;\nconst c = 3;\nconsole.log(a + b + c);\n');
  gitIn('add', '.');
  gitIn('commit', '-q', '-m', 'init');
  fs.writeFileSync(path.join(fixtures[1].cwd, 'calc.js'), 'const a = 10;\nconst b = 20;\nconst c = 3;\nconst d = 4;\nconsole.log(a + b + c + d);\n');
  await evaluate('(()=>{const tab=sessionTabs.get(tasks[1].id); activateWorkAreaTab(tab,false); focusWorkspacePanel(tab.workArea.panel); openReview("changes"); return true;})()');
  await waitFor(() => evaluate('reviewCwd() === ' + JSON.stringify(fixtures[1].cwd) + ' && !!byId("changes-list").querySelector(".change-file[data-file=\\"calc.js\\"]")'), 'changes list');
  await evaluate('byId("changes-list").querySelector(".change-file[data-file=\\"calc.js\\"]").closest(".change-row").querySelector(".diff-preview").click(); 0');
  await waitFor(() => evaluate('chosenPatch?.order?.length >= 6'), 'patch rows');
  await evaluate('(()=>{const order=chosenPatch.order; order[0].row.click(); order[3].row.dispatchEvent(new MouseEvent("click",{bubbles:true,shiftKey:true})); return true;})()');
  assert.deepEqual(await evaluate('[chosenPatch.selected.size, byId("patch-float").hidden, byId("patch-float-count").textContent]'), [4, false, '4줄']);
  await evaluate('window.pasted=[]; window.realPaste=window.ptyBridge.pasteToActiveTerminal; window.ptyBridge.pasteToActiveTerminal=async(text,options)=>{pasted.push([text,options.label]); return true;}; byId("attach-diff").click(); 0');
  await waitFor(() => evaluate('pasted.length === 1'), 'diff lines pasted');
  assert.match(await evaluate('(()=>{window.ptyBridge.pasteToActiveTerminal=realPaste; return pasted[0][0];})()'), /^검토 대상: calc\.js:L1-L2 \(작업 트리\)\n```diff\n/);
  await evaluate('byId("patch-float-clear").click(); 0');
  assert.deepEqual(await evaluate('[chosenPatch.selected.size, byId("patch-float").hidden]'), [0, true]);
  await evaluate('byId("changes-list").querySelector(".change-file[data-file=\\"calc.js\\"]").click(); 0');
  await waitFor(() => evaluate('!!document.querySelector(".diff-tab .diff-line.add")'), 'diff tab opened');
  const diffTab = 'document.querySelector(".diff-tab")';
  assert.deepEqual(await evaluate('(()=>{const host=' + diffTab + '; return [host.querySelectorAll(".diff-line.add").length, host.querySelectorAll(".diff-line.remove").length, host.querySelector(".diff-line.add .tok-keyword")?.textContent];})()'), [4, 3, 'const']);
  assert.equal(await evaluate('!!' + diffTab + '.querySelector(".editor-open button")'), true, 'diff tab offers opening in an external editor');
  await evaluate('[...' + diffTab + '.querySelectorAll("[data-diff-mode]")].find(node=>node.dataset.diffMode==="split").click(); 0');
  assert.deepEqual(await evaluate('(()=>{const host=' + diffTab + '; return [host.dataset.mode, host.querySelectorAll(".diff-pair").length, host.querySelectorAll(".diff-half.blank").length];})()'), ['split', 5, 1]);
  await shot('diff-tab');
  await evaluate('saveWorkbenchLayout(); 0');
  assert.equal(await evaluate('localStorage.getItem(workspaceLayoutKey).includes(\'"type":"diff","cwd"\')'), true);
  await evaluate('(()=>{localStorage.removeItem("workbench.diff-mode"); const tab=[...document.querySelectorAll("#panel-tree .workspace-panel")].flatMap(panel=>[...panel.workArea.tabs]).find(item=>item.host?.classList.contains("diff-tab")); if (tab) closeDocumentTab(tab); return true;})()');

  // 작업 이름: 첫 요청에서 이름을 만든다(이어받기·채팅 연결이 쓴다).
  assert.equal(await evaluate('hermitWorkName.nameFromPrompt("## `로그인` 오류를   고쳐 줘\\n자세한 내용")'), '로그인 오류를 고쳐 줘');
  assert.equal(await evaluate('hermitWorkName.nameFromPrompt("/plan " + "가나다라마 ".repeat(10))'), Array(6).fill('가나다라마').join(' ') + '…');

  // 터미널 열기: 상세 열기 창에서 도구·위치·worktree를 고른다.
  assert.equal(await evaluate('!!byId("task-dialog") || !!byId("nav-new-task")'), false);
  await evaluate('openLaunchDialog(); 0');
  await waitFor(() => evaluate('byId("launch-dialog").open'), 'launch dialog');
  assert.deepEqual(await evaluate('[[...byId("launch-kind").options].map(o => o.value), byId("launch-worktree").checked, byId("launch-worktree-note").hidden]'),
    [['shell', 'codex', 'claude', 'agy'], false, true]);
  await evaluate('byId("launch-worktree").checked = true; byId("launch-worktree").dispatchEvent(new Event("change")); 0');
  assert.equal(await evaluate('byId("launch-worktree-note").hidden'), false);
  await evaluate('byId("launch-dialog").close(); 0');
  const panesBefore = await evaluate('panes.size');
  // 왼쪽 +는 고르기와 시작을 한 창에 둔다(hermitStart). 셸을 골라 지금 패널의 새 탭으로 연다.
  await evaluate('byId("nav-new-terminal").click(); 0');
  await waitFor(() => evaluate('Boolean(byId("start-dialog")?.open)'), 'start dialog opened from the sidebar +');
  await shot('launcher');
  await evaluate('document.querySelector("#start-dialog [data-id^=\\"shell:\\"]").click(); document.querySelector("#start-dialog .sd-start").click(); 0');
  await waitFor(() => evaluate('!byId("start-dialog").open'), 'start dialog closed');
  await waitFor(() => evaluate('panes.size === ' + panesBefore + ' + 1'), 'shell opened from the start dialog');
  assert.deepEqual(await evaluate('[currentPane()?.launcher, !!currentPane()?.tab?.task]'), ['shell', false]);

  // 작업 탭을 닫으면 작업은 "닫은 작업"으로 남고, 다시 고르면 같은 세션 ID로 연다.
  await evaluate('closeWorkTab(tasks[1], { confirm: false }).then(() => true)');
  assert.deepEqual(await evaluate('[sessionTabs.has(tasks[1].id), closedTasks.has(tasks[1].id), openTasks.has(tasks[1].id)]'), [false, true, false]);
  const session = await evaluate('tasks[1].sessionId');
  await evaluate('chooseTask(tasks[1]); 0');
  await waitFor(() => evaluate('!!sessionTabs.get(tasks[1].id)?.activePane'), 'reopened task session');
  assert.deepEqual(await evaluate('[tasks[1].sessionId, closedTasks.has(tasks[1].id), sessionTabs.get(tasks[1].id).activePane.session.id]'), [session, false, session]);

  assert.deepEqual(await evaluate('[launcherName("agy"), launcherName("claude", true)]'), ['Antigravity', 'Claude']);

  // 탭 탐색: Ctrl+1~9는 탭 줄 순서, Ctrl+Tab은 최근 사용 순서. Ctrl을 떼면 확정된다.
  const ctrl = async (key, code, keyCode, shift = false) => {
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers: 2 | (shift ? 8 : 0) });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers: 2 | (shift ? 8 : 0) });
  };
  const releaseCtrl = () => command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 });
  await evaluate('window.navArea=sessionTabs.get(tasks[0].id).workArea; 0');
  const tabIndex = () => evaluate('(()=>{const area=navArea; return [...area.strip.children].map(row=>row.workspaceTab).filter(Boolean).indexOf(area.current);})()');
  await evaluate('document.activeElement?.blur(); focusWorkspacePanel(navArea.panel); 0');
  const tabCount = await evaluate('[...navArea.strip.children].filter(row=>row.workspaceTab).length');
  assert.ok(tabCount >= 3, 'needs at least three tabs, got ' + tabCount);
  await ctrl('1', 'Digit1', 49); await releaseCtrl();
  assert.equal(await tabIndex(), 0);
  await ctrl('2', 'Digit2', 50); await releaseCtrl();
  assert.equal(await tabIndex(), 1);
  await ctrl('9', 'Digit9', 57); await releaseCtrl();
  assert.equal(await tabIndex(), tabCount - 1);
  await ctrl('Tab', 'Tab', 9); await releaseCtrl();
  assert.equal(await tabIndex(), 1, 'Ctrl+Tab returns to the previous tab');
  await ctrl('Tab', 'Tab', 9); await releaseCtrl();
  assert.equal(await tabIndex(), tabCount - 1, 'Ctrl+Tab toggles between the two most recent tabs');
  await evaluate('document.activeElement?.blur(); focusWorkspacePanel(navArea.panel); 0');
  await ctrl('p', 'KeyP', 80); await releaseCtrl();
  await waitFor(() => evaluate('byId("workbench-tools-dialog").open && byId("workbench-tools-title").textContent === "파일 빠른 열기"'), 'Ctrl+P quick open');
  await evaluate('byId("workbench-tools-dialog").close(); 0');
  // 기능별 시나리오(test/smoke/*.cjs): 이름순으로 같은 앱에서 이어서 돈다. 새 기능은 이 파일 대신 시나리오 파일을 더한다.
  // HERMIT_SMOKE_DIR: 시나리오를 읽을 다른 폴더(멈춤 기록을 보는 test/smoke-stall-check.cjs가 쓴다).
  const scenarios = process.env.HERMIT_SMOKE_DIR || path.join(__dirname, 'smoke');
  const ui = require('./smoke-ui.cjs')({ evaluate, waitFor });
  // HERMIT_SMOKE_ONLY=9d,9a: 이름이 그 접두어로 시작하는 시나리오만(본 흐름은 늘 돈다). core는 핵심 목록(smoke-core.cjs).
  for (const name of require('./smoke-core.cjs').selectScenarios(fs.existsSync(scenarios) ? fs.readdirSync(scenarios) : [], process.env.HERMIT_SMOKE_ONLY)) {
    current = name;
    // 시작할 때 이름을 찍는다. 작업이 통째로 끊겨도 어디까지 갔는지 남는다.
    console.log('SMOKE-RUN ' + name);
    const started = Date.now();
    try {
      // restart: 앱을 끄고 같은 프로필로 다시 띄운다(다시 열기 계약을 보는 시나리오용).
      await loadScenario(path.join(scenarios, name))({ ui, evaluate, command, waitFor, sleep, shot, assert, fs, path, fixtures, profile, errors, restart: async (extraArgs) => { await stop(); await launch(extraArgs); } });
      console.log('SMOKE-OK ' + name + ' ' + ((Date.now() - started) / 1000).toFixed(1) + '초');
    } catch (error) {
      // HERMIT_SMOKE_KEEP_GOING=1: 실패한 시나리오를 적어 두고 다음 시나리오로 간다(실패 목록을 한 번에 모을 때). 앞 시나리오가 남긴 상태 때문에
      // 뒤 시나리오가 덩달아 실패할 수 있으니, 고친 뒤에는 기본 방식(첫 실패에서 멈춤)으로 다시 확인한다.
      if (!process.env.HERMIT_SMOKE_KEEP_GOING) throw error;
      await reportFailure(error);
      failedScenarios.push(name);
      errors.length = 0;
      // 실패한 시나리오가 열어 둔 창이 남으면 뒤 시나리오가 모두 그 창 뒤에서 돌아 포커스가 막힌다. 닫고 넘어간다.
      await evaluate('for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close(); 0').catch(() => {});
    }
  }
  current = [...new Set(errors.map(text => errorScenario.get(text)))].join(', ') || '마무리';
  if (failedScenarios.length) throw new Error('실패한 시나리오 ' + failedScenarios.length + '개: ' + failedScenarios.join(', '));
  assert.deepEqual(errors, [], JSON.stringify(errors, null, 1));
  console.log('Hermit Electron smoke passed');
  await stop();
}

// 시험 프로필의 실행 서비스(T22, 시나리오가 켰을 때만 있음)가 남았으면 끈다. 다른 프로필의 서비스는 건드리지 않는다.
function stopProfileService() {
  try {
    const info = require('../main/service/client.cjs').locate(profile);
    if (info?.pid) process.kill(info.pid);
  } catch {}
}
// 실패한 시나리오의 이름과 오류(정리 중 오류에 가려진 원래 오류부터). 기다리다 실패했는데 멈춤을 아직 적지 않았으면 함께 적는다.
async function reportFailure(error) {
  for (const line of failureLines(current, error, clean)) console.log(line);
  if (stalled !== current && /timed out/i.test(String(error?.message))) await reportStall(String(error.message).split('\n')[0]);
}
// 앱을 끄기 전에 적는다. 끄다가 난 오류가 시험의 오류를 가리지 않게 따로 찍는다.
run().catch(async error => {
  process.exitCode = 1;
  if (!failedScenarios.length) await reportFailure(error).catch(failed => console.error(clean(inspect(failed))));
  console.error(clean(inspect(error)));
  console.error('화면 시험 실패: ' + (failedScenarios.join(', ') || current));
}).finally(async () => {
  try { await stop(); } finally { stopProfileService(); }
}).catch(error => { console.error(clean(inspect(error))); process.exitCode = 1; });
