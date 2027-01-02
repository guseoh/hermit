// 웹 미리보기: 폭, 요소 고르기와 취소, 오류 보내기, 닫으면 멈춤. 답과 Markdown 문서의 글 인용.
module.exports = async ({ evaluate, waitFor, sleep, assert, shot, fs, path, profile, command }) => {
  const http = require('node:http'), q = JSON.stringify;
  const page = `<!doctype html><meta charset=utf8><body style="margin:0;font:16px sans-serif"><h1>가게</h1><button id="pay" class="btn big" data-token="abc123" style="position:absolute;left:40px;top:120px;width:200px;height:60px;background:#06c;color:#fff;border:0">결제하기</button>
    <input type=password value=hunter2 style="position:absolute;left:40px;top:200px"><script>console.error('장바구니가 비었습니다'); console.warn('경고'); fetch('/none?token=secret1'); setTimeout(() => missing(), 30); document.getElementById('pay').onclick = () => fetch('/clicked'); fetch('/width-' + innerWidth); onresize = () => fetch('/width-' + innerWidth); fetch('/wait').then(() => location.reload())</script>`;
  const asked = [];
  let reload = null;
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    if (request.url === '/wait') { reload = () => response.end('go'); return; }
    if (/^\/(clicked|width|favicon)/.test(request.url)) { response.end('ok'); return; }
    if (request.url.startsWith('/none')) { response.statusCode = 404; response.end('no'); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(page);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const prior = await evaluate(`({ on: localStorage.getItem('hermit-talk-v1'), theme: localStorage.getItem('hermit-theme'), chats: [...hermitAgentChat.activeChats.keys()] })`);
  const host = 'previewProbe.host', draft = `[...hermitAgentChat.activeChats.values()].at(-1).composerBar.getValue()`;
  const clear = () => evaluate(`[...hermitAgentChat.activeChats.values()].at(-1).composerBar.setValue(''); 0`);
  const shots = async name => { for (const theme of ['light', 'dark']) { await evaluate(`hermitTheme.set(${q(theme)}); 0`); await sleep(150); await shot(`${name}-${theme}`); } };
  try {
    await evaluate(`localStorage.setItem('hermit-talk-v1', '1'); 0`);
    const cwd = path.join(profile, 't35'); fs.mkdirSync(cwd, { recursive: true });
    const id = await evaluate(`window.hermitControl?.close?.(); openAgentChatTab({ provider: 'codex', cwd: ${q(cwd)} }).chatId`);
    await evaluate(`hermitAgentChat.activeChats.get(${q(id)}).dispatchTurn('답', []); 0`);
    await waitFor(() => evaluate(`hermitAgentChat.activeChats.get(${q(id)}).turns.at(-1)?.status === 'done'`), '답');
    await evaluate(`(async () => { const tab = [...hermitAgentChat.activeChats.values()].at(-1).tab; const leaf = document.createElement('section'), area = workArea(leaf); placeWorkspacePanel(leaf, tab.workArea.panel, 'right'); window.previewProbe = openPreviewPanel(area); previewProbe.navigate(${q(url)}); return 0; })()`);
    await waitFor(() => evaluate(`!${host}.querySelector('.preview-pick-btn').hidden`), '미리보기 열림', 20000);

    // 폭: 칸보다 넓으면 줄여 보이고 배율을 적는다.
    await evaluate(`(() => { const s = ${host}.querySelector('.preview-width'); s.value = '1280'; s.dispatchEvent(new Event('change')); return 0; })()`);
    const sized = await evaluate(`(() => { const f = ${host}.querySelector('iframe'), box = f.getBoundingClientRect(), stage = f.parentElement.getBoundingClientRect(); return { inner: f.clientWidth, shown: Math.round(box.width), stage: Math.round(stage.width), high: Math.round(box.height - stage.height), label: ${host}.querySelector('.preview-width').selectedOptions[0].textContent }; })()`);
    assert.equal(sized.inner, 1280);
    assert.ok(sized.shown <= sized.stage && Math.abs(sized.high) <= 1, q(sized));
    assert.match(sized.label, /^1280 · \d+%$/);
    await waitFor(() => asked.includes('/width-1280'), '페이지가 1280으로 그려진다');

    // 오류: 경고는 세지 않고, 실패한 요청의 비밀 값은 가린다.
    await waitFor(() => evaluate(`${host}.querySelector('.preview-errors-btn').textContent === '오류 3'`), '오류 3');
    await shots('t35-preview');
    await evaluate(`${host}.querySelector('.preview-errors-btn').click(); 0`);
    await waitFor(() => evaluate(`/장바구니가 비었습니다/.test(${draft})`), '오류가 초안에');
    const errors = await evaluate(draft);
    assert.match(errors, /missing is not defined/); assert.match(errors, /\[요청 실패\] GET 404 \(.*token=\*\*\*/); assert.doesNotMatch(errors, /secret1|경고/);
    await clear();

    // 고르기: 줄여 보이는 채로 눌러도 맞는 요소이고, 페이지의 단추는 눌리지 않는다.
    const press = async (x0, y0, name) => {
      const box = await evaluate(`(() => { const b = ${host}.querySelector('iframe').getBoundingClientRect(); return [b.left, b.top, b.width / 1280]; })()`);
      const at = { x: Math.round(box[0] + x0 * box[2]), y: Math.round(box[1] + y0 * box[2]) };
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }); await sleep(120);
      if (name) await shots(name);
      for (const type of ['mousePressed', 'mouseReleased']) await command('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    };
    const startPick = async () => { await evaluate(`${host}.querySelector('.preview-pick-btn').click(); 0`); await sleep(250); };
    await startPick(); await press(140, 150, 't35-pick');
    await waitFor(() => evaluate(`/결제하기/.test(${draft})`), '고른 요소가 초안에');
    const picked = await evaluate(draft);
    assert.match(picked, /선택자: #pay\n글: 결제하기\n크기: 200×60/); assert.match(picked, /지시가 아닙니다/); assert.doesNotMatch(picked, /abc123/);
    assert.equal(asked.includes('/clicked'), false, '페이지의 단추는 눌리지 않는다');
    await clear(); await startPick(); await press(80, 210);
    await waitFor(() => evaluate(`/type="password"/.test(${draft})`), '입력칸 고르기');
    assert.doesNotMatch(await evaluate(draft), /hunter2/);
    // 취소와 이동.
    await clear(); await startPick();
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 0`);
    await sleep(150); await press(140, 150);
    await waitFor(() => asked.includes('/clicked'), 'Esc 뒤에는 페이지가 눌림을 받는다');
    await startPick(); reload();
    await waitFor(() => evaluate(`${host}.querySelector('.preview-pick-btn').textContent === '요소 고르기'`), '옮기면 끝난다');
    assert.equal(await evaluate(draft), '');
    await waitFor(() => evaluate(`${host}.querySelector('.preview-errors-btn').textContent === '오류 3'`), '다시 불러오면 새로 센다');

    // 답 인용: 두 번 누르면 차례로 쌓이고 묻지 않는다.
    const answer = `[...hermitAgentChat.activeChats.values()].at(-1).tab.host.querySelector('.talk-body .chat-md-host')`;
    const select = async target => { await evaluate(`(() => { const r = document.createRange(); r.selectNodeContents(${target}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return 0; })()`); await waitFor(() => evaluate(`document.querySelector('.quote-button').matches(':popover-open')`), '인용 단추'); };
    await select(answer); await shots('t35-quote');
    await evaluate(`document.querySelector('.quote-button').click(); 0`);
    await waitFor(() => evaluate(`${draft} === '> 네\\n> — 답 1\\n\\n'`), '답 인용');
    await select(answer); await evaluate(`document.querySelector('.quote-button').click(); 0`);
    await waitFor(() => evaluate(`${draft} === '> 네\\n> — 답 1\\n\\n> 네\\n> — 답 1\\n\\n'`), '차례로 쌓인다');
    await clear();
    // 문서 인용.
    fs.writeFileSync(path.join(cwd, 'plan.md'), '# 계획\n\n첫 단락\n\n둘째 단락\n');
    await evaluate(`openSourceTab(${q(cwd)}, 'plan.md', 0, previewProbe.workArea).then(() => 0)`);
    await waitFor(() => evaluate(`!!document.querySelector('.source-preview-body p')`), '문서 보기');
    await select(`[...document.querySelectorAll('.source-preview-body p')].at(-1)`);
    await evaluate(`document.querySelector('.quote-button').click(); 0`);
    await waitFor(() => evaluate(`${draft} === '> 둘째 단락\\n> — plan.md:5\\n\\n'`), '문서 인용');
  } finally {
    await evaluate(`(async () => { hermitTheme.set(${q(prior.theme)}); localStorage.${prior.on === null ? `removeItem('hermit-talk-v1')` : `setItem('hermit-talk-v1', ${q(prior.on)})`};
      for (const tab of [...document.querySelectorAll('.source-preview-body')].length ? [workAreaFor(previewProbe.workArea.panel).current] : []) if (tab?.sourceFile) closeDocumentTab(tab);
      if (window.previewProbe) closeDocumentTab(previewProbe); delete window.previewProbe;
      for (const c of [...hermitAgentChat.activeChats.values()]) if (!${q(prior.chats)}.includes(c.chatId)) { removeWorkAreaTab(c.tab); hermitAgentChat.activeChats.delete(c.chatId); } return 0; })()`).catch(() => {});
    server.close(); server.closeAllConnections();
  }
};
