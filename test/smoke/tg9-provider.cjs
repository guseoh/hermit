// T25(창): 설정에서 외부 공급자를 등록하고(키는 safeStorage), 새 탭 메뉴에서 채팅을 열어 처음 전송 확인 → 응답 → 도구 승인 카드 →
// 사용량·바깥 전송 기록까지. 모의 API 서버와 모의 CLI만 쓴다(127.0.0.1, 네트워크·비용 없음).
module.exports = async ({ evaluate, waitFor, assert, profile, shot, fs, path, fixtures }) => {
  const { startMockApi } = require('../fixtures/fake-provider/openai-server.cjs');
  const mockCli = path.join(__dirname, '..', 'fixtures', 'fake-provider', 'ndjson-cli.cjs');
  const server = await startMockApi();
  const cwd = fixtures?.[0]?.cwd ?? profile;
  const { createControlStore } = require('../../main/control-store.cjs');
  const control = createControlStore(profile, { env: {} });
  control.set({ providers: false }, 'test');
  try {
    // 1) 설정 → 셸 & 에이전트 프로필 → 외부 공급자 카드에서 API 공급자 등록(키 포함).
    await evaluate('openAppSettings(); hermitSettingsHub.selectTab("profiles"); 0');
    await waitFor(() => evaluate('!!document.querySelector("#settings-providers")'), 'provider card');
    await waitFor(() => evaluate('/키 암호화/.test(document.querySelector("#settings-providers").textContent)'), 'provider card loaded');
    // 외부 공급자 전체 스위치(기본 꺼짐)를 화면에서 켠다.
    assert.equal(await evaluate('document.querySelector("#settings-providers input[aria-label=\'외부 공급자 허용\']").checked'), false);
    await evaluate('document.querySelector("#settings-providers input[aria-label=\'외부 공급자 허용\']").click(); 0');
    await waitFor(() => control.get().stored.providers === true, 'control.providers on');
    await evaluate(`(() => {
      const card = document.querySelector('#settings-providers');
      card.querySelector('details').open = true;
      const set = (name, value) => { const i = card.querySelector('[name="' + name + '"]'); i.value = value; i.dispatchEvent(new Event('change')); };
      set('provider-kind', 'api');
      set('provider-name', 'mock-api');
      set('provider-label', '모의 API');
      set('provider-endpoint', ${JSON.stringify(server.url)});
      set('provider-model', 'gpt-4.1-mini');
      set('provider-key', 'sk-smoke-secret');
      window.hermitProviderSaveLast = null;
      [...card.querySelectorAll('button')].find(b => b.textContent === '저장').click();
      return 0;
    })()`);
    const saved = await waitFor(() => evaluate('window.hermitProviderSaveLast'), 'provider saved', 10000);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.hasSecret, true, 'Windows safeStorage(DPAPI)로 키 저장');
    const dir = path.join(profile, 'providers');
    assert.ok(fs.existsSync(path.join(dir, 'mock-api.secret')));
    for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f)).toString('latin1').includes('sk-smoke-secret'), '평문 키 없음: ' + f);
    await waitFor(() => evaluate('!!document.querySelector("#settings-providers .provider-row[data-provider=\\"mock-api\\"]")'), 'provider row');
    // 모의 CLI(도구 승인 선언)는 같은 저장 IPC로.
    const cli = await evaluate(`api.providerSave({ kind: 'cli', name: 'mock-cli', label: '모의 CLI', command: ${JSON.stringify(process.execPath)}, args: [${JSON.stringify(mockCli)}, 'tool'],
      capabilities: { cancel: true, usage: true, approval: true, tools: true }, skipConfirm: true })`);
    assert.equal(cli.ok, true, JSON.stringify(cli));
    await evaluate('document.querySelector("#settings-providers").refresh(); 0');
    await waitFor(() => evaluate('!!document.querySelector("#settings-providers .provider-row[data-provider=\\"mock-cli\\"]")'), 'cli row');
    await evaluate('document.querySelector("#settings-providers").scrollIntoView({ block: "start" }); 0');
    await shot('tg9-settings-providers');
    await evaluate('byId("app-settings").close(); 0');

    // 2) 새 탭 메뉴에 외부 공급자 항목, 눌러서 채팅 탭 열기.
    await evaluate('hermitProviderUi.refreshProviderCatalog(); 0');
    await waitFor(() => evaluate('!!document.querySelector("#provider-chat-menu button[data-provider=\\"mock-api\\"]")'), 'menu entry');
    const before = await evaluate('hermitAgentChat.activeChats.size');
    await evaluate('document.querySelector("#provider-chat-menu button[data-provider=\\"mock-api\\"]").click(); 0');
    await waitFor(async () => (await evaluate('hermitAgentChat.activeChats.size')) === before + 1, 'chat opened from menu');
    const chatId = await evaluate('[...hermitAgentChat.activeChats.values()].at(-1).chatId');
    const chat = `hermitAgentChat.activeChats.get(${JSON.stringify(chatId)})`;
    assert.equal(await evaluate(`${chat}.getState().provider`), 'mock-api');
    assert.equal(await evaluate(`${chat}.tab.host.classList.contains('chat-external')`), true);
    assert.ok(await evaluate(`/세션 재개를 지원하지 않습니다/.test(${chat}.tab.host.textContent)`), '지원하지 않는 기능 표시');

    // 3) 처음 보낼 때 확인 창 → 보내기 → 모의 서버 응답.
    await evaluate(`${chat}.dispatchTurn('안녕', []); 0`);
    await waitFor(() => evaluate('!!document.querySelector("dialog.provider-confirm[open]")'), 'first-send confirm');
    assert.ok(await evaluate(`document.querySelector("dialog.provider-confirm").textContent.includes(${JSON.stringify(server.url.replace(/\/v1$/, ''))})`), '대상 표시');
    await shot('tg9-first-send-confirm');
    await evaluate('[...document.querySelectorAll("dialog.provider-confirm button")].find(b => b.textContent === "보내기").click(); 0');
    const turn = `(()=>{const t=${chat}.turns.at(-1);return t?{text:t.assistantText,status:t.status}:null;})()`;
    const done = await waitFor(async () => { const t = await evaluate(turn); return t?.status === 'done' ? t : null; }, 'api turn done', 20000);
    assert.equal(done.text, 'hello world');
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].authorization, 'Bearer sk-smoke-secret');
    // 두 번째 턴은 다시 묻지 않고 지난 대화를 기록으로 보낸다.
    await evaluate(`${chat}.dispatchTurn('둘째', []); 0`);
    await waitFor(() => server.requests.length === 2, 'second request');
    assert.deepEqual(server.requests[1].body.messages.map(m => m.content), ['안녕', 'hello world', '둘째']);
    assert.equal(await evaluate('!!document.querySelector("dialog.provider-confirm[open]")'), false);
    await waitFor(async () => (await evaluate(turn))?.status === 'done', 'second turn done', 20000);

    // 4) 모의 CLI: 도구 승인 카드 → 허용.
    const cliChat = await evaluate(`openAgentChatTab({ provider: 'mock-cli', cwd: ${JSON.stringify(cwd)} }).chatId`);
    const c2 = `hermitAgentChat.activeChats.get(${JSON.stringify(cliChat)})`;
    await evaluate(`${c2}.dispatchTurn('도구 써 줘', []); 0`);
    await waitFor(() => evaluate(`!!${c2}.tab.host.querySelector('.provider-approval[data-state="waiting"]')`), 'approval card', 20000);
    await shot('tg9-approval-card');
    await evaluate(`[...${c2}.tab.host.querySelectorAll('.provider-approval button')].find(b => b.textContent === '허용').click(); 0`);
    const cliDone = await waitFor(async () => { const t = await evaluate(`(()=>{const t=${c2}.turns.at(-1);return t?{text:t.assistantText,status:t.status}:null;})()`); return t?.status === 'done' ? t : null; }, 'cli turn done', 20000);
    assert.match(cliDone.text, /tool:allowed/);

    // 5) 기록: 사용량(공급자별)·바깥 전송(내용 없음).
    const list = await evaluate('api.providerList()');
    const usage = Object.fromEntries(list.usage.map(u => [u.provider, u]));
    assert.equal(usage['mock-api'].turns, 2);
    assert.equal(usage['mock-api'].inputTokens, 22);
    assert.equal(usage['mock-cli'].costUsd, 0.001);
    const outbound = fs.readFileSync(path.join(profile, 'runs', 'outbound.jsonl'), 'utf8');
    assert.equal(outbound.trim().split('\n').filter(l => JSON.parse(l).provider === 'mock-api').length, 2);
    assert.ok(!/안녕|둘째|sk-smoke/.test(outbound), '전송 기록에 내용·키 없음');
    await evaluate('openAppSettings(); hermitSettingsHub.selectTab("profiles"); document.querySelector("#settings-providers").refresh(); 0');
    await waitFor(() => evaluate('/mock-cli/.test(document.querySelector("#settings-providers").textContent) && /\\$0\\.0010/.test(document.querySelector("#settings-providers").textContent)'), 'usage table');
    await evaluate('document.querySelector("#settings-providers .provider-table")?.scrollIntoView({ block: "center" }); 0');
    await shot('tg9-usage');
    await evaluate('byId("app-settings").close(); 0');
    // 외부 공급자를 끄면 보내기가 거절되고 요청이 나가지 않는다(G5 개별 기능 끄기).
    control.set({ providers: false }, 'test');
    const sentBefore = server.requests.length;
    await evaluate(`${chat}.dispatchTurn('꺼진 뒤', []); 0`);
    await waitFor(async () => /꺼져 있습니다/.test((await evaluate(`(()=>{const t=${chat}.turns.at(-1);return t?.errorMessage??'';})()`))), 'send refused when off', 10000);
    assert.equal(server.requests.length, sentBefore, '꺼져 있으면 요청 0건');
    // 정리: 두 탭을 닫고 등록을 지운다.
    for (const id of [chatId, cliChat]) await evaluate(`(()=>{const c=hermitAgentChat.activeChats.get(${JSON.stringify(id)}); if(c) removeWorkAreaTab(c.tab); return 0;})()`);
    await evaluate(`Promise.all([api.providerRemove('mock-api'), api.providerRemove('mock-cli')])`);
  } finally { control.set({ providers: false }, 'test'); await server.close(); }
};
