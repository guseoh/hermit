// T26(창): 모의 원격(ssh 대신 로컬 node로 실행기) — 설정에서 등록 → 실행기 설치·연결 확인 → 기준 커밋 불일치로 시작 거절 →
// 맞춘 뒤 범위 확인·시작 → 원격 실행 탭 출력 → 끊김 → 같은 ID로 재연결(중복 0) → 결과 패치 로컬 적용 → 취소 → 앱 재시작 뒤 다시 보내지 않음.
module.exports = async ({ evaluate, waitFor, assert, profile, shot, fs, path, restart }) => {
  const { execFileSync } = require('node:child_process');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const base = path.join(profile, 'tg10');
  const remoteWs = path.join(base, 'remote-ws');
  const local = path.join(base, 'local');
  fs.mkdirSync(remoteWs, { recursive: true });
  git(remoteWs, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(remoteWs, 'README.md'), 'remote\n');
  git(remoteWs, 'add', '-A'); git(remoteWs, 'commit', '-q', '-m', 'init');
  git(base, 'clone', '-q', remoteWs, local);
  const remoteHome = path.join(profile, 'remote-home');
  const { createControlStore } = require('../../main/control-store.cjs');
  createControlStore(profile, { env: {} }).set({ remote: false }, 'test');

  // 1) 설정 › 작업공간 › 원격 실행기: 전체 스위치 켜기, 등록, 실행기 설치(두 번 눌러야), 연결 확인.
  await evaluate('openAppSettings(); hermitSettingsHub.selectTab("workspace"); 0');
  await waitFor(() => evaluate('!!document.querySelector("#settings-remote") && !!window.hermitRemoteState'), 'remote card');
  await evaluate('document.querySelector("#settings-remote input[aria-label=\'원격 실행 허용\']").click(); 0');
  await waitFor(() => createControlStore(profile, { env: {} }).get().stored.remote === true, 'control.remote on');
  await evaluate(`(() => {
    const card = document.querySelector('#settings-remote');
    card.querySelector('details').open = true;
    card.querySelector('[name="remote-alias"]').value = 'mock-remote';
    card.querySelector('[name="remote-workspace"]').value = ${JSON.stringify(remoteWs)};
    window.hermitRemoteSaveLast = null;
    [...card.querySelectorAll('button')].find(b => b.textContent === '저장').click();
    return 0;
  })()`);
  const saved = await waitFor(() => evaluate('window.hermitRemoteSaveLast'), 'host saved');
  assert.ok(saved.host, JSON.stringify(saved));
  await waitFor(() => evaluate('!!document.querySelector("#settings-remote .remote-row[data-alias=\\"mock-remote\\"]")'), 'host row');
  const clickRow = text => evaluate(`[...document.querySelectorAll('#settings-remote .remote-row[data-alias="mock-remote"] button')].find(b => b.textContent.startsWith(${JSON.stringify(text)})).click()`);
  await clickRow('실행기 설치');
  await clickRow('원격에 실행기 파일');
  await waitFor(() => evaluate('/설치함/.test(document.querySelector("#settings-remote .remote-row[data-alias=\\"mock-remote\\"]").textContent)'), 'installed', 30000);
  assert.ok(fs.readdirSync(remoteHome).some(f => /^runner-.*\.cjs$/.test(f)));
  await evaluate('window.hermitRemoteCheckLast = null; 0');
  await clickRow('연결 확인');
  const check = await waitFor(() => evaluate('window.hermitRemoteCheckLast'), 'check', 30000);
  assert.deepEqual(check.problems, [], JSON.stringify(check));
  assert.equal(check.runner.match, true);
  await evaluate('document.querySelector("#settings-remote").scrollIntoView({ block: "start" }); 0');
  await shot('tg10-settings-remote');
  await evaluate('byId("app-settings").close(); 0');

  // 2) '새 탭' 창의 '원격 실행' → 대화상자. 로컬에만 있는 커밋 때문에 기준 커밋이 달라 시작하지 않는다.
  fs.writeFileSync(path.join(local, 'only-local.txt'), 'x\n'); git(local, 'add', '-A'); git(local, 'commit', '-q', '-m', 'local');
  await evaluate('hermitStart.open({ surface: "tab" }); 0');
  await waitFor(() => evaluate('!!document.querySelector("#start-dialog [data-id=remote]")'), 'remote entry');
  await evaluate('byId("start-dialog").close(); 0');
  const openDialog = async promptText => {
    await evaluate(`hermitRemoteUi.openRemoteStartDialog({ cwd: ${JSON.stringify(local)} }); 0`);
    await waitFor(() => evaluate('!!document.querySelector("dialog.remote-dialog[open] [name=remote-agent]")'), 'dialog');
    await evaluate(`(() => { const d = document.querySelector('dialog.remote-dialog[open]'); d.querySelector('[name=remote-agent]').value = 'fake'; const p = d.querySelector('[name=remote-prompt]'); p.value = ${JSON.stringify(promptText)}; p.dispatchEvent(new Event('input')); window.hermitRemotePrepareLast = null; [...d.querySelectorAll('button')].find(b => b.textContent === '범위 확인').click(); return 0; })()`);
    return waitFor(() => evaluate('window.hermitRemotePrepareLast'), 'prepared', 30000);
  };
  const refused = await openDialog('slow work');
  assert.ok(refused.problems.some(p => /기준 커밋이 다릅니다/.test(p)), JSON.stringify(refused.problems));
  assert.equal(await evaluate('[...document.querySelectorAll("dialog.remote-dialog[open] button")].find(b => b.textContent === "원격에서 시작").hidden'), true);
  await shot('tg10-base-mismatch');
  await evaluate('[...document.querySelectorAll("dialog.remote-dialog[open] button")].find(b => b.textContent === "닫기").click(); 0');
  git(local, 'reset', '-q', '--hard', 'HEAD~1');

  // 3) 맞춘 뒤: 범위 확인 화면 → 시작 → 원격 실행 탭.
  const ok = await openDialog('slow work');
  assert.deepEqual(ok.problems, []);
  assert.ok(await evaluate(`document.querySelector("dialog.remote-dialog[open] pre").textContent.includes(${JSON.stringify(ok.scope.id)})`), '범위 객체를 그대로 보임');
  await shot('tg10-scope-confirm');
  await evaluate('[...document.querySelectorAll("dialog.remote-dialog[open] button")].find(b => b.textContent === "원격에서 시작").click(); 0');
  const id = ok.scope.id;
  await waitFor(() => evaluate(`!!window.hermitRemoteRuns?.get(${JSON.stringify(id)})`), 'run tab');
  const outputText = `document.querySelector('[data-remote-run=${JSON.stringify(id)}] .remote-output').textContent`;
  await waitFor(async () => /line-5\n/.test(await evaluate(outputText)), 'remote output', 60000);
  // 4) 끊김 → 같은 ID로 재연결(다시 시작하지 않음).
  await evaluate('api.remoteTestDrop()');
  await waitFor(async () => /연결 끊김/.test(await evaluate(`document.querySelector('[data-remote-run=${JSON.stringify(id)}] .remote-run-state').textContent`)), 'disconnected shown');
  await shot('tg10-disconnected');
  await waitFor(async () => /\[끝: exited/.test(await evaluate(outputText)), 'run finished', 90000);
  const lines = (await evaluate(outputText)).split('\n').filter(l => /^line-\d+$/.test(l));
  assert.deepEqual(lines, Array.from({ length: 40 }, (_, i) => 'line-' + (i + 1)), '재연결 뒤 중복·누락 없음');
  assert.equal(fs.readdirSync(path.join(remoteHome, 'runs')).length, 1, '원격 실행은 하나');
  // 5) 결과 패치 → 로컬에 적용(누를 때만). 원격 원래 체크아웃은 그대로.
  await evaluate(`[...document.querySelectorAll('[data-remote-run=${JSON.stringify(id)}] button')].find(b => b.textContent === '결과 가져오기').click(); 0`);
  await waitFor(() => evaluate('window.hermitRemoteDiffLast?.files?.length > 0'), 'diff', 30000);
  assert.equal(fs.existsSync(path.join(remoteWs, 'agent-output.txt')), false);
  await evaluate(`[...document.querySelectorAll('[data-remote-run=${JSON.stringify(id)}] button')].find(b => b.textContent === '로컬에 적용').click(); 0`);
  await waitFor(() => fs.existsSync(path.join(local, 'agent-output.txt')), 'patch applied locally', 20000);
  await shot('tg10-result');

  // 6) 두 번째 실행을 시작하고 취소.
  const second = await openDialog('slow second');
  await evaluate('[...document.querySelectorAll("dialog.remote-dialog[open] button")].find(b => b.textContent === "원격에서 시작").click(); 0');
  const id2 = second.scope.id;
  await waitFor(async () => /line-2\n/.test(await evaluate(`document.querySelector('[data-remote-run=${JSON.stringify(id2)}] .remote-output')?.textContent ?? ''`)), 'second output', 60000);
  await evaluate(`[...document.querySelectorAll('[data-remote-run=${JSON.stringify(id2)}] button')].find(b => b.textContent === '취소').click(); 0`);
  await waitFor(async () => /취소됨/.test(await evaluate(`document.querySelector('[data-remote-run=${JSON.stringify(id2)}] .remote-run-state').textContent`)), 'cancelled', 30000);

  // 7) 앱을 다시 켜도 보낸 키는 남고(issued.jsonl), 다시 보내지 않는다. 기록·바깥 전송 확인.
  const issued = () => fs.readFileSync(path.join(profile, 'runs', 'remote', 'issued.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const before = issued();
  await restart();
  await waitFor(() => evaluate('!!window.hermitRemoteUi'), 'remote ui after restart', 30000);
  const state = await evaluate('api.remoteState()');
  assert.equal(state.runs[id].state, 'exited');
  assert.equal(state.runs[id2].state, 'cancelled');
  assert.deepEqual(issued(), before, '다시 켠 앱이 아무것도 다시 보내지 않음');
  assert.deepEqual(before.filter(r => r.key.startsWith('start/')).map(r => r.id).sort(), [id, id2].sort());
  assert.equal(fs.readdirSync(path.join(remoteHome, 'runs')).length, 2);
  const outbound = fs.readFileSync(path.join(profile, 'runs', 'outbound.jsonl'), 'utf8');
  assert.ok(!/slow work|slow second/.test(outbound), '전송 기록에 프롬프트 없음');
  createControlStore(profile, { env: {} }).set({ remote: false }, 'test');
};
