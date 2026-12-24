// 7단계 H2: 연결한 문서 폴더가 있는 프로젝트의 새 작업 창에서만 참고 자료를 고르고, 고른 문서의 경로만 첫 요청에 붙는다.
const { setupFakeAgent } = require('../fake-agent.cjs');

module.exports = async ({ evaluate, command, waitFor, sleep, shot, assert, fs, path, profile, fixtures }) => {
  const fake = setupFakeAgent(profile, 'zz7-knowledge'), q = JSON.stringify, cwd = fixtures[1].cwd, wiki = path.join(profile, 'zz7-wiki');
  const before = await evaluate(`({ exe: localStorage.getItem('agent-exe-claude'), ui: hermitUi.get(), mode: hermitInitialPrompt.get(), start: localStorage.getItem('hermit-start-v1') })`);
  fs.mkdirSync(wiki, { recursive: true });
  fs.writeFileSync(path.join(wiki, 'refund.md'), '# 환불 재시도 결정\n멱등 키를 쓴다\n');
  fs.writeFileSync(path.join(wiki, 'refund-test.md'), '# 환불 시험 규칙\n');
  fs.writeFileSync(path.join(wiki, 'refund-old.md'), '---\nstatus: superseded\n---\n# 환불 재시도 옛 결정\n');
  const type = text => evaluate(`(() => { const box = document.querySelector('#start-dialog textarea'); box.value = ${q(text)}; box.dispatchEvent(new Event('input')); return 0; })()`);
  try {
    await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate(`hermitUi.set('next'); window.hermitControl?.close(); hermitInitialPrompt.set('submit'); localStorage.setItem('agent-exe-claude', ${q(fake.executable('claude'))}); hermitStart.open({ folder: ${q(cwd)} }); 0`);
    await waitFor(() => evaluate('Boolean(document.querySelector("#start-dialog textarea"))'), 'start dialog');
    assert.ok(await evaluate('(() => { const box = document.querySelector("#start-dialog .sd-search"), glass = document.querySelector("#start-dialog .sd-find svg"); return box.getBoundingClientRect().left + parseFloat(getComputedStyle(box).paddingLeft) >= glass.getBoundingClientRect().right; })()'), '돋보기가 글자를 가리지 않는다');
    assert.equal(await evaluate('document.querySelector("#start-dialog .sd-refs")'), null, '연결하지 않은 프로젝트에는 칸이 없다');
    await evaluate(`document.getElementById('start-dialog').close(); hermitKnowledge.set(${q(cwd)}, ${q(wiki)}); 0`);
    await sleep(100);
    await evaluate(`hermitStart.open({ folder: ${q(cwd)} }); document.querySelector('#start-dialog [data-id="agent:claude"]').click(); 0`);
    await waitFor(() => evaluate('Boolean(document.querySelector("#start-dialog .sd-refs"))'), 'reference field');
    if (await evaluate('document.querySelector("#start-dialog [data-view=terminal]").getAttribute("aria-pressed")') !== 'true') await evaluate('document.querySelector("#start-dialog [data-view=terminal]").click(); 0');
    await type('환불 재시도를 고쳐줘');
    await waitFor(() => evaluate('document.querySelectorAll("#start-dialog .sd-refs input").length === 3'), 'documents');
    assert.deepEqual(await evaluate('[...document.querySelectorAll("#start-dialog .sd-refs label")].map(label => [label.querySelector("span").textContent, label.querySelector("input").checked])'),
      [['환불 재시도 결정', true], ['환불 재시도 옛 결정', false], ['환불 시험 규칙', true]]);
    // 하나를 빼면 다시 찾아도, 모델 칸을 다시 그려도 빠진 채다.
    await evaluate('document.querySelectorAll("#start-dialog .sd-refs input")[2].click(); 0');
    await type('환불 재시도를 고쳐줘 오늘');
    await sleep(700);
    assert.deepEqual(await evaluate('[...document.querySelectorAll("#start-dialog .sd-refs input")].map(input => input.checked)'), [true, false, false]);
    await evaluate('document.querySelector("#start-dialog .sd-refs").scrollIntoView({ block: "center" }); 0');
    await shot('zz-7-knowledge');
    await evaluate('document.querySelector("#start-dialog .sd-start").click(); 0');
    await waitFor(() => fake.submits().length === 1, 'submitted', 40000);
    const [text] = fake.submits();
    assert.match(text, /^환불 재시도를 고쳐줘 오늘/);
    assert.ok(text.includes(path.join(wiki, 'refund.md')) && !text.includes('refund-test.md') && !text.includes('refund-old.md'), text);
    assert.ok(!text.includes('멱등 키'), '문서 내용은 넣지 않는다');
  } finally {
    await evaluate(`(async () => { document.getElementById('start-dialog')?.close(); hermitKnowledge.set(${q(cwd)}, null);
      for (const task of tasks.filter(task => task.name.startsWith('환불 재시도를 고쳐줘'))) await closeWorkTab(task, { confirm: false });
      ${before.exe === null ? "localStorage.removeItem('agent-exe-claude')" : `localStorage.setItem('agent-exe-claude', ${q(before.exe)})`}; hermitInitialPrompt.set(${q(before.mode)}); hermitUi.set(${q(before.ui)}); return 0; })()`).catch(() => {});
    await command('Emulation.clearDeviceMetricsOverride');
  }
};
