// T24-b2(창): focus는 읽기 권한(입력 제어 꺼짐에서도 됨), 범위 토큰이 창 길에서도 프로젝트를 좁힘,
// 파이프라인 제어는 창 상태 파이프까지 가서 실행기 상태로 답함, 설정에 실행 시작·파이프라인 토글과 최근 외부 제어·범위 토큰(회수)이 보임.
module.exports = async ({ evaluate, waitFor, assert, fs, path, fixtures, profile, shot }) => {
  const { createLocalApi } = require('../../main/local-api.cjs');
  const { createControlStore } = require('../../main/control-store.cjs');
  const { createTokenStore } = require('../../main/token-store.cjs');
  const control = createControlStore(profile, { env: {} });
  const tokens = createTokenStore(profile);
  control.set({ input: false, pipelines: false, start: false }, 'test');
  const api = createLocalApi({ root: profile, env: {} });
  const pane = await evaluate(`openWorkspace(${JSON.stringify(fixtures[0].cwd)}, 'shell', undefined, undefined, workAreaFor()).then(p => p.id)`);
  assert.ok(pane);
  await waitFor(() => evaluate('api.statusInfo().then(i => !!i.file)'), 'status pipe ready');
  const focused = await api.focus(pane);
  assert.equal(focused.ok, true, '입력 제어가 꺼져 있어도 focus는 된다: ' + JSON.stringify(focused));
  // 범위 토큰(다른 프로젝트): 창 길에서도 목록이 비고 대상 조회가 거절된다.
  const other = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hermit-t24b-'));
  const scopedOther = tokens.create({ name: 'smoke-other', project: other, allow: ['read'] });
  const apiOther = createLocalApi({ root: profile, env: { HERMIT_TOKEN: scopedOther.secret } });
  const listed = await apiOther.executions();
  assert.equal(listed.via, 'gui');
  assert.ok(listed.executions.every(e => !e.cwd || e.cwd.toLowerCase().startsWith(other.toLowerCase())), JSON.stringify(listed.executions.map(e => e.cwd)));
  const scopedHere = tokens.create({ name: 'smoke-here', project: fixtures[0].cwd, allow: ['read'] });
  const apiHere = createLocalApi({ root: profile, env: { HERMIT_TOKEN: scopedHere.secret } });
  assert.equal((await apiHere.input(pane, 'x')).error.code, 'token-denied', 'input 허용 없음');
  // 파이프라인 제어: 끔 → control-off, 켬 → 창 상태 파이프가 없는 ID를 알려 준다.
  assert.equal((await api.pipelineControl('nope', 'cancel')).error.code, 'control-off');
  control.set({ pipelines: true }, 'test');
  const unknown = await api.pipelineControl('nope-zz', 'cancel');
  assert.deepEqual([unknown.via, unknown.error.code], ['gui', 'unknown-target']);
  // 설정: 토글·최근 외부 제어·범위 토큰과 회수.
  await evaluate('openAppSettings(); hermitSettingsHub.selectTab("workspace"); 0');
  await waitFor(() => evaluate(`!!document.querySelector("#app-settings input[aria-label='실행 시작 허용']")`), 'start toggle');
  // 설정을 열면 control.json을 다시 읽어 맞춘다(창 밖에서 켠 값).
  await waitFor(() => evaluate(`document.querySelector("#app-settings input[aria-label='파이프라인 제어 허용']").checked === true`), 'pipelines toggle shows file value');
  await waitFor(() => evaluate(`[...document.querySelectorAll("#app-settings .settings-hub-audit-row")].some(r => r.textContent.includes("pipeline-control"))`), 'audit row shows pipeline-control');
  await waitFor(() => evaluate(`[...document.querySelectorAll("#app-settings .settings-hub-audit-row")].some(r => r.querySelector("button") && r.textContent.includes("smoke-here"))`), 'token row with revoke');
  await evaluate(`document.querySelector("#app-settings input[aria-label='실행 시작 허용']").scrollIntoView({ block: 'start' }); 0`);
  await shot('t24b-settings-control');
  await evaluate(`[...document.querySelectorAll("#app-settings .settings-hub-audit-row")].find(r => r.querySelector("button") && r.textContent.includes("smoke-here")).querySelector("button").click(); 0`);
  await waitFor(() => tokens.list().find(t => t.name === 'smoke-here')?.status === 'revoked', 'token revoked from settings');
  await evaluate(`document.querySelector("#app-settings input[aria-label='실행 시작 허용']").click(); 0`);
  await waitFor(() => control.get().stored.start === true, 'start toggle writes control.json');
  await evaluate('byId("app-settings").close(); 0');
  control.set({ pipelines: false, start: false }, 'test');
  tokens.revoke('smoke-other');
};
