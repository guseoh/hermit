// Task 07.6: 외부 채팅과 오가기 — 실패한 명령을 채팅 묶음으로 복사(비밀값 가림), 답의 코드 블록을 터미널에 Enter 없이 붙이기,
// 클립보드의 채팅 주소를 작업에 연결. 사용자의 클립보드는 끝나면 되돌린다.
module.exports = async ({ evaluate, waitFor, sleep, assert, fixtures }) => {
  const original = await evaluate('api.readClipboard()');
  await evaluate('newDockTerminal(' + JSON.stringify(fixtures[0].cwd) + ').then(() => true)');
  const pane = 'scratchShellTabs()[0]?.activePane';
  await waitFor(() => evaluate('!!' + pane + '?.running && ' + pane + '.atPrompt === true'), 'scratch shell at prompt');
  const task = 'tasks.find(t => t.id === ' + JSON.stringify(fixtures[0].id) + ')';
  try {
    // 실패한 명령 → 채팅 묶음(명령·결과·출력), 토큰은 가린다.
    const before = await evaluate(pane + '.records.length');
    await evaluate(`api.input(${pane}.id, "Write-Output 'GITHUB_TOKEN=abcdefghijklmnop1234'; Get-Item hermit-missing-path -ErrorAction Stop\\r").then(() => true)`);
    await waitFor(() => evaluate(pane + '.records.length > ' + before), 'command record');
    const text = await evaluate('window.hermitChat.sendPane(' + pane + ')');
    assert.match(text, /^## 명령 실패\n/);
    assert.match(text, /- 명령: `Write-Output/);
    assert.match(text, /- 결과: 실패/);
    assert.match(text, /GITHUB_TOKEN=\[가림\]/);
    assert.doesNotMatch(text, /abcdefghijklmnop1234/);
    assert.equal(await evaluate('api.readClipboard()'), text, '묶음이 클립보드에 있다');

    // 답의 두 번째 코드 블록을 골라 터미널에 붙인다(Enter 없음).
    await evaluate('api.copy("설명\\n\\n```powershell\\nWrite-Output first\\n```\\n\\n```powershell\\nWrite-Output chat-second\\n```\\n")');
    await evaluate(pane + '.terminal.focus(); true');
    await evaluate('window.hermitChat.importToTerminal(); true');
    await waitFor(() => evaluate('contextMenu.matches(":popover-open") && contextMenu.querySelectorAll("button").length === 3'), 'code block menu');
    await evaluate('contextMenu.querySelectorAll("button")[1].click(); true');
    await waitFor(() => evaluate(`(() => { const b = ${pane}.terminal.buffer.active; return b.getLine(b.cursorY + b.baseY)?.translateToString(true).includes("Write-Output chat-second"); })()`), 'pasted on prompt line');
    await sleep(300);
    assert.equal(await evaluate(`(() => { const b = ${pane}.terminal.buffer.active; return [...Array(b.length).keys()].some(i => b.getLine(i)?.translateToString(true).trim() === "chat-second"); })()`), false, 'Enter를 보내지 않아 실행되지 않는다');
    await evaluate(`api.input(${pane}.id, "\\x03").then(() => true)`);

    // 새 화면: 보낸 뒤 답을 복사해 돌아오면 보냈던 터미널에 붙일지 한 번만 묻는다. 누르면 붙이기만 한다.
    const ui = await evaluate('hermitUi.get()');
    try {
      await evaluate('hermitUi.set("next"); 0');
      const sent = await evaluate('window.hermitChat.sendPane(' + pane + ')');
      const offer = value => evaluate('window.hermitChat.offerReply(' + JSON.stringify(value) + ')');
      assert.equal(await offer(sent), false, '보낸 글은 답이 아니다');
      assert.equal(await offer('Write-Output chat-reply-pasted'), true);
      assert.equal(await offer('Write-Output chat-reply-pasted'), false, '같은 답은 한 번만 묻는다');
      await evaluate(`[...document.querySelectorAll('button')].find(node => node.innerText === '터미널에 붙이기' && node.getClientRects().length).click(); 0`);
      await waitFor(() => evaluate(`(() => { const b = ${pane}.terminal.buffer.active; return b.getLine(b.cursorY + b.baseY)?.translateToString(true).includes("chat-reply-pasted"); })()`), 'reply pasted');
      await sleep(300);
      assert.equal(await evaluate(`(() => { const b = ${pane}.terminal.buffer.active; return [...Array(b.length).keys()].some(i => b.getLine(i)?.translateToString(true).trim() === "chat-reply-pasted"); })()`), false, '실행하지 않는다');
      await evaluate(`api.input(${pane}.id, "\\x03").then(() => true)`);
    } finally { await evaluate(`hermitUi.set(${JSON.stringify(ui)}); 0`); }

    // 클립보드의 채팅 주소를 작업에 연결하고, 작업 메뉴에 '채팅 열기'가 생긴다.
    await evaluate('api.copy("https://chatgpt.com/c/hermit-smoke-1")');
    await evaluate('window.hermitChat.linkFromClipboard(' + task + ').then(() => true)');
    assert.equal(await evaluate(task + '.chatLinks?.[0]?.url'), 'https://chatgpt.com/c/hermit-smoke-1');
    assert.match(await evaluate('window.hermitChat.chatMenuEntries(' + task + ')[0][0]'), /^채팅 열기 · chatgpt\.com/);
  } finally {
    await evaluate(`(() => { const t = ${task}; if (t) { delete t.chatLinks; persist(); } contextMenu.hidePopover?.(); return true; })()`).catch(() => {});
    await evaluate('api.copy(' + JSON.stringify(original ?? '') + ')');
    await evaluate('closeWorkAreaItems(scratchShellTabs()).then(() => { setDrawer(false); return true; })');
    await waitFor(() => evaluate('scratchShellTabs().length === 0'), 'scratch cleaned');
  }
};
