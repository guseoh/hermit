// 고른 값을 빠짐없이 넘기기(9단계 가운데 2): 모델을 넘기지 못하는 Antigravity 채팅은 단추와 새 작업 창에서 까닭과 함께 잠그고, 대화 연결이면 고를 수 있다.
module.exports = async ({ evaluate, assert, fixtures, sleep, shot }) => {
  const cwd = JSON.stringify(fixtures[0].cwd);
  const result = await evaluate(`(async () => {
    const key = 'hermit-talk-agy-v1', prior = localStorage.getItem(key), out = {}, made = [];
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const chip = async () => {
      const ctl = openAgentChatTab({ provider: 'agy', cwd: ${cwd}, model: 'gemini-4-neon' });
      made.push(ctl); await wait(250);
      const node = ctl.tab.host.querySelector('.run-model');
      return { shown: node.checkVisibility(), disabled: node.disabled, text: node.innerText.trim(), title: node.title };
    };
    const dialog = async view => {
      hermitStart.open({ surface: 'tab', folder: ${cwd} });
      const root = document.getElementById('start-dialog');
      root.querySelector('[data-id="agent:agy"]').click();
      root.querySelector('[data-view=' + view + ']').click();
      await wait(100);
      const model = root.querySelector('select[aria-label="모델"]'), effort = root.querySelector('select[aria-label="추론 수준"]'), note = root.querySelector('.sd-model-note');
      const seen = { model: model.disabled, effort: effort.disabled, note: note.hidden ? '' : note.textContent };
      root.close();
      return seen;
    };
    try {
      localStorage.removeItem(key);
      out.old = await chip();
      out.oldChat = await dialog('chat'); out.oldTerminal = await dialog('terminal');
      localStorage.setItem(key, '1');
      out.linked = await chip();
      out.linkedChat = await dialog('chat');
    } finally {
      if (prior === null) localStorage.removeItem(key); else localStorage.setItem(key, prior);
      for (const ctl of made) removeWorkAreaTab(ctl.tab);
    }
    return out;
  })()`);
  assert.deepEqual([result.old.shown, result.old.disabled, /^CLI 기본값/.test(result.old.text)], [true, true, true], JSON.stringify(result.old));
  assert.match(result.old.title, /넘기지 못해 CLI 기본값으로/);
  assert.deepEqual([result.oldChat.model, result.oldChat.effort], [true, true]);
  assert.match(result.oldChat.note, /대화 연결을 켜면/);
  assert.deepEqual([result.oldTerminal.model, result.oldTerminal.note], [false, ''], '터미널은 --model을 받는다');
  assert.deepEqual([result.linked.shown, result.linked.disabled], [true, false], JSON.stringify(result.linked));
  assert.deepEqual([result.linkedChat.model, result.linkedChat.note], [false, '']);

  // 설정의 모델 목록: Codex는 펼쳐야 CLI에 묻고, 못 읽으면 옛 이름 대신 까닭을 보인다.
  const card = `document.getElementById('settings-agent-models')`;
  await evaluate(`openAppSettings(); hermitSettingsHub.selectPage?.('models'); 0`);
  await sleep(200);
  const codex = `[...${card}.querySelectorAll('details')].find(node => node.innerText.includes('Codex'))`;
  assert.match(await evaluate(`${codex}.querySelector('summary').innerText`), /펼치면 CLI 목록을 읽습니다/);
  await evaluate(`${codex}.open = true; 0`);
  let text = '';
  for (let n = 0; n < 60 && !/표시 \d+개|읽지 못했습니다/.test(text); n++) { await sleep(250); text = await evaluate(`${codex}.innerText`); }
  assert.match(text, /표시 \d+개|읽지 못했습니다/);
  assert.equal(await evaluate(`${codex}.open`), true, '다시 그려도 펼친 채다');
  await evaluate(`${card}.scrollIntoView({ block: 'center' }); 0`);
  await shot('t17-model-list');
  await evaluate(`document.getElementById('app-settings').close(); 0`);
};
