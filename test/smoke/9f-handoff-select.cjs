// Task 07.5: 이어받기 맥락 고르기 — 항목(없는 것은 이유와 함께 꺼짐), 항목을 끄면 내용에서 빠지고, 직접 고친 내용은 덮어쓰지 않는다.
// 대상이 열리지 않으면 새 작업을 지우고 대기열을 원래 작업으로 되돌린다.
module.exports = async ({ evaluate, waitFor, assert, shot, fs, path, fixtures }) => {
  const repo = fixtures[1].cwd;
  fs.writeFileSync(path.join(repo, 'handoff-smoke.txt'), 'handoff\n');
  const task = 'tasks.find(t => t.id === ' + JSON.stringify(fixtures[1].id) + ')';
  const prevHandoffGroup = await evaluate(`${task}?.handoffGroup ?? null`);
  const item = id => `byId("handoff-items").querySelector('[data-item="${id}"]')`;
  try {
    await evaluate(`(() => { const t = ${task}; t.verification = { profile: "npm test", result: "실패", at: Date.now() }; persist(); openHandoff(t); return true; })()`);
    await waitFor(() => evaluate('!byId("handoff-items").hidden && byId("handoff-items").querySelectorAll(".handoff-item").length === 8'), 'handoff items');
    assert.equal(await evaluate(item('verification') + '.querySelector("input").checked'), true);
    assert.equal(await evaluate(item('verification') + '.querySelector("small").textContent'), 'npm test · 실패');
    assert.deepEqual(await evaluate(`[${item('notes')}.querySelector("input").disabled, ${item('notes')}.querySelector("small").textContent]`), [true, '연결한 노트가 없습니다']);
    assert.match(await evaluate('byId("handoff-text").value'), /^\[Hermit 인계\]/);
    assert.match(await evaluate('byId("handoff-text").value'), /handoff-smoke\.txt/);
    assert.match(await evaluate('byId("handoff-text").value'), /^## 검증$/m);
    assert.doesNotMatch(await evaluate('byId("handoff-text").value'), /^## 끝낼 때$/m);
    assert.match(await evaluate('byId("handoff-length").textContent'), /예상 길이 [\d,]+자 \(≈ [\d,]+ 토큰\)/);
    assert.ok(await evaluate(item('git') + '.querySelector(".handoff-item-source")?.textContent?.includes("git ")'), '출처 표시');
    await shot('e5-handoff-dialog');

    // Git 변경 요약을 끄면 내용에서 빠진다.
    await evaluate(`(() => { const box = ${item('git')}.querySelector("input"); box.checked = false; box.dispatchEvent(new Event("change")); return true; })()`);
    assert.doesNotMatch(await evaluate('byId("handoff-text").value'), /handoff-smoke\.txt/);

    // 직접 고친 뒤 항목을 바꾸면 덮어쓰지 않고 '다시 만들기'를 보인다.
    await evaluate('(() => { const input = byId("handoff-text"); input.value += "\\n직접 덧붙임"; input.dispatchEvent(new Event("input")); return true; })()');
    await evaluate(`(() => { const box = ${item('verification')}.querySelector("input"); box.checked = false; box.dispatchEvent(new Event("change")); return true; })()`);
    assert.match(await evaluate('byId("handoff-text").value'), /직접 덧붙임/);
    assert.equal(await evaluate('byId("handoff-rebuild").hidden'), false);
    await evaluate('byId("handoff-rebuild").click(); 0');
    assert.doesNotMatch(await evaluate('byId("handoff-text").value'), /직접 덧붙임|^## 검증$/m);
    await evaluate('byId("handoff-dialog").close(); 0');

    // 대상이 열리지 않으면: 새 작업은 남지 않고 대기열은 원래 작업으로 돌아온다.
    const before = await evaluate('tasks.length');
    const result = await evaluate(`(async () => {
      const t = ${task}; const turns = window.hermitAgentTurns;
      turns.takeQueue(t.id); turns.setQueue(t.id, ["후속 1", "후속 2"]);
      window.realOpenTaskSession = openTaskSession;
      openTaskSession = async () => { throw new Error("열기 실패(스모크)"); };
      try { return await executeHandoff(resolveHandoffSource(t), "codex", "이어서", { migrateQueue: true }); }
      finally { openTaskSession = window.realOpenTaskSession; }
    })()`);
    assert.equal(result, null);
    assert.equal(await evaluate('tasks.length'), before, '새 작업이 남지 않는다');
    assert.deepEqual(await evaluate(`window.hermitAgentTurns.getQueue(${task}.id)`), ['후속 1', '후속 2']);
    assert.ok(await evaluate('[...byId("toasts").querySelectorAll(".toast")].some(node => node.textContent.includes("원래 실행과 대기열을 그대로 두었습니다"))'));

    // 탭이 생성돼도 대상 CLI가 준비되지 않으면 큐와 전달 상태가 원본에 남는다.
    const failed = await evaluate(`(async () => {
      const t = ${task}, original = openTaskSession;
      const fake = { id: crypto.randomUUID(), agentState: 'missing', launcher: 'codex', tab: {} };
      openTaskSession = async (next, opts) => {
        fake.tab.task = next;
        deliverInitialPrompt(fake, opts.prompt, next, opts);
        return { activePane: fake };
      };
      try {
        const tab = await executeHandoff(resolveHandoffSource(t), 'codex', 'test');
        await new Promise(r => setTimeout(r, 650));
        const id = tab.activePane.tab.task.id;
        const state = [hermitAgentTurns.getQueue(t.id).length, hermitAgentTurns.getQueue(id).length,
          hermitDeliveries.forTask(id)[0]?.state];
        tasks.splice(tasks.findIndex(item => item.id === id), 1); persist();
        return state;
      } finally { openTaskSession = original; }
    })()`);
    assert.deepEqual(failed, [2, 0, 'failed']);

    // 이어받은 첫 요청: 기본은 준비되면 보내기, '붙여 넣기만'이면 보내지 않고 붙여 넣는다(파이프라인 단계는 설정과 무관).
    const submitFor = mode => evaluate(`(async () => {
      const t = ${task}; let seen = null;
      window.hermitInitialPrompt.set(${JSON.stringify(mode)});
      window.realOpenTaskSession = openTaskSession;
      openTaskSession = async (next, options) => { seen = options.submit; return null; };
      try { await executeHandoff(resolveHandoffSource(t), "codex", "이어서", { migrateQueue: false }); }
      finally { openTaskSession = window.realOpenTaskSession; delete window.realOpenTaskSession; }
      return seen;
    })()`);
    assert.equal(await evaluate('window.hermitInitialPrompt.get()'), 'paste', '기본은 붙여 넣기만');
    assert.equal(await submitFor('paste'), false);
    assert.equal(await submitFor('submit'), true);
  } finally {
    await evaluate(`(() => { const t = ${task}; if (t) { delete t.verification; if (${JSON.stringify(prevHandoffGroup)} === null) delete t.handoffGroup; else t.handoffGroup = ${JSON.stringify(prevHandoffGroup)}; } window.hermitAgentTurns.takeQueue(t.id); persist(); localStorage.removeItem("hermit-initial-prompt-v1");
      if (window.realOpenTaskSession) { openTaskSession = window.realOpenTaskSession; delete window.realOpenTaskSession; }
      if (byId("handoff-dialog").open) byId("handoff-dialog").close(); return true; })()`).catch(() => {});
    fs.rmSync(path.join(repo, 'handoff-smoke.txt'), { force: true });
  }
};
