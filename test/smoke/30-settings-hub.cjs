// 설정 허브(renderer/views/settings-hub.mjs) 스모크 시나리오.
module.exports = async ({ evaluate, waitFor, assert, shot }) => {
  assert.equal(await evaluate('typeof window.hermitSettingsHub?.selectTab'), 'function');
  assert.equal(await evaluate('typeof workbench.agentHubInstructions'), 'function');
  assert.equal(await evaluate('typeof workbench.agentHubMcp'), 'function');

  // Ctrl+,로 설정을 연다.
  await evaluate('document.activeElement?.blur(); window.dispatchEvent(new KeyboardEvent("keydown", { code: "Comma", ctrlKey: true })); 0');
  await waitFor(() => evaluate('byId("app-settings").open === true'), 'settings hub opened');
  assert.equal(await evaluate('byId("app-settings").classList.contains("settings-hub")'), true);
  assert.equal(await evaluate('hermitSettingsHub.tabs.includes("instructions") && hermitSettingsHub.tabs.includes("shortcuts")'), true);

  // 테마 버튼은 눌린 상태를 표시하고, 누르면 바로 바뀐다.
  await evaluate('hermitSettingsHub.selectTab(hermitSettingsHub.tabs[0]); document.querySelector("[data-theme-choice=light]").click(); 0');
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "light"'), 'light theme from settings');
  assert.equal(await evaluate('document.querySelector("[data-theme-choice=light]").getAttribute("aria-pressed")'), 'true');
  await evaluate('document.querySelector("[data-theme-choice=dark]").click(); 0');
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "dark"'), 'dark theme again');

  // 지침·규칙 탭과 MCP 탭 전환 확인
  await evaluate('hermitSettingsHub.selectTab("instructions"); 0');
  await waitFor(() => evaluate('document.querySelectorAll("#app-settings .settings-hub-file-item").length >= 3'), 'instruction files loaded');
  await shot('30-settings-hub-instructions');

  await evaluate('hermitSettingsHub.selectTab("mcp"); 0');
  await waitFor(() => evaluate('document.querySelectorAll("#app-settings .settings-hub-sources .settings-hub-row").length >= 3'), 'mcp sources loaded');

  await evaluate('hermitSettingsHub.selectTab("shortcuts"); 0');
  assert.ok(await evaluate('document.querySelectorAll("#app-settings [data-settings-pane=shortcuts] .settings-hub-row").length >= 10'));

  await evaluate('byId("app-settings").close(); 0');
};
