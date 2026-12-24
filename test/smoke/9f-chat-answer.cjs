// 채팅 답: 표와 번호 목록, 받는 중에도 끝난 블록은 그대로, 링크는 확인을 거쳐 열고 HTML은 글자로 보인다.
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async ({ evaluate, waitFor, assert, shot, profile, fixtures }) => {
  const cwd = fixtures[0].cwd, log = path.join(profile, 'links.log');
  const opened = async () => (await fs.readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean);
  const host = `__answerChat.tab.host.querySelector('.chat-md-host')`;
  const answer = ['확인한 결과입니다.', '', '| 파일 | 하는 일 | 줄 |', '|---|---|---:|', '| `a.js` | **가입** 처리 | 12 |', '| b.js | 중복 검사 | 3 |', '',
    '3. 고유 제약을 더합니다', '4. 시험을 돌립니다', '   - 정상', '   - 중복', '', '```js', 'const a = 1;', '```', '',
    '[a.js](answer-a.js:2)과 [밖](../x.js), [예시 문서](https://example.com/doc), [https://safe.example](https://other.example/x)', '',
    '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script> ![그림](https://example.com/i.png)'].join('\n');
  const linksBefore = (await opened()).length;
  await fs.writeFile(path.join(cwd, 'answer-a.js'), 'const one = 1;\nconst two = 2;\n');
  try {
    // 여러 조각으로 나눠 받아도 앞 블록의 DOM은 같은 것이다.
    const kept = await evaluate(`(() => {
      const ctl = window.__answerChat = openAgentChatTab({ provider: 'claude', cwd: ${JSON.stringify(cwd)} });
      const turn = { id: 't-answer', userText: '무엇을 바꿨어?', attachments: [], checkpoint: null, assistantText: '', tools: [], status: 'streaming', startedAt: Date.now(), durationMs: 0 };
      ctl.turns.push(turn);
      const text = ${JSON.stringify(answer)};
      let table = null, code = null;
      for (let end = 7; end < text.length + 7; end += 7) {
        turn.assistantText = text.slice(0, end); ctl.renderTurnDom(turn);
        if (text.slice(0, end).includes('3. 고유') && !table) table = ${host}.querySelector('table');
        if (text.slice(0, end).includes('const a') && !code) code = ${host}.querySelector('.chat-code-block');
      }
      turn.status = 'done'; ctl.renderTurnDom(turn);
      return [table === ${host}.querySelector('table'), code === ${host}.querySelector('.chat-code-block')];
    })()`);
    assert.deepEqual(kept, [true, true]);
    const seen = await evaluate(`(() => { const h = ${host}, list = h.querySelector('ol'); return {
      rows: [...h.querySelectorAll('table tr')].map(r => [...r.children].map(c => c.textContent)),
      cell: [!!h.querySelector('td code'), !!h.querySelector('td strong')],
      list: [list.start, [...list.children].map(li => li.firstChild.textContent), [...list.querySelectorAll('li > *')].map(n => n.tagName + n.children.length)],
      code: h.querySelector('.chat-code-block pre').textContent, copy: !!h.querySelector('.chat-code-copy'),
      raw: h.textContent.includes('<img src=x onerror='), made: h.querySelectorAll('img, script').length, xss: window.__xss ?? null }; })()`);
    assert.deepEqual(seen, { rows: [['파일', '하는 일', '줄'], ['a.js', '가입 처리', '12'], ['b.js', '중복 검사', '3']], cell: [true, true],
      list: [3, ['고유 제약을 더합니다', '시험을 돌립니다'], ['UL2']], code: 'const a = 1;', copy: true, raw: true, made: 0, xss: null });
    await shot('chat-answer');
    // 좁은 채팅에서도 표가 대화 폭을 넘기지 않는다.
    assert.equal(await evaluate(`(() => { const t = ${host}.closest('.chat-timeline'); return t.scrollWidth <= t.clientWidth + 1; })()`), true);

    const click = text => evaluate(`[...${host}.querySelectorAll('a')].find(a => a.textContent === ${JSON.stringify(text)}).click(); 0`);
    await click('예시 문서');
    await waitFor(async () => (await opened()).length === linksBefore + 1, 'web link opened once');
    assert.equal((await opened()).at(-1), 'https://example.com/doc');
    // 보이는 주소와 목적지가 다르면 먼저 묻는다.
    await click('https://safe.example');
    await waitFor(() => evaluate(`!!document.querySelector('dialog[open]')?.textContent.includes('표시 주소와 목적지가 다릅니다')`), 'mismatch question');
    await evaluate(`document.querySelector('dialog[open]').close(); 0`);
    assert.equal((await opened()).length, linksBefore + 1);
    await click('밖');
    await click('a.js');
    await waitFor(() => evaluate(`document.body.innerText.includes('const two = 2;')`), 'file opened');
  } finally {
    await evaluate(`(() => { if (!window.__answerChat) return 0; removeWorkAreaTab(__answerChat.tab); hermitAgentChat.activeChats.delete(__answerChat.chatId); delete window.__answerChat; return 0; })()`).catch(() => {});
    await fs.rm(path.join(cwd, 'answer-a.js'), { force: true });
  }
};
