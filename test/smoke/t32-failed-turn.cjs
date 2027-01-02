// 3단계: 잘 끝나지 않은 요청 밑에 까닭에 맞는 다음 일을 둔다. 스스로 보내지 않고, 쓰던 글을 지우지 않는다.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fixtures }) => {
  const q = JSON.stringify, prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), chats: [...hermitAgentChat.activeChats.keys()], theme: hermitTheme.get().resolved })`);
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); window.hermitControl?.close?.(); 0`);
    const id = await evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(fixtures[0].cwd)} }).chatId`);
    const chat = `hermitAgentChat.activeChats.get(${q(id)})`, host = `${chat}.tab.host`, box = `${host}.querySelector('.composer-textarea')`;
    const write = text => evaluate(`(() => { const t = ${box}; t.value = ${q(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    const say = async text => { await write(text); await evaluate(`${box}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); 0`); };
    const acts = () => evaluate(`[...${host}.querySelectorAll('.talk-end-acts button')].map(b => b.textContent)`);
    const press = name => evaluate(`[...${host}.querySelectorAll('.talk-end-acts button')].find(b => b.textContent === ${q(name)}).click(); 0`);
    const sent = () => evaluate(`${host}.querySelectorAll('.chat-turn').length`);
    const ends = async (text, expected) => { const before = await sent(); await say(text); await waitFor(async () => (await sent()) > before && (await acts()).join() === expected.join(), text); };
    await ends('실패', ['글 되살리기', '오류 복사']);
    // 마지막 요청에만 보인다.
    await ends('길다', ['압축 명령 넣기', '모델 바꾸기', '글 되살리기']);
    for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot('t32-full-' + theme); }
    const count = await sent();
    await press('압축 명령 넣기');
    await waitFor(() => evaluate(`${box}.value === '/compact'`), '압축 명령');
    // 쓰던 글이 있으면 묻고 뒤에 붙인다.
    await write('쓰던 글');
    await press('글 되살리기');
    await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')`), '묻는다');
    await evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === '취소').click(); 0`);
    await sleep(80);
    assert.equal(await evaluate(`${box}.value`), '쓰던 글', '취소하면 그대로다');
    await press('글 되살리기');
    await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')`), '다시 묻는다');
    await evaluate(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === '뒤에 붙이기').click(); 0`);
    await waitFor(() => evaluate(`${box}.value === '쓰던 글\\n\\n길다'`), '뒤에 붙음');
    assert.equal(await sent(), count, '스스로 보내지 않는다');
    await ends('로그인', ['터미널에서 로그인', '글 되살리기']);
    await ends('죽기', ['변경 보기', '글 되살리기']);
    await shot('t32-lost');
    await press('변경 보기');
    await ends('답', []);
    await ends('한도', ['모델 바꾸기', '다른 에이전트로 이어받기', '글 되살리기']);
    await press('모델 바꾸기');
    await waitFor(() => evaluate(`${host}.querySelector('.run-model').getAttribute('aria-expanded') === 'true'`), '모델 창');
  } finally {
    await evaluate(`(async () => { document.querySelector('dialog[open]')?.close(); hermitTheme.set(${q(prior.theme)});
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { c.input.composerBar.closeModelPopover?.(); removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      ${prior.on === null ? `localStorage.removeItem('hermit-talk-v1')` : `localStorage.setItem('hermit-talk-v1', ${q(prior.on)})`}; return 0; })()`).catch(() => {});
  }
};
