// T24-c(창): 설정의 MCP 서버 허용 토글이 control.json에 쓰이고, 'Hermit MCP 등록' 버튼은 claude·codex 공식 명령을 만든다.
// 스모크는 HERMIT_MCP_REGISTER_DRY=1로 띄워 실제 사용자 설정을 바꾸지 않는다(부를 명령만 확인).
module.exports = async ({ evaluate, waitFor, assert, profile, shot }) => {
  const { createControlStore } = require('../../main/control-store.cjs');
  const control = createControlStore(profile, { env: {} });
  control.set({ mcp: false }, 'test');
  await evaluate('openAppSettings(); hermitSettingsHub.selectTab("workspace"); 0');
  await waitFor(() => evaluate(`!!document.querySelector("#app-settings input[aria-label='MCP 서버 허용']")`), 'mcp toggle');
  await waitFor(() => evaluate(`document.querySelector("#app-settings input[aria-label='MCP 서버 허용']").checked === false`), 'mcp toggle off');
  await evaluate(`document.querySelector("#app-settings input[aria-label='MCP 서버 허용']").click(); 0`);
  await waitFor(() => control.get().stored.mcp === true, 'mcp toggle writes control.json');
  await waitFor(() => evaluate(`[...document.querySelectorAll("#app-settings button")].some(b => b.textContent === 'Claude Code·Codex에 등록')`), 'register button');
  await evaluate(`window.hermitMcpLast = null; [...document.querySelectorAll("#app-settings button")].find(b => b.textContent === 'Claude Code·Codex에 등록').click(); 0`);
  const result = await waitFor(() => evaluate('window.hermitMcpLast'), 'register result', 20000);
  assert.equal(result.action, 'add');
  assert.equal(result.results.length, 2);
  for (const r of result.results) {
    assert.ok(r.dryRun === true || r.skipped === 'not-installed', '스모크는 실제로 등록하지 않는다: ' + JSON.stringify(r));
    if (r.dryRun) {
      assert.equal(r.args[0], 'mcp');
      assert.equal(r.args[1], 'add');
      assert.ok(r.args.includes('ELECTRON_RUN_AS_NODE=1'));
      assert.deepEqual(r.args.slice(-3), ['--root', profile, 'mcp'], 'MCP 서버는 이 프로필 데이터 폴더를 쓴다');
      assert.ok(r.args.some(a => a.endsWith('hermit-cli.cjs')));
    }
  }
  await evaluate(`document.querySelector("#app-settings input[aria-label='MCP 서버 허용']").scrollIntoView({ block: 'center' }); 0`);
  await shot('t24c-settings-mcp');
  await evaluate('byId("app-settings").close(); 0');
  control.set({ mcp: false }, 'test');
};
