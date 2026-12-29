// U5-E: 리드 채팅 → 계획 카드 → 승인 → 스레드(노드 터미널) → 결과가 리드에 시스템 턴으로 돌아온다.
// 에이전트 CLI는 뜨지 않으므로 리드의 답(계획 펜스)은 턴을 직접 넣어 흉내 내고, 노드 완료는 hermit-agent-hook으로 흉내 낸다.
const { execFileSync } = require('node:child_process');

module.exports = async ({ evaluate, waitFor, assert, fs, path, profile }) => {
  const repo = path.join(profile, 'lead-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'smoke@example.com');
  git(repo, 'config', 'user.name', 'smoke');
  fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');

  const chatId = await evaluate(`hermitAgentChat.openLead({ cwd: ${JSON.stringify(repo)}, provider: 'claude' }).chatId`);
  const chat = `hermitAgentChat.activeChats.get(${JSON.stringify(chatId)})`;
  assert.equal(await evaluate(`${chat}.isLead() && ${chat}.getState().permissionMode`), 'plan', '리드는 읽기 전용으로 시작한다');
  assert.equal(await evaluate(`localStorage.getItem('hermit-lead-provider')`), 'claude');
  // U6-C(D4): 리드 CLI 스레드 제어는 기본 끔, 머리 단추로 켠다.
  const capBtn = `${chat}.tab.host.querySelector('.lead-cap-toggle')`;
  assert.deepEqual(await evaluate(`[${capBtn}.hidden, ${capBtn}.textContent, ${chat}.lead().cliControl]`), [false, 'CLI 스레드 제어: 끔', false]);
  await evaluate(`${capBtn}.click(); true`);
  assert.deepEqual(await evaluate(`[${capBtn}.textContent, ${chat}.lead().cliControl]`), ['CLI 스레드 제어: 켬', true]);
  await evaluate(`${capBtn}.click(); true`);

  const plan = { goal: '리드 스모크', nodes: [
    { id: 'one', title: '하나', instruction: 'one 만들기', scope: { write: ['one/**'] } },
    { id: 'two', title: '둘', instruction: 'two 만들기', scope: { write: ['two/**'] }, dependsOn: ['one'] }
  ] };
  const answer = '계획입니다.\n```hermit-plan\n' + JSON.stringify(plan, null, 2) + '\n```\n';
  const addAnswer = (id, text) => evaluate(`(() => { const c = ${chat}; const turn = { id: ${JSON.stringify(id)}, userText: '나눠 줘', attachments: [], tools: [], assistantText: ${JSON.stringify(text)}, status: 'done', startedAt: Date.now() }; c.turns.push(turn); c.renderTurnDom(turn); c.refreshPlanCards(); return true; })()`);
  await addAnswer('t-1', answer);
  const card = `${chat}.tab.host.querySelector('[data-turn-id="t-1"] .plan-card')`;
  assert.equal(await evaluate(`${card}.dataset.state`), 'latest');
  assert.deepEqual(await evaluate(`[...${card}.querySelectorAll('.plan-card-node')].map(n => n.dataset.nodeId)`), ['one', 'two']);
  assert.equal(await evaluate(`getComputedStyle(${chat}.tab.host.querySelector('[data-turn-id="t-1"] .chat-code-block')).display`), 'none', '카드가 펜스 원문을 대신한다');

  // 새 계획이 오면 앞 카드는 이전 계획(실행 버튼 없음).
  await addAnswer('t-2', answer.replace('리드 스모크', '리드 스모크 v2'));
  assert.equal(await evaluate(`${card}.dataset.state`), 'old');
  assert.equal(await evaluate(`!!${card}.querySelector('.plan-card-btn.primary')`), false);
  const card2 = `${chat}.tab.host.querySelector('[data-turn-id="t-2"] .plan-card')`;

  // 카드에서 담당 고르기(고정)와 승인.
  await evaluate(`(() => { const s = ${card2}.querySelector('[data-node-id="two"] select'); s.value = 'codex'; s.dispatchEvent(new Event('change')); return true; })()`);
  // 검증이 실패하면 고침 단계를 몇 번까지 더할지 승인할 때 고른다.
  const pick = `${card2}.querySelector('select[aria-label="검증이 실패하면"]')`;
  await evaluate(`${chat}.tab.host.querySelector('[data-turn-id="t-2"]') && 0`);
  await evaluate(`(() => { const agent = ${card2}.querySelector('.plan-card-node select'); agent?.dispatchEvent(new Event('change')); return true; })()`);
  await waitFor(() => evaluate(`Boolean(${pick})`), 'repair choice');
  await evaluate(`(() => { const node = ${pick}; node.value = '1'; node.dispatchEvent(new Event('change')); return true; })()`);
  await waitFor(() => evaluate(`${pick}?.value === '1'`), 'repair choice kept');
  await evaluate(`${card2}.querySelector('.plan-card-btn.primary').click()`);
  await waitFor(() => evaluate(`!!${chat}.turns.find(t => t.id === 't-2').plan?.runId`), 'plan approved', 30000);
  const runId = await evaluate(`${chat}.turns.find(t => t.id === 't-2').plan.runId`);
  const run = `hermitDag.getRun(${JSON.stringify(runId)})`;
  assert.equal(await evaluate(`${run}.parentConversationId`), chatId);
  assert.equal(await evaluate(`${run}.nodes.find(n => n.id === 'two').provider`), 'codex', '카드에서 고른 CLI가 계획에 들어간다');
  await waitFor(() => evaluate(`!!${chat}.tab.host.querySelector('[data-turn-id="t-2"] .plan-card[data-state="started"]')`), 'card shows run');
  assert.equal(await evaluate(`${run}.repairLimit`), 1);

  // 노드 one: 커밋하고 끝 → 리드에 시스템 턴.
  await waitFor(() => evaluate(`!!${run}.nodes[0].taskId`), 'node one launched', 60000);
  const dir = await evaluate(`${run}.nodes[0].worktreePath`);
  fs.mkdirSync(path.join(dir, 'one'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'one', 'x.txt'), 'one\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'one');
  await evaluate(`(() => { const n = ${run}.nodes[0]; document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { task: findTaskById(n.taskId), state: 'done' } })); return true; })()`);
  await waitFor(() => evaluate(`${chat}.turns.some(t => t.role === 'system' && t.receiptRef?.nodeId === 'one')`), 'system turn in lead', 30000);
  const line = await evaluate(`${chat}.turns.find(t => t.role === 'system').assistantText`);
  assert.match(line, /^스레드 1\/2 '하나' 완료 · \+1 −0 · 파일 1/, line + ' | 원문: ' + await evaluate(`${run}.nodes[0].error || ''`));
  assert.equal(await evaluate(`!!${chat}.tab.host.querySelector('.chat-system-turn')`), true);

  // 저장: lead 칸, 승인한 계획, 시스템 턴(아직 모델에 넘기지 않음).
  await waitFor(() => evaluate(`api.conversationLoad(${JSON.stringify(chatId)}).then(c => !!c && c.lead?.runIds.includes(${JSON.stringify(runId)}) && c.turns.some(t => t.role === 'system' && t.forwarded === false))`), 'lead conversation saved', 15000);

  // U6-D: 리드 CLI의 임시 노드(main이 능력 토큰을 확인한 뒤 보내는 external-action과 같은 길). 다른 대화는 거절.
  assert.equal(await evaluate(`hermitDag.addCliNode(${JSON.stringify(runId)}, { conversationId: 'someone-else-0000', provider: 'claude', instruction: 'x' }).ok`), false);
  assert.deepEqual(await evaluate(`hermitDag.addCliNode(${JSON.stringify(runId)}, { conversationId: ${JSON.stringify(chatId)}, provider: 'codex', title: '후속', instruction: '후속 작업' })`), { ok: true, nodeId: 'cli-1' });
  assert.deepEqual(await evaluate(`(n => [n.kind, n.provider, n.scope.write.length])(${run}.nodes.find(n => n.id === 'cli-1'))`), ['cli', 'codex', 0]);
  await evaluate(`hermitDagView.show(${JSON.stringify(runId)}); true`);
  const cli = `document.querySelector('.dag-run[data-run-id="${runId}"] .run-graph-node[data-node-id="cli-1"]')`;
  await waitFor(() => evaluate(`/범위 제한 없음/.test(${cli}?.getAttribute('aria-label') ?? '') && !!${cli}.querySelector('.run-graph-warn svg')`), 'cli node warning'); // 고르지 않아도 보인다
  await evaluate(`${cli}.click(); 0`);
  assert.match(await evaluate(`document.querySelector('.dag-run[data-run-id="${runId}"] .run-graph-facts .run-chip-warn').textContent`), /범위 제한 없음/);

  // 실행 중단(뒤 시나리오가 있으면 깨끗하게).
  await evaluate(`hermitDag.abortRun(${JSON.stringify(runId)})`);
};
