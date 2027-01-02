// 4단계: 시험을 건너뛰게 바꾼 뒤 통과하면 "확인할 것"에 그 파일이 나온다. 변경 탭의 "함께 볼 것"은 펼칠 때만 읽는다.
const { execFileSync } = require('node:child_process');
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fs, path, profile, fixtures }) => {
  const q = JSON.stringify, prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), profiles: localStorage.getItem(runProfilesKey), chats: [...hermitAgentChat.activeChats.keys()], theme: hermitTheme.get().resolved })`);
  const root = path.join(profile, 't33-repo'), task = `tasks.find(t => t.id === ${q(fixtures[1].id)})`;
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { windowsHide: true });
  const write = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const suite = skip => `const { test } = require('node:test');\nconst assert = require('node:assert');\ntest('하나', () => assert.equal(1, 1));\ntest${skip ? '.skip' : ''}('둘', () => assert.equal(require('../src/login').n, 1));\n`;
  try {
    fs.mkdirSync(root, { recursive: true });
    git('init', '-q');
    for (const n of [1, 2, 3]) { write('src/login.js', `exports.n = 1; // ${n}\n`); write('src/session.js', `// ${n}\n`); write('test/login.test.js', suite(false)); git('add', '-A'); git('commit', '-qm', 'x' + n); }
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); window.hermitControl?.close?.(); (() => { const all = loadToolSettings(runProfilesKey); all[terminalFolderKey(${q(root)})] = [{ name: '단위', command: 'node --test test/login.test.js', needs: 'tests' }]; localStorage.setItem(runProfilesKey, JSON.stringify(all)); })(); 0`);
    const id = await evaluate(`openAgentChatTab({ provider: 'codex', cwd: ${q(root)} }).chatId`);
    const chat = `hermitAgentChat.activeChats.get(${q(id)})`;
    await evaluate(`${chat}.dispatchTurn('답', []); 0`);
    await waitFor(() => evaluate(`${chat}.turns.at(-1)?.status === 'done'`), '답');
    await evaluate(`openReview('execution'); 0`);
    const verify = async step => {
      const was = await evaluate(`${chat}.check.verification?.runId ?? ''`);
      await waitFor(() => evaluate(`!!document.querySelector('[data-act="run-check"]')`), '검사 단추');
      await evaluate(`document.querySelector('[data-act="run-check"]').click(); 0`);
      await waitFor(() => evaluate(`(${chat}.check.verification?.runId ?? '') !== ${q(was)}`), '검사 끝', 15000).catch(async error => { throw Error(step + ' ' + error.message + ' ' + JSON.stringify(await evaluate(`[[...document.querySelectorAll('.toast,[role=status]')].map(n => n.textContent).join('/').slice(0, 300), document.querySelector('.context-menu')?.textContent, document.querySelector('[data-act="run-check"]')?.textContent, loadToolSettings(runProfilesKey), ${chat}.check.cwd]`))); });
      assert.equal(await evaluate(`${chat}.check.verification.result`), '통과');
    };
    const box = `document.querySelector('.rp-concerns')`;
    await verify(1);
    assert.equal(await evaluate(`${chat}.check.verification.concerns.length`), 0);
    assert.equal(await evaluate(`!!${box}`), false, '볼 것이 없으면 아무것도 적지 않는다');
    write('test/login.test.js', suite(true));
    write('src/login.js', 'exports.n = 2;\n');
    await verify(2);
    await waitFor(() => evaluate(`!!${box}`), '확인할 것');
    await evaluate(`${box}.querySelector('summary').click(); 0`);
    const lines = await evaluate(`[...${box}.querySelectorAll('li')].map(n => n.textContent)`);
    assert.ok(lines.some(line => /건너뛴 시험이 0건에서 1건/.test(line)) && lines.some(line => /login\.test\.js.*표시 1개/.test(line)), lines.join(' / '));
    for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot('t33-concerns-' + theme); }
    // 다시 돌린 것만으로 사라지지 않는다.
    await verify(3);
    assert.equal(await evaluate(`${chat}.check.verification.concerns.length`), 2);
    await evaluate(`${box}.querySelector('[data-act="concern"]').click(); 0`);
    await waitFor(() => evaluate(`[...document.querySelectorAll('.work-tab-label')].some(n => n.textContent.includes('login.test.js'))`), '차이 탭');
    await evaluate(`activateWorkAreaTab(${chat}.tab, false); openReview('execution'); 0`);
    await waitFor(() => evaluate(`!!${box}`), '다시 확인할 것');
    await evaluate(`${box}.querySelector('[data-act="concern-ok"]').click(); 0`);
    await waitFor(() => evaluate(`!${box}`), '확인함');
    await verify(4);
    assert.equal(await evaluate(`${chat}.check.verification.concerns.length`), 0, '확인한 통과가 새 기준이다');

    // 함께 볼 것
    await evaluate(`window.__asked = 0; openReview('changes'); 0`);
    const related = `document.getElementById('related-files')`;
    await waitFor(() => evaluate(`!${related}.hidden`), '접힌 줄');
    assert.equal(await evaluate(`${related}.open || ${related}.querySelectorAll('.related-file').length > 0`), false, '펼치기 전에는 읽지 않는다');
    await evaluate(`${related}.querySelector('summary').click(); 0`);
    await waitFor(() => evaluate(`${related}.querySelectorAll('.related-file').length > 0`), '함께 볼 파일');
    const text = await evaluate(`${related}.innerText`);
    assert.match(text, /session\.js/); assert.match(text, /최근 커밋 3개 중 3개에서 함께 바뀜/); assert.match(text, /빠진 것이 있을 수 있습니다/);
    await shot('t33-related-dark'); await evaluate(`hermitTheme.set('light'); 0`); await sleep(150); await shot('t33-related-light');

    // 작업의 검사 칸도 같은 상자를 쓴다.
    await evaluate(`(async () => { const t = ${task}, now = await api.workEvidence(t.cwd); t.verification = { result: '통과', profile: '단위', command: 'x', at: Date.now(), tree: now?.tree, treeAfter: now?.tree, head: now?.head, concerns: [{ kind: 'fewer', file: '', text: '시험이 3건에서 2건으로 줄었습니다' }], passes: {} };
      const tab = sessionTabs.get(t.id); activateWorkAreaTab(tab, false); focusWorkspacePanel(tab.workArea.panel); openReview('execution'); return 0; })()`);
    await waitFor(() => evaluate(`/확인할 것 1/.test(${box}?.textContent ?? '')`), '작업의 확인할 것');
  } finally {
    await evaluate(`(async () => { hermitTheme.set(${q(prior.theme)}); const t = ${task}; if (t) { delete t.verification; persist(); }
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); }
      ${['hermit-talk-v1', null].map(k => k && (prior.on === null ? `localStorage.removeItem(${q(k)});` : `localStorage.setItem(${q(k)}, ${q(prior.on)});`)).filter(Boolean).join('')}
      ${prior.profiles === null ? 'localStorage.removeItem(runProfilesKey);' : `localStorage.setItem(runProfilesKey, ${q(prior.profiles)});`} return 0; })()`).catch(() => {});
  }
};
