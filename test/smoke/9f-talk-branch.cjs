// 갈라서 견주기(명세 7절 F-3): 대화를 복사해 새 worktree에서 이어 가고, 두 채팅의 변경을 결과 비교 화면에서 나란히 본다. 복사할 줄 모르는 에이전트에는 단추가 없다. 가짜 ACP v1 서버로 본다.
const { execFileSync } = require('node:child_process');
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, profile, path, fs }) => {
  const q = JSON.stringify, KEYS = ['hermit-talk-agy-v1', 'hermit-chat-permission-v1'], fake = path.join(__dirname, '..', 'fixtures', 'fake-acp-v1.cjs');
  const control = require('../../main/control-store.cjs').createControlStore(profile, { env: {} });
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`, host = id => `${chat(id)}.tab.host`;
  const open = (provider, cwd) => evaluate(`openAgentChatTab({ provider: ${q(provider)}, cwd: ${q(cwd)} }).chatId`);
  const count = id => evaluate(`${chat(id)}.turns.length`), labels = id => evaluate(`${chat(id)}.tab.branchEntries().map(([label]) => label)`);
  const button = id => evaluate(`${host(id)}.querySelector('.chat-branch').hidden`);
  const say = async (id, text) => { const n = await count(id); await evaluate(`${chat(id)}.dispatchTurn(${q(text)}, []); 0`); await waitFor(async () => (await count(id)) > n && (await evaluate(`${chat(id)}.turns.at(-1).status`)) === 'done', 'turn done'); };
  const press = (selector, text) => evaluate(`(() => { const n = [...document.querySelectorAll(${q(selector)})].find(n => n.checkVisibility() && n.textContent.includes(${q(text)})); if (!n) throw new Error('없음: ' + ${q(text)}); n.click(); return 0; })()`);
  const prior = await evaluate(`({ kept: ${q(KEYS)}.map(key => [key, localStorage.getItem(key)]), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const repo = path.join(profile, 'branch-repo'), git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@example.org'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(repo, 'login.ts'), 'if (token) {}\n'); git('add', '.'); git('commit', '-qm', 'base');
  fs.writeFileSync(path.join(repo, 'draft.ts'), 'draft\n'); // 커밋하지 않은 것도 함께 간다
  try {
    await evaluate(`localStorage.setItem('hermit-talk-agy-v1', '1'); 0`);
    const id = await open('agy', repo);
    assert.deepEqual([await button(id), await labels(id)], [true, []], '아직 모르면 없다');
    await say(id, '답');
    assert.deepEqual([await button(id), await labels(id)], [false, ['나눠서 견주기…']]);
    await evaluate(`${chat(id)}.setConfig({ permissionMode: 'acceptEdits' }); 0`);

    // ── 취소하면 아무것도 만들지 않는다
    await evaluate(`${chat(id)}.tab.branchEntries()[0][1](); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')`), 'asked');
    await shot('talk-branch-confirm');
    await press('dialog[open] button', '취소');
    await sleep(200);
    assert.equal(git('worktree', 'list').split('\n').length, 1);

    // ── 나누면 복사본이 새 worktree에서 지난 글까지 잇는다
    await evaluate(`${chat(id)}.tab.branchEntries()[0][1](); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')`), 'asked again');
    await press('dialog[open] button', '나눠서 열기');
    const find = () => evaluate(`[...hermitAgentChat.activeChats.values()].find(c => c.branch.forkedFrom === ${chat(id)}.branch.currentSessionId)?.chatId ?? null`);
    await waitFor(find, 'copy opened');
    const copy = await find(), state = one => evaluate(`${chat(one)}.getState()`);
    await waitFor(async () => (await count(copy)) === 1 && !!(await state(copy)).sessionId, 'past text read');
    const [a, b] = [await state(id), await state(copy)];
    assert.notEqual(a.sessionId, b.sessionId);
    assert.deepEqual([a.cwd, b.permissionMode, b.worktree], [repo, 'acceptEdits', true]);
    assert.notEqual(b.cwd, repo);
    assert.equal(fs.readFileSync(path.join(b.cwd, 'draft.ts'), 'utf8').trim(), 'draft');
    assert.ok((await labels(id)).includes('결과 비교…') && (await labels(copy)).includes('결과 비교…'));
    await say(copy, '답');
    assert.deepEqual([await count(id), await count(copy)], [1, 2], '한쪽에 보낸 것은 다른 쪽에 없다');

    // ── 두 쪽의 변경만 나란히 보인다
    fs.writeFileSync(path.join(repo, 'login.ts'), 'if (token && fresh) {}\n');
    fs.writeFileSync(path.join(b.cwd, 'login.ts'), 'if (valid(token)) {}\n'); fs.writeFileSync(path.join(b.cwd, 'valid.ts'), 'x\n');
    await evaluate(`${chat(copy)}.tab.branchEntries().at(-1)[1](); 0`);
    const columns = () => evaluate(`[...document.querySelectorAll('#compare-columns .compare-column')].map(n => [...n.querySelectorAll('.compare-file-pick span')].map(s => s.textContent.split(' ')[0]))`);
    await waitFor(async () => (await columns()).length === 2 && (await columns()).every(files => files.length), 'both read');
    assert.deepEqual(await columns(), [['login.ts'], ['login.ts', 'valid.ts']], '나누기 전부터 있던 draft.ts는 세지 않는다');
    assert.deepEqual(await evaluate(`[document.getElementById('compare-base-note').dataset.warn, document.querySelectorAll('#compare-columns .primary').length, [...document.querySelector('[aria-label="선별 병합 대상 폴더"]').options].length]`), ['false', 0, 2]);
    await shot('talk-branch-compare');
    await press('#compare-columns button', '이 채팅 열기');

    // ── 고른 답에서 갈라내기: 앞의 답에만 있고, 그 답까지만 복사한다
    const at = one => evaluate(`[...${host(one)}.querySelectorAll('.chat-turn')].map(n => !!n.querySelector('.chat-foot-branch'))`);
    await say(id, '둘'); await say(id, '셋');
    await waitFor(async () => JSON.stringify(await at(id)) === '[true,true,false]', 'fork buttons');
    await evaluate(`${chat(id)}.tab.area?.panel && activateWorkAreaTab(${chat(id)}.tab); ${host(id)}.querySelectorAll('.chat-foot-branch')[1].click(); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')`), 'asked to fork');
    assert.match(await evaluate(`document.querySelector('dialog[open]').textContent`), /고른 답까지의 대화만.*파일은 지금 상태/s);
    await shot('talk-branch-at');
    await press('dialog[open] button', '나눠서 열기');
    const part = () => evaluate(`[...hermitAgentChat.activeChats.values()].find(c => c.branch.forkedAt)?.chatId ?? null`);
    await waitFor(part, 'partial copy opened');
    const some = await part();
    await waitFor(async () => (await count(some)) === 2 && !!(await state(some)).sessionId, 'two answers read');
    assert.deepEqual([await evaluate(`${chat(some)}.turns.map(t => t.userText)`), await count(id)], [['답', '둘'], 3], '원래 대화는 그대로다');
    await evaluate(`(async () => { await closeTab(${chat(some)}.tab, { confirm: false }); return 0; })()`);

    // ── 닫았다 열어도 같은 묶음이다
    await evaluate(`(async () => { await closeTab(${chat(copy)}.tab, { confirm: false }); return 0; })()`);
    assert.equal((await labels(id)).includes('결과 비교…'), false, '하나만 열려 있으면 견줄 것이 없다');
    await evaluate(`openAgentChatTab({ provider: 'agy', conversationId: ${q(copy)}, cwd: ${q(b.cwd)} }); 0`);
    await waitFor(async () => (await labels(copy)).includes('결과 비교…'), 'group restored');

    // ── 복사할 줄 모르는 에이전트에는 단추가 없다
    control.set({ providers: true }, 'test');
    await evaluate(`(async () => { await api.providerSave({ kind: 'acp', name: 'plain-agent', label: '작은 에이전트', command: ${q(process.execPath)}, args: ${q([fake, '--mode=load-only'])}, skipConfirm: true }); await hermitProviderUi.refreshProviderCatalog(); return 0; })()`);
    const plain = await open('plain-agent', repo);
    await evaluate(`api.providerConfirm('plain-agent', true)`);
    await say(plain, '답');
    assert.deepEqual([await button(plain), await labels(plain)], [true, []]);
  } finally {
    control.set({ providers: false }, 'test');
    await evaluate(`(async () => {
      for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
      for (const [id, c] of [...hermitAgentChat.activeChats]) if (!${q(prior.chats)}.includes(id)) await closeTab(c.tab, { confirm: false });
      for (const [key, value] of ${q(prior.kept)}) if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
      await api.providerRemove('plain-agent').catch(() => {}); await hermitProviderUi.refreshProviderCatalog(); return 0;
    })()`);
  }
};
