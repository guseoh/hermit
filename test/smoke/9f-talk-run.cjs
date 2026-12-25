// 대화 연결로 도는 채팅의 실행 탭(명세 6절 B-5): 할 일, 이 요청이 바꾼 파일, 확인된 사실, 컨텍스트. 에이전트의 말과 Hermit의 검사가 따로 보여야 한다.
module.exports = async ({ evaluate, waitFor, assert, shot, fs, path, profile }) => {
  const q = JSON.stringify, repo = path.join(profile, 'talk-run'), note = path.join(repo, 'note.txt');
  const git = (...args) => require('node:child_process').execFileSync('git', ['-C', repo, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { stdio: 'pipe' });
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(note, '처음 글\n');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'first');
  const prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), profiles: localStorage.getItem(runProfilesKey), chats: [...hermitAgentChat.activeChats.keys()], tabs: allWorkAreaTabs().map(tab => tab.id) })`);
  const register = (name, command) => evaluate(`(() => { const all = loadToolSettings(runProfilesKey); all[terminalFolderKey(${q(repo)})] = [{ name: ${q(name)}, command: ${q(command)} }]; localStorage.setItem(runProfilesKey, JSON.stringify(all)); return 0; })()`);
  const open = () => evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(repo)} }).chatId`), chat = id => `hermitAgentChat.activeChats.get(${q(id)})`;
  const say = (id, text) => evaluate(`${chat(id)}.dispatchTurn(${q(text)}, []); 0`);
  const box = key => evaluate(`document.querySelector('#progress-view > [data-key="${key}"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  const fact = key => evaluate(`(() => { const row = document.querySelector('#progress-view .rp-fact[data-key="${key}"]'); return row && [row.dataset.tone, row.querySelector('.rp-acts > span').textContent]; })()`);
  const press = act => evaluate(`document.querySelector('#progress-view [data-act="${act}"]').click(); 0`);
  const becomes = (key, text) => waitFor(async () => (await fact(key))?.[1] === text, key + ' → ' + text);
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); openReview('execution'); 0`);
    await register('unit', 'node -e "process.exit(0)"');
    const id = await open();
    await say(id, '고치기');
    await waitFor(async () => /note\.txt/.test(await box('run-files') ?? ''), 'changed file listed');
    await waitFor(async () => Boolean(await box('context')), 'context');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('#progress-view > *')].map(node => node.dataset.key)`), ['todo', 'run-files', 'facts', 'context']);
    assert.equal(await box('todo'), '할 일 1/3 원인 찾기 글자 고치기 시험 더하기');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('#progress-view .rp-steps li')].map(li => li.dataset.tone)`), ['done', 'working', 'idle']);
    assert.equal(await box('run-files'), '이 요청이 바꾼 파일 1개 note.txt 고침 +1 −1 명령이 바꾼 파일은 여기에 없을 수 있습니다. 작업 폴더의 변경 모두 보기 ›');
    assert.match(await box('context'), /38% 토큰 98\.2k \/ 258k/);
    assert.deepEqual([await fact('report'), await fact('tests'), await fact('check'), await fact('review')], [['working', '아직'], ['idle', '종료 코드 0 · 뒤에 또 고침'], ['idle', '검사 대기'], ['idle', '기록 없음']]);

    // 검사는 Hermit이 돌린다. 통과해도 에이전트의 보고는 그대로 '아직'이다.
    await press('run-check');
    await becomes('check', '통과');
    assert.deepEqual([await fact('report'), await fact('check')], [['working', '아직'], ['done', '통과']]);
    await shot('talk-run-live');
    fs.writeFileSync(note, '또 고친 글\n');
    await becomes('check', '코드 변경됨');

    // 끝났다는 말은 완료가 아니고, 남은 할 일은 도는 중도 완료도 아니다.
    await evaluate(`${chat(id)}.talk.steer('그만').then(() => 0)`);
    await becomes('report', '끝났다고 함');
    assert.equal((await fact('report'))[0], 'idle');
    assert.match(await box('todo'), /글자 고치기 끝냈다는 표시 없음/);

    // 실패한 검사는 입력칸에 넣기만 하고 보내지 않는다.
    await register('unit', 'node -e "console.log(12345); process.exit(3)"');
    await press('run-check');
    await becomes('check', '실패');
    await shot('talk-run-failed');
    const turns = await evaluate(`${chat(id)}.turns.length`);
    await press('run-check-send');
    await waitFor(() => evaluate(`${chat(id)}.composerBar.getValue().includes('검증이 실패했습니다')`), 'failure put in the composer');
    assert.ok(await evaluate(`/12345/.test(${chat(id)}.composerBar.getValue())`));
    assert.equal(await evaluate(`${chat(id)}.turns.length`), turns, '보내는 것은 사용자다');

    // 좁아져도 검사 단추가 잘리지 않는다.
    await evaluate(`document.getElementById('progress-view').style.width = '230px'; 0`);
    assert.deepEqual(await evaluate(`(() => { const edge = document.getElementById('progress-view').getBoundingClientRect().right; return [...document.querySelectorAll('#progress-view button')].filter(b => b.getBoundingClientRect().right > edge + 1).map(b => b.innerText); })()`), []);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('#progress-view .rp-fact .nx-btn')].map(b => b.offsetHeight)`), [24, 24]);
    assert.ok(await evaluate(`(() => { const name = document.querySelector('#progress-view .rp-fact[data-key="tests"] > span:nth-child(2)'), range = document.createRange(); range.selectNode(name.firstChild); return range.getBoundingClientRect().right <= name.getBoundingClientRect().right + 1 && name.parentElement.querySelector('.rp-acts > span').offsetHeight < 24; })()`), '좁아도 무슨 줄인지 읽히고 결과가 꺾이지 않는다');
    await shot('talk-run-narrow');
    await evaluate(`document.getElementById('progress-view').style.width = ''; 0`);

    // 파일을 누르면 그 변경이 열린다.
    await press('run-file');
    await waitFor(() => evaluate(`workAreaFor().current?.diffEntry?.name === 'note.txt'`), 'diff opened');
    await evaluate(`activateWorkAreaTab(${chat(id)}.tab); 0`);

    // 다음 요청에는 앞 요청의 할 일과 파일이 없다.
    await evaluate(`${chat(id)}.composerBar.setValue(''); 0`);
    await say(id, '답');
    await waitFor(async () => (await box('run-files'))?.startsWith('이 요청이 바꾼 파일 없음'), 'next request starts clean');
    assert.equal(await box('todo'), null);

    // 답이 없어 연결을 직접 끊으면 하던 일은 '모름'이다. 도는 중으로 남지 않는다.
    await say(id, '안멈춤');
    await waitFor(async () => /글자 고치기/.test(await box('todo') ?? ''), 'running again');
    assert.match(await box('run-files'), /note\.txt/);
    await evaluate(`${chat(id)}.talk.disconnect().then(() => 0)`);
    await waitFor(async () => (await fact('report'))?.[0] !== 'working', 'cut link is not still running');
    assert.deepEqual(await fact('report'), ['failed', '끊김']);
    assert.match(await box('todo'), /글자 고치기 끝냈다는 표시 없음/);
    await shot('talk-run-cut');
    assert.deepEqual(await evaluate(`[...${chat(id)}.tab.host.querySelectorAll('.talk-end')].map(node => node.innerText.trim()).at(-1)`), '연결이 끊겼습니다. 하던 일이 어디까지 됐는지 모릅니다.');

    // 대화를 닫았다 다시 열어도 같은 말을 한다. 검사는 지금 코드와 다시 대조한다.
    await register('unit', 'node -e "process.exit(0)"');
    const kept = await open();
    await say(kept, '고치기');
    await waitFor(async () => /글자 고치기/.test(await box('todo') ?? ''), 'running to keep');
    await evaluate(`${chat(kept)}.talk.steer('그만').then(() => 0)`);
    await becomes('report', '끝났다고 함');
    await press('run-check');
    await becomes('check', '통과');
    const seen = [await box('todo'), await box('run-files'), await box('facts'), await box('context')];
    await evaluate(`closeTab(${chat(kept)}.tab, { confirm: false }).then(() => 0)`);
    await waitFor(() => evaluate(`!${chat(kept)}`), 'chat closed');
    await evaluate(`openAgentChatTab({ conversationId: ${q(kept)}, provider: 'codex', cwd: ${q(repo)} }); 0`);
    await becomes('check', '통과');
    assert.equal(await evaluate(`${chat(kept)}.turns.at(-1).talk ?? null`), null, '연결 없이 저장한 것을 보인다');
    assert.deepEqual([await box('todo'), await box('run-files'), await box('facts'), await box('context')], seen);
    fs.writeFileSync(note, '다시 연 뒤에 고친 글\n');
    await becomes('check', '코드 변경됨');
    await shot('talk-run-kept');

    // 등록한 검사가 없으면 돌릴 수 있는 것처럼 보이지 않고, 등록할 자리로 잇는다.
    await evaluate(`localStorage.removeItem(runProfilesKey); 0`);
    await say(await open(), '답');
    await becomes('check', '검사 없음');
    assert.equal(await evaluate(`document.querySelector('#progress-view [data-act="run-check"]')`), null);
    await press('run-check-add');
    assert.equal(await evaluate(`byId('workbench-tools-dialog').open && byId('workbench-tools-title').textContent`), '실행 프로필');
    await evaluate(`byId('workbench-tools-dialog').close(); 0`);

    // 대화 연결을 쓰지 않는 채팅은 앞의 화면 그대로다.
    await evaluate(`localStorage.removeItem('hermit-talk-v1'); 0`);
    await open();
    await waitFor(async () => Boolean(await box('empty')), 'plain chat');
    assert.equal(await box('facts'), null);
  } finally {
    await evaluate(`(() => {
      document.getElementById('progress-view').style.width = '';
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      for (const tab of allWorkAreaTabs()) if (!${q(prior.tabs)}.includes(tab.id)) removeWorkAreaTab(tab);
      for (const [key, value] of [['hermit-talk-v1', ${q(prior.on)}], [runProfilesKey, ${q(prior.profiles)}]]) if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
      return 0;
    })()`).catch(() => {});
  }
};
