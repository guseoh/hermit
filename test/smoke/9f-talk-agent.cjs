// 사용자가 등록한 ACP 에이전트(명세 7절 F-2): 설정에서 등록하고 점검하고, 처음 보낼 때 확인하고, 승인을 대화에서 답하고, 닫았다 다시 열어도 같은 에이전트로 이어진다. 가짜 ACP v1 서버로 본다.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures, profile, path }) => {
  const q = JSON.stringify, fake = path.join(__dirname, '..', 'fixtures', 'fake-acp-v1.cjs');
  const control = require('../../main/control-store.cjs').createControlStore(profile, { env: {} });
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`, host = id => `${chat(id)}.tab.host`, card = `document.querySelector('#settings-providers')`;
  const all = (id, selector) => evaluate(`[...${host(id)}.querySelectorAll(${q(selector)})].filter(n => n.checkVisibility()).map(n => n.innerText.trim())`);
  const has = (id, selector, text = '') => async () => (await all(id, selector)).some(one => one.includes(text));
  const click = (id, selector, text) => evaluate(`(() => { const n = [...${host(id)}.querySelectorAll(${q(selector)})].find(n => n.checkVisibility() && n.innerText.includes(${q(text)})); if (!n) throw new Error('없음: ' + ${q(text)}); n.click(); return 0; })()`);
  const count = id => evaluate(`${chat(id)}.turns.length`);
  // 줄이 늘어난 뒤에 돌아온다. 앞 요청의 끝을 이 요청의 끝으로 읽지 않는다.
  const say = async (id, text) => { const n = await count(id); await evaluate(`${chat(id)}.dispatchTurn(${q(text)}, []); 0`); await waitFor(async () => (await count(id)) > n, 'turn row'); };
  const last = (id, key) => evaluate(`${chat(id)}.turns.at(-1)?.${key} ?? null`), ended = (id, status = 'done') => waitFor(async () => (await last(id, 'status')) === status, status);
  const close = id => evaluate(`(async () => { const c = ${chat(id)}; if (c) await closeTab(c.tab, { confirm: false }); return 0; })()`);
  const prior = await evaluate('[...hermitAgentChat.activeChats.keys()]');
  control.set({ providers: true }, 'test');
  try {
    await evaluate('openAppSettings(); hermitSettingsHub.selectTab("profiles"); 0');
    await waitFor(() => evaluate(`/키 암호화/.test(${card}?.textContent ?? '')`), 'provider card');
    await evaluate(`(() => { ${card}.querySelector('details').open = true;
      const set = (name, value) => { const i = ${card}.querySelector('[name="' + name + '"]'); i.value = value; i.dispatchEvent(new Event('change')); };
      set('provider-kind', 'acp'); set('provider-name', 'my-agent'); set('provider-label', '내 에이전트'); set('provider-command', ${q(process.execPath)}); set('provider-args', ${q(fake + '\n--acp')});
      return 0; })()`);
    assert.deepEqual(await evaluate(`['provider-command', 'provider-args', 'provider-model', 'cap-cancel'].map(name => ${card}.querySelector('[name="' + name + '"]').checkVisibility())`), [true, true, false, false], '쓰는 칸만 보인다');
    await evaluate(`${card}.querySelector('details').scrollIntoView({ block: 'center', behavior: 'instant' }); 0`);
    await shot('talk-agent-form');
    await evaluate(`[...${card}.querySelectorAll('button')].find(b => b.textContent === '저장').click(); 0`);
    const row = `${card}.querySelector('.provider-row[data-provider="my-agent"]')`;
    await waitFor(() => evaluate(`!!${row}`), 'agent row');
    await evaluate(`[...${row}.querySelectorAll('button')].find(b => b.textContent === '호환성 점검').click(); 0`);
    await waitFor(() => evaluate(`/fake-v1/.test(${row}.innerText) && /이어 열기: 할 수 있음/.test(${row}.innerText)`), 'agent greeted');
    await evaluate(`${row}.scrollIntoView({ block: 'center', behavior: 'instant' }); 0`);
    await shot('talk-agent-row');
    await evaluate('byId("app-settings").close(); 0');

    // ── 처음 보낼 때 확인하고, 거절하면 보내지 않는다
    const id = await evaluate(`openAgentChatTab({ provider: 'my-agent', cwd: ${q(fixtures[0].cwd)} }).chatId`);
    assert.ok(await has(id, '.provider-notes', '이 에이전트의 설정을 따릅니다')());
    assert.deepEqual([await all(id, '.run-perm'), await all(id, '.run-model')], [[], []], '고를 수 없는 것은 보이지 않는다');
    const answer = async text => {
      await waitFor(() => evaluate('!!document.querySelector("dialog.provider-confirm[open]")'), 'confirm');
      assert.ok(await evaluate(`document.querySelector('dialog.provider-confirm').textContent.includes(${q(process.execPath + ' ' + fake)})`), '무엇을 띄우는지 보인다');
      await shot('talk-agent-confirm');
      await evaluate(`[...document.querySelectorAll('dialog.provider-confirm button')].find(b => b.textContent === ${q(text)}).click(); 0`);
    };
    await say(id, '답'); await answer('보내지 않음'); await ended(id, 'aborted');
    await say(id, '일하기'); await answer('보내기');
    await waitFor(has(id, '.talk-ask'), 'approval');
    await shot('talk-agent-approval');
    await click(id, '.talk-act', '허락'); await ended(id);
    assert.match(await last(id, 'assistantText'), /만료된 토큰을 막았습니다/);
    const session = await evaluate(`${chat(id)}.getState().sessionId`);

    // ── 닫았다 열어도 같은 에이전트, 같은 대화다
    await close(id); await sleep(200);
    assert.equal(await evaluate(`api.conversationLoad(${q(id)}).then(saved => saved.provider)`), 'my-agent');
    await evaluate(`openAgentChatTab({ provider: 'my-agent', conversationId: ${q(id)}, cwd: ${q(fixtures[0].cwd)} }); 0`);
    await waitFor(() => evaluate(`!!${chat(id)}?.talk && ${chat(id)}.turns.length === 2`), 'reopened');
    await say(id, '답'); await ended(id);
    assert.deepEqual([await evaluate(`${chat(id)}.getState().sessionId`), await count(id)], [session, 3]);

    // ── 끄면 보내지 않는다
    control.set({ providers: false }, 'test');
    await say(id, '답'); await ended(id, 'error');
    assert.match(await last(id, 'errorMessage'), /꺼져 있습니다/);
  } finally {
    control.set({ providers: false }, 'test');
    await evaluate(`(async () => { document.querySelector('dialog.provider-confirm[open]')?.close(); byId('app-settings').close?.(); for (const [id, c] of [...hermitAgentChat.activeChats]) if (!${q(prior)}.includes(id)) await closeTab(c.tab, { confirm: false }); await api.providerRemove('my-agent'); await document.querySelector('#settings-providers')?.refresh(); await hermitProviderUi.refreshProviderCatalog(); return 0; })()`);
  }
};
