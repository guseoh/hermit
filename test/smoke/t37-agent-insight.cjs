// 설정의 '실리는 글과 훅'과 실행 탭의 '하위 에이전트'.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fs, path, profile }) => {
  const q = JSON.stringify, cwd = path.join(profile, 't37'), config = path.join(profile, 'claude-config'), id = '11111111-2222-4333-8444-555555555555';
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text)); };
  const prior = await evaluate(`({ theme: localStorage.getItem('hermit-theme'), chats: [...hermitAgentChat.activeChats.keys()], wanted: sidebarAuto['results-panel'].wanted })`);
  const shots = async name => { for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot(`${name}-${theme}`); } };
  put(path.join(cwd, 'CLAUDE.md'), '@AGENTS.md\n'); put(path.join(cwd, 'AGENTS.md'), '# 규칙\n' + '지킬 것을 적는다.\n'.repeat(40));
  put(path.join(cwd, '.claude', 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\ndescription: 배포할 때 쓴다\n---\n' + '순서대로 한다.\n'.repeat(20));
  put(path.join(cwd, '.claude', 'settings.json'), { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node check.js --token=abcd1234' }] }] } });
  const talk = path.join(config, 'projects', 't37', id + '.jsonl'), sub = path.join(config, 'projects', 't37', id, 'subagents');
  put(talk, JSON.stringify({ type: 'user', message: { role: 'user', content: '나눠서 해줘' }, timestamp: new Date().toISOString(), sessionId: id, cwd }) + '\n');
  const agent = (key, meta) => { put(path.join(sub, `agent-${key}.jsonl`), JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 90000).toISOString() }) + '\n'); put(path.join(sub, `agent-${key}.meta.json`), meta); };
  agent('a1', { agentType: 'Explore', description: '설정 파일 찾기', finished: true }); agent('a2', { agentType: 'general-purpose', description: '시험 고치기', finished: true }); agent('a3', { agentType: 'general-purpose', description: '문서 쓰기', requestShape: 'background' });
  try {
    await evaluate(`window.hermitControl?.close?.(); window.__t37 = openAgentChatTab({ provider: 'claude', cwd: ${q(cwd)}, sessionId: ${q(id)} }).chatId; activateWorkAreaTab(hermitAgentChat.activeChats.get(__t37).tab); 0`);

    // ── 하위 에이전트: 펼쳐야 읽고, 끝났다고 적힌 것만 끝남이다
    await evaluate(`if (!sidebarAuto['results-panel'].wanted) document.getElementById('show-changes').click(); openReview('execution'); 0`);
    await waitFor(() => evaluate(`!!document.querySelector('#progress-view [data-act=subagents]')`), 'subagent box');
    assert.equal(await evaluate(`document.querySelector('#progress-view .rp-subagents')`), null);
    await evaluate(`document.querySelector('#progress-view [data-act=subagents]').click(); 0`);
    const rows = () => evaluate(`[...document.querySelectorAll('#progress-view .rp-subagents li')].map(li => [li.children[1].firstChild.textContent, li.lastChild.textContent.split(' · ')[0]]).sort()`);
    await waitFor(async () => (await rows()).length === 3, 'three agents');
    assert.deepEqual(await rows(), [['문서 쓰기', '확인 안 됨'], ['설정 파일 찾기', '끝남'], ['시험 고치기', '끝남']]);
    await shots('t37-subagents');
    agent('a3', { agentType: 'general-purpose', description: '문서 쓰기', finished: true });
    await evaluate(`document.querySelector('#progress-view [data-act=subagents-again]').click(); 0`);
    await waitFor(async () => (await rows()).every(([, state]) => state === '끝남'), 'finished after again');
    await evaluate(`document.querySelector('#progress-view [data-act=subagents]').click(); 0`);

    // ── 실리는 글과 훅
    await evaluate(`openAppSettings(); hermitSettingsHub.selectPage('loaded'); 0`);
    const text = key => evaluate(`document.querySelector('.loaded-card[data-key=${key}]')?.textContent ?? ''`);
    await waitFor(async () => (await text('hooks')).includes('PreToolUse'), 'hooks read');
    assert.match(await text('instructions'), /AGENTS\.md.*CLAUDE\.md에서 부름/s);
    assert.match(await text('skills'), /deploy.*설명 \d+자.*본문/s);
    const hooks = await text('hooks');
    assert.ok(hooks.includes('node check.js') && !hooks.includes('abcd1234'), hooks);
    assert.ok(await evaluate(`document.querySelector('.loaded-pane').getBoundingClientRect().height <= 1500`));
    await shots('t37-loaded');
  } finally {
    await evaluate(`(async () => { document.getElementById('app-settings')?.close?.(); hermitTheme.set(${q(prior.theme)}); if (sidebarAuto['results-panel'].wanted !== ${prior.wanted}) document.getElementById('show-changes').click();
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) await closeTab(c.tab, { confirm: false }); delete window.__t37; return 0; })()`).catch(() => {});
    fs.rmSync(path.join(config, 'projects', 't37'), { recursive: true, force: true });
  }
};
