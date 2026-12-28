// 채팅 입력칸의 [로컬 | Worktree]와 브랜치 고르기: 고르면 정말 새 worktree에서 일하고, 만들지 못하면 원래 폴더에서 하지 않는다. 가짜 ACP v1 서버로 본다.
const { execFileSync } = require('node:child_process');
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, profile, path, fs }) => {
  const q = JSON.stringify, KEY = 'hermit-talk-agy-v1';
  const chat = id => `hermitAgentChat.activeChats.get(${q(id)})`, host = id => `${chat(id)}.tab.host`;
  const open = extra => evaluate(`openAgentChatTab({ provider: 'agy', ...${q(extra)} }).chatId`);
  const state = id => evaluate(`${chat(id)}.getState()`), last = id => evaluate(`(({ status, errorMessage, checkpoint }) => ({ status, errorMessage, checkpoint }))(${chat(id)}.turns.at(-1) ?? {})`);
  const say = async (id, text) => { const n = await evaluate(`${chat(id)}.turns.length`); await evaluate(`${chat(id)}.dispatchTurn(${q(text)}, []); 0`); await waitFor(async () => (await evaluate(`${chat(id)}.turns.length`)) > n && (await last(id)).status !== 'streaming', 'turn ended', 20000); return last(id); };
  const pick = (id, value) => evaluate(`${host(id)}.querySelector('.composer-loc-mode [data-value="${value}"]').click()`);
  const mode = id => evaluate(`[...${host(id)}.querySelectorAll('.composer-loc-mode button')].map(b => [b.dataset.value, b.getAttribute('aria-pressed'), b.disabled])`);
  const branchText = id => evaluate(`${host(id)}.querySelector('.loc-branch .composer-chip-text').textContent`);
  const menu = async id => { await evaluate(`${host(id)}.querySelector('.loc-branch').click()`); await waitFor(() => evaluate(`[...document.querySelectorAll('[role="menuitem"]')].some(n => n.checkVisibility())`), 'branch menu', 5000); return evaluate(`[...document.querySelectorAll('[role="menuitem"]')].filter(n => n.checkVisibility()).map(n => n.textContent.replace('✓', '').trim())`); };
  const choose = name => evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(n => n.checkVisibility() && n.textContent.replace('✓', '').trim() === ${q(name)}).click()`);
  const prior = await evaluate(`({ kept: localStorage.getItem(${q(KEY)}), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const repo = path.join(profile, 'chat-worktree-repo'), git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const trees = () => git(repo, 'worktree', 'list').split('\n').length;
  fs.mkdirSync(path.join(repo, 'app'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 'test@example.org'); git(repo, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(repo, 'app', 'a.txt'), 'main\n'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'base');
  git(repo, 'switch', '-qc', 'feature'); fs.writeFileSync(path.join(repo, 'app', 'a.txt'), 'feature\n'); git(repo, 'commit', '-qam', 'feature'); git(repo, 'switch', '-q', 'main');
  try {
    await evaluate(`localStorage.setItem(${q(KEY)}, '1'); 0`);

    // ── 스위치만: 지금 커밋에서 만든 새 worktree의 같은 하위 폴더에서 일한다
    const inner = path.join(repo, 'app'), id = await open({ cwd: inner });
    await pick(id, 'worktree');
    assert.equal(trees(), 1, '보내기 전에는 만들지 않는다');
    const turn = await say(id, '답');
    assert.equal(turn.status, 'done', turn.errorMessage);
    const made = await state(id);
    assert.notEqual(made.cwd, inner, '원래 폴더에서 돌면 안 된다');
    assert.equal(path.basename(made.cwd), 'app');
    assert.equal(git(made.cwd, 'branch', '--show-current').slice(0, 6), 'agent/');
    assert.equal(turn.checkpoint && fs.existsSync(made.cwd), true, '되돌릴 지점은 새 worktree의 것이다');
    // CLI가 실제로 받은 폴더. 화면의 표시만 믿지 않는다.
    const live = await evaluate(`api.talkSnapshot(${q(id)}).then(r => r.value.cwd)`);
    assert.equal(live.toLowerCase(), made.cwd.toLowerCase());
    await waitFor(async () => (await branchText(id)).startsWith('agent/'), 'real branch shown', 8000);
    assert.deepEqual(await mode(id), [['local', 'false', true], ['worktree', 'true', false]], '만든 뒤에는 로컬이라고 할 수 없다');
    await shot('chat-worktree');
    await say(id, '답');
    assert.equal(trees(), 2, '두 번째 요청은 같은 worktree에서 잇는다');
    // 다시 열어도 그 worktree다
    await waitFor(() => evaluate(`api.conversationLoad(${q(id)}).then(c => Boolean(c?.worktreeRoot) && c.turns.length === 2)`), 'saved', 5000);
    await evaluate(`(() => { const c = ${chat(id)}; removeWorkAreaTab(c.tab); c.tab.onClose(); return 0; })()`);
    await open({ conversationId: id });
    await waitFor(async () => (await state(id)).cwd === made.cwd && (await mode(id))[0][2], 'restored', 5000);

    // ── 브랜치를 고르면 그 브랜치의 끝에서 시작하는 worktree다
    const two = await open({ cwd: repo });
    const names = await menu(two);
    assert.ok(names.includes('feature') && names.includes('main'), names.join());
    await shot('chat-worktree-branches');
    await choose('feature');
    assert.deepEqual([await branchText(two), (await state(two)).worktree], ['feature', true], '지금 폴더의 브랜치를 바꾸지 않으므로 worktree로 간다');
    const briefing = () => evaluate(`${host(two)}.querySelector('.chat-empty p').textContent`);
    assert.match(await briefing(), /feature · 새 Worktree/, '시작 안내에도 선택한 브랜치와 실행 위치를 표시한다');
    await shot('chat-place-branch');
    await pick(two, 'local');
    await waitFor(async () => (await branchText(two)) === 'main', 'local shows real branch', 5000);
    assert.doesNotMatch(await briefing(), /feature|새 Worktree/);
    await menu(two); await choose('feature');
    assert.equal((await say(two, '답')).status, 'done');
    const from = await state(two);
    assert.equal(fs.readFileSync(path.join(from.cwd, 'app', 'a.txt'), 'utf8').trim(), 'feature');
    assert.equal(git(repo, 'branch', '--show-current'), 'main');

    // ── 만들지 못하면 보내지 않고, 까닭을 요청에 남긴다
    const plain = path.join(profile, 'chat-worktree-plain'); fs.mkdirSync(plain);
    const three = await open({ cwd: plain });
    await pick(three, 'worktree');
    const failed = await say(three, '답');
    assert.equal(failed.status, 'error');
    assert.match(failed.errorMessage, /worktree를 만들지 못해 보내지 않았습니다.*Git 저장소가 아닌/);
    assert.equal((await state(three)).cwd, plain);
    assert.equal(await evaluate(`api.talkSnapshot(${q(three)}).then(r => r.value ?? null)`), null, 'CLI를 띄우지 않는다');
    await shot('chat-worktree-failed');

    // ── 스위치가 듣지 않던 때(v0.1.153까지) 저장한 대화는 원래 폴더에서 일했으므로 로컬로 연다
    const old = '7a1b0c2d-1111-4222-8333-444455556666';
    await evaluate(`api.conversationSave({ version: 1, id: ${q(old)}, title: '옛 대화', provider: 'agy', cwd: ${q(repo)}, worktree: true, createdAt: 1, updatedAt: 1, turns: [{ id: 't-1', userText: 'ㄱ', at: 1, status: 'done', assistantText: '네' }] }).then(() => 0)`);
    await open({ conversationId: old });
    await waitFor(() => evaluate(`${chat(old)}.turns.length === 1`), 'old restored', 5000);
    assert.deepEqual([(await state(old)).worktree, (await state(old)).cwd], [false, repo]);

    // ── 만드는 사이에 멈추면 보내지 않는다
    const four = await open({ cwd: repo });
    await pick(four, 'worktree');
    await evaluate(`${chat(four)}.dispatchTurn('답', []); ${host(four)}.querySelector('.composer-stop-btn').click(); 0`);
    await waitFor(async () => (await last(four)).status === 'aborted', 'stopped', 15000);
    await sleep(300);
    assert.equal(await evaluate(`api.talkSnapshot(${q(four)}).then(r => r.value ?? null)`), null);
  } finally {
    await evaluate(`(() => { for (const [id, c] of [...hermitAgentChat.activeChats]) if (!${q(prior.chats)}.includes(id)) { removeWorkAreaTab(c.tab); c.tab.onClose(); }
      ${prior.kept === null ? `localStorage.removeItem(${q(KEY)})` : `localStorage.setItem(${q(KEY)}, ${q(prior.kept)})`}; return 0; })()`);
  }
};
