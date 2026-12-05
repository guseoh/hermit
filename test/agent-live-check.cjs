// 실제 에이전트 확인(Phase 끝마다, 사용자 허락 뒤): 일회용 프로필로 Electron(이 저장소 코드)을 띄우고 진짜 Claude·Codex·agy에 보낸다.
// 계정 사용량이 든다. npm test·CI에서는 돌리지 않는다. 다른 Electron 스모크·측정과 동시에 돌리지 않는다.
// 작업 폴더는 이 저장소다: 에이전트가 이미 신뢰한 폴더여야 첫 화면에 신뢰 확인이 뜨지 않는다. 에이전트에게는 파일을 고치지 말고
// 글로만 답하게 한다(에이전트의 권한 확인 창은 사람이 답해야 한다). 파일 변경은 스크립트가 만들고 지운다.
// 장면: submit(긴 첫 요청 자동 제출), paste(이어받기 첫 요청은 붙여 넣기만), control(외부 제어가 에이전트 터미널 거절),
//       pipeline(실제 Claude 단계 → 검증 근거·시도 기록), stop(이 단계 중단·전체 중단), revert(되돌리기 미리보기·변경 감지)
//       collab(메시지 → 확인됨·실행됨 → 답장, Codex 위임 → 결과 반환; Phase 4·5)
// 사용: npm run agent:live [-- --agents claude,codex,agy] [--scenes submit,paste,control,collab,pipeline,stop,revert]
// 결과는 콘솔과 일회용 폴더의 live-results.json. 실패가 있으면 종료 코드 1.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const repo = path.join(__dirname, '..');
const providers = String(option('agents', 'claude,codex,agy')).split(',');
const scenes = new Set(String(option('scenes', 'submit,paste,control,collab,pipeline,stop,revert')).split(','));
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-live-results-'));
const results = [];
const note = (name, ok, detail = {}) => { results.push({ name, ok, ...detail }); console.log((ok ? '통과 ' : '실패 ') + name + ' ' + JSON.stringify(detail).slice(0, 600)); };

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hermit-live-'));
  fs.writeFileSync(path.join(profile, 'workbench-state.json'), JSON.stringify({ version: 1, values: { 'agent-workbench-tasks-v1': '[]', 'agent-open-tasks': '[]' } }));
  let stderr = '', serial = 0, socket;
  const pending = new Map();
  const app = spawn(require(path.join(repo, 'node_modules', 'electron')), ['--remote-debugging-port=0', '.'],
    { cwd: repo, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE_?CODE/i.test(k))), AGENT_WORKBENCH_PROFILE: profile }, windowsHide: true });
  app.stderr.on('data', d => { stderr += d; }); app.stdout.resume();
  const command = (method, params = {}) => new Promise(resolve => { const id = ++serial; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return reply.result?.result?.value;
  };
  const waitFor = async (fn, ms = 30000, step = 500) => {
    const start = Date.now();
    while (Date.now() - start < ms) { const value = await fn().catch(() => null); if (value) return value; await sleep(step); }
    return null;
  };
  const port = await waitFor(async () => /ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1], 30000, 100);
  const target = await waitFor(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(e => e.url.endsWith('/index.html')), 30000, 100);
  socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => { const m = JSON.parse(data); pending.get(m.id)?.(m); pending.delete(m.id); });
  await waitFor(() => evaluate('document.readyState === "complete" && typeof createPipelineTaskSession === "function" && !!window.hermitOrchestrator'), 60000, 200);
  await sleep(4000);

  const paneOf = taskId => `(window.taskSessionInfo(${JSON.stringify(taskId)})?.pane ?? null)`;
  const screen = (taskId, n = 80) => evaluate(`(() => { const p = ${paneOf(taskId)}; if (!p) return ''; const b = p.terminal.buffer.active; const out = [];
    for (let i = Math.max(0, b.length - ${n}); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? ''); return out.join('\\n'); })()`);
  const tail = async (taskId, n = 25) => (await screen(taskId, 200)).split('\n').filter(l => l.trim()).slice(-n).join('\n');
  const open = (provider, name, prompt) => evaluate(`createPipelineTaskSession({ name: ${JSON.stringify(name)}, provider: ${JSON.stringify(provider)}, cwd: ${JSON.stringify(repo)}, prompt: ${JSON.stringify(prompt)} }).then(r => r.task.id)`);
  const closeTask = id => evaluate(`(async () => { const tab = window.taskSessionInfo(${JSON.stringify(id)})?.tab; if (tab) await closeWorkAreaItem(tab).catch(() => {}); return true; })()`).catch(() => {});
  const confirmOpen = () => evaluate('byId("confirm-dialog").open');
  const acceptConfirms = async ms => { const end = Date.now() + ms; while (Date.now() < end) { if (await confirmOpen().catch(() => false)) await evaluate('byId("confirm-accept").click(); 0'); await sleep(300); } };
  const filler = Array.from({ length: 60 }, (_, i) => `맥락 ${i + 1}: 이전 작업에서 정리한 참고 내용입니다. 이 줄은 긴 인계 프롬프트를 흉내 내기 위한 것이며 답과는 상관없습니다.`).join('\n');
  const opened = [];

  try {
    for (const provider of providers) {
      // 1) 긴 첫 요청: 들어간 것을 확인한 뒤에만 Enter → 실제로 답이 온다.
      if (scenes.has('submit')) {
        const answer = `LIVE-${provider}-OK`;
        const prompt = `${filler}\n\n요청: 파일을 읽거나 고치지 말고, 도구도 쓰지 말고, 영어 대문자 LIVE와 OK 사이에 '${provider}'를 넣어 하이픈으로 이은 한 단어만 답하세요.`;
        const started = Date.now();
        const id = await open(provider, `실확인 ${provider}`, prompt); opened.push(id);
        const got = await waitFor(async () => (await screen(id, 200)).includes(answer), 240000, 1000);
        const last = await evaluate('window.ptyBridge.lastSubmit ?? null');
        note(`${provider}: 긴 첫 요청(${prompt.length}자) 자동 제출 후 답 받음`, !!got, { seconds: Math.round((Date.now() - started) / 1000), lastSubmit: last, ...(got ? {} : { screen: await tail(id) }) });

        // 2) 이어받기 첫 요청 기본 '붙여 넣기만': 붙여 넣고 보내지 않는다.
        if (scenes.has('paste') && got) {
          await sleep(3000);
          const before = await evaluate('tasks.length');
          await evaluate(`(async () => { const t = tasks.find(x => x.id === ${JSON.stringify(id)}); await executeHandoff(resolveHandoffSource(t), ${JSON.stringify(provider)}, "이어서 확인만 하세요", { migrateQueue: false }); return true; })()`);
          const next = await waitFor(() => evaluate(`tasks.length > ${before} ? tasks.at(-1).id : null`), 20000);
          if (next) opened.push(next);
          const toast = await waitFor(() => evaluate('[...byId("toasts").querySelectorAll(".toast")].some(t => t.textContent.includes("붙여 넣었습니다. 확인한 뒤 Enter"))'), 120000, 1000);
          await sleep(15000);
          const info = next ? await evaluate(`(() => { const i = window.taskSessionInfo(${JSON.stringify(next)}); return { busy: !!i?.busy, alive: !!i?.alive }; })()`) : null;
          const text = next ? await screen(next, 200) : '';
          const shown = text.includes('이어서 확인만') || text.includes('[Pasted text') || text.includes('Pasted');
          note(`${provider}: 이어받기 첫 요청은 붙여 넣기만(보내지 않음)`, !!(toast && info && !info.busy && shown), { toast: !!toast, info, shown, screen: await tail(next ?? id, 15) });

          // 3) 외부 제어: 켜도 에이전트 터미널은 거절, 셸은 받음.
          if (scenes.has('control') && next) {
            await evaluate('window.hermitStatusControl.set(true).then(() => window.hermitStatusControl.setAgents(false)).then(() => true)');
            await sleep(800);
            const conn = JSON.parse(fs.readFileSync(path.join(profile, 'status', 'connection.json'), 'utf8'));
            const ask = message => new Promise((resolve, reject) => {
              const s = net.connect('\\\\.\\pipe\\' + conn.pipe); let buf = '';
              s.on('connect', () => s.write(JSON.stringify({ token: conn.token, ...message }) + '\n'));
              s.on('data', d => { buf += d; }); s.on('end', () => resolve(JSON.parse(buf))); s.on('error', reject);
            });
            const agentPane = await evaluate(`${paneOf(next)}?.id`);
            const agentReply = await ask({ op: 'input', pane: agentPane, text: 'x' });
            const shellPane = await evaluate(`newShellTab(${JSON.stringify(repo)}).then(() => [...panes.values()].at(-1).id)`);
            await waitFor(() => evaluate(`!!panes.get(${JSON.stringify(shellPane)})?.prompt`), 20000);
            const shellReply = await ask({ op: 'input', pane: shellPane, text: 'Write-Output ("ext-" + "ok")\r' });
            const ran = await waitFor(() => evaluate(`(() => { const b = panes.get(${JSON.stringify(shellPane)}).terminal.buffer.active; for (let i = 0; i < b.length; i++) if (b.getLine(i)?.translateToString(true).includes('ext-ok')) return true; return false; })()`), 15000);
            note(`${provider}: 외부 제어 — 에이전트 터미널 거절, 셸은 받음`, agentReply.error === 'agent-pane' && shellReply.ok === true && !!ran, { agentReply, shellReply, ran: !!ran });
            await evaluate(`(async () => { const p = panes.get(${JSON.stringify(shellPane)}); if (p?.tab?.workArea) await closeWorkAreaItem(p.tab).catch(() => {}); await window.hermitStatusControl.set(false); return true; })()`);
          }
          if (next) { await closeTask(next); await acceptConfirms(1500); }
        }
        await closeTask(id); await acceptConfirms(1500);
      }
    }

    // 4) 협업(Phase 4·5): Claude 작업 → Codex 작업에 메시지(붙여 넣기 → 사용자 Enter) → 전달 확인 확인됨·실행됨 → 답장이 Claude 쪽에 붙음,
    //    Claude 작업 → Codex 위임 → 실행됨 → 결과 반환. 사용자 Enter는 xterm 입력(terminal.input)으로 흉내 낸다(Codex 턴 시작은 이 Enter로 기록된다).
    //    답 낱말은 요청 글에 그대로 없게 조합시킨다(화면에 요청만 보여도 통과하지 않게).
    if (scenes.has('collab')) {
      const delivery = id => evaluate(`window.hermitDeliveries.list().find(d => d.id === ${JSON.stringify(id)})?.state ?? null`);
      const enter = taskId => evaluate(`(() => { const p = ${paneOf(taskId)}; if (!p) return false; p.terminal.input('\\r', true); return true; })()`);
      const ready = (word, digit) => `파일을 읽거나 고치지 말고 도구도 쓰지 말고, 영어 대문자 ${word}와 OK 사이에 숫자 ${digit}을 넣어 하이픈으로 이은 한 단어만 답하세요.`;
      const source = await open('claude', '실확인 협업 원래', ready('SRC', 1)); opened.push(source);
      const target = await open('codex', '실확인 협업 받는 쪽', ready('DST', 2)); opened.push(target);
      const bothReady = await waitFor(async () => (await screen(source, 200)).includes('SRC-1-OK') && (await screen(target, 200)).includes('DST-2-OK'), 240000, 1000);
      // 메시지 → 답장
      const message = bothReady ? await evaluate(`window.hermitMessages.send(findTaskById(${JSON.stringify(source)}), findTaskById(${JSON.stringify(target)}), ${JSON.stringify(ready('MSG', 7))}, { expectReply: true }).then(m => m && { id: m.id, deliveryId: m.deliveryId })`) : null;
      await sleep(3000);
      const notSentYet = message ? await delivery(message.deliveryId) : null;
      if (message) await enter(target);
      const accepted = message ? await waitFor(async () => ['accepted', 'done'].includes(await delivery(message.deliveryId)), 60000, 500) : null;
      const done = message ? await waitFor(async () => (await delivery(message.deliveryId)) === 'done', 240000, 1000) : null;
      const answered = done ? (await screen(target, 200)).includes('MSG-7-OK') : false;
      await sleep(2000);
      const replied = done ? await evaluate(`window.hermitMessages.reply(findTaskById(${JSON.stringify(target)}))`) : false;
      const pastedBack = replied ? await waitFor(async () => { const text = await screen(source, 200); return text.includes('Hermit 답장') || text.includes('Pasted'); }, 15000, 500) : null;
      note('협업: 메시지 붙여 넣기 → 사용자 Enter → 확인됨·실행됨 → 답장을 원래 작업에 붙여 넣음', !!bothReady && notSentYet === 'sent' && !!accepted && !!done && answered && replied === true && !!pastedBack,
        { bothReady: !!bothReady, notSentYet, accepted: !!accepted, done: !!done, answered, replied, pastedBack: !!pastedBack, ...(done ? {} : { screen: await tail(target) }) });
      // 붙여 넣은 답장은 보내지 않고 지운다(Claude 입력 칸).
      await evaluate(`(() => { const p = ${paneOf(source)}; if (p) api.input(p.id, '\\u001b\\u001b'); return true; })()`);
      // 위임 → 결과 반환
      if (bothReady) {
        await sleep(2000);
        const created = await evaluate(`window.hermitDelegate.start(findTaskById(${JSON.stringify(source)}), 'codex', { goal: ${JSON.stringify(ready('DEL', 3) + ' 인계 형식 칸은 아주 짧게 채우세요.')} }).then(r => r?.task?.id ?? null)`);
        if (created) opened.push(created);
        const deliveryId = created ? await evaluate(`window.hermitDeliveries.list().find(d => d.kind === 'delegate' && d.toTaskId === ${JSON.stringify(created)})?.id ?? null`) : null;
        const pasted = created ? await waitFor(async () => { const text = await screen(created, 200); return text.includes('위임받은 작업') || text.includes('Pasted'); }, 120000, 1000) : null;
        const submitMode = await evaluate('window.hermitInitialPrompt?.get() ?? null');
        if (pasted && submitMode !== 'submit') { await sleep(2000); await enter(created); }
        const delegated = deliveryId ? await waitFor(async () => (await delivery(deliveryId)) === 'done', 300000, 1000) : null;
        const answeredDel = delegated ? (await screen(created, 300)).includes('DEL-3-OK') : false;
        await sleep(2000);
        const returned = delegated ? await evaluate(`window.hermitDelegate.returnResult(findTaskById(${JSON.stringify(created)}))`) : false;
        const back = returned ? await waitFor(async () => { const text = await screen(source, 200); return text.includes('위임 결과') || text.includes('Pasted'); }, 15000, 500) : null;
        note('협업: Codex에 위임 → 실행됨 → 결과를 원래 작업에 반환', !!created && !!pasted && !!delegated && answeredDel && returned === true && !!back,
          { created: !!created, pasted: !!pasted, submitMode, delegated: !!delegated, answeredDel, returned, back: !!back, ...(delegated ? {} : { screen: created ? await tail(created) : '' }) });
        await evaluate(`(() => { const p = ${paneOf(source)}; if (p) api.input(p.id, '\\u001b\\u001b'); return true; })()`);
      }
      for (const id of [source, target]) { await closeTask(id); await acceptConfirms(1500); }
    }

    // 4) 파이프라인: 실제 Claude 단계 → 검증 단계, 검증 근거와 시도 기록.
    const run = rid => `hermitOrchestrator.getRuns().find(r => r.id === ${JSON.stringify(rid)})`;
    if (scenes.has('pipeline')) {
      const rid = await evaluate(`hermitOrchestrator.startRun({ goal: "실제 확인: 파일을 고치거나 도구를 쓰지 말고 '구현 단계 확인'이라고만 답하세요.", cwd: ${JSON.stringify(repo)}, autoAdvance: true,
        steps: [{ kind: "agent", title: "구현", provider: "claude" }, { kind: "verify", title: "검증", command: "exit 0", profileName: "통과" }] }).then(r => r?.id ?? null)`);
      const done = await waitFor(() => evaluate(`["completed","failed","interrupted","awaiting_gate"].includes(${run(rid)}?.status) ? ${run(rid)}.status : null`), 300000, 1000);
      let status = done;
      if (status === 'awaiting_gate') { await evaluate(`hermitOrchestrator.approve(${JSON.stringify(rid)}); 0`).catch(() => {}); status = await waitFor(() => evaluate(`["completed","failed"].includes(${run(rid)}?.status) ? ${run(rid)}.status : null`), 120000, 1000); }
      const info = await evaluate(`(() => { const r = ${run(rid)}; return r && { status: r.status, steps: r.steps.map(s => ({ title: s.title, status: s.status, provider: s.provider, attempts: s.attempts, history: s.history, summary: String(s.summary).slice(0, 300), evidence: s.evidence })) }; })()`);
      const verify = info?.steps?.[1];
      note('파이프라인: 실제 Claude 단계 → 검증, 검증 근거·시도 기록', status === 'completed' && /HEAD [0-9a-f]{7} · 작업 트리 [0-9a-f]{7}/.test(verify?.summary ?? '') && (info.steps[0].history?.length ?? 0) >= 1, { info });
      const tid = await evaluate(`${run(rid)}?.steps?.[0]?.taskId ?? null`);
      if (tid) opened.push(tid);
    }

    // 5) 이 단계 중단: 실제 Claude가 도는 중에 단계만 멈춘다(실행은 '끊김', 터미널은 그대로).
    if (scenes.has('stop')) {
      const rid = await evaluate(`hermitOrchestrator.startRun({ goal: "실제 확인(중단): 파일을 고치거나 도구를 쓰지 말고 1부터 400까지 숫자를 한 줄에 하나씩 천천히 적으세요.", cwd: ${JSON.stringify(repo)},
        steps: [{ kind: "agent", title: "구현", provider: "claude" }] }).then(r => r?.id ?? null)`);
      const working = await waitFor(() => evaluate(`(() => { const s = ${run(rid)}?.steps?.[0]; return !!(s?.taskId && window.taskSessionInfo(s.taskId)?.busy); })()`), 180000, 1000);
      const stopped = await evaluate(`hermitOrchestrator.stopStep(${JSON.stringify(rid)})`);
      await sleep(1500);
      const after = await evaluate(`(() => { const r = ${run(rid)}; const s = r.steps[0]; const i = window.taskSessionInfo(s.taskId); return { status: r.status, error: s.error, terminalOpen: !!i?.open, alive: !!i?.alive }; })()`);
      // 늦게 끝난 턴이 상태를 바꾸지 않는지 본다.
      const tid = await evaluate(`${run(rid)}.steps[0].taskId`); opened.push(tid);
      await evaluate(`(() => { const p = ${paneOf(tid)}; if (p) api.input(p.id, '\\u001b'); return true; })()`);
      await sleep(20000);
      const later = await evaluate(`${run(rid)}.status`);
      note('이 단계 중단: 실제 Claude 실행 중 단계만 멈춤, 늦은 턴 결과는 무시', !!working && stopped === true && after.status === 'interrupted' && /중단했습니다/.test(after.error) && later === 'interrupted', { working: !!working, stopped, after, later });
      // 전체 중단은 확인을 거친다.
      const asked = await evaluate(`(() => { hermitOrchestrator.confirmAbort(${JSON.stringify(rid)}); return true; })()`).catch(e => String(e));
      const dialog = await waitFor(() => evaluate('byId("confirm-dialog").open && byId("confirm-dialog").textContent.includes("전체 중단")'), 5000, 200);
      if (dialog) await evaluate('byId("confirm-accept").click(); 0');
      const aborted = await waitFor(() => evaluate(`["aborted","cancelled","canceled"].includes(${run(rid)}?.status) ? ${run(rid)}.status : null`), 10000, 300);
      note('전체 중단: 확인 창을 거쳐 실행 종료', !!dialog && !!aborted, { asked, dialog: !!dialog, aborted, status: await evaluate(`${run(rid)}?.status ?? null`) });
    }

    // 6) 되돌리기 보호: 에이전트 터미널이 열린 폴더에서 미리보기에 그 터미널이 나오고, 미리 본 뒤 바뀌면 되돌리지 않는다.
    if (scenes.has('revert')) {
      const id = opened.find(Boolean) ?? await open('claude', '실확인 되돌리기', '파일을 고치거나 도구를 쓰지 말고 "준비"라고만 답하세요.');
      const task = `tasks.find(t => t.id === ${JSON.stringify(id)})`;
      const reopen = await evaluate(`(async () => { if (!window.taskSessionInfo(${JSON.stringify(id)})?.open) await openTaskSession(${task}, {}); return !!window.taskSessionInfo(${JSON.stringify(id)})?.open; })()`);
      const file = path.join(repo, 'live-check-revert.txt');
      const cp = await evaluate(`api.checkpointCreate(${JSON.stringify(repo)}, ${JSON.stringify(id)}, "실확인").then(r => r?.ref ?? null)`);
      fs.writeFileSync(file, 'agent wrote\n');
      await evaluate(`(() => { window.__revert = hermitAgentTurns.revertTurn(${task}, { label: "실확인 턴", ref: ${JSON.stringify(cp)} }); return true; })()`);
      const dlg = await waitFor(() => evaluate('byId("confirm-dialog").open ? byId("confirm-details").textContent : null'), 15000, 200);
      fs.writeFileSync(file, 'agent still writing\n');
      if (dlg) await evaluate('byId("confirm-accept").click(); 0');
      const result1 = await waitFor(async () => { const v = await evaluate('window.__revert'); return v === undefined ? null : { v }; }, 15000, 200);
      const kept = fs.readFileSync(file, 'utf8') === 'agent still writing\n';
      await evaluate(`(() => { window.__revert = hermitAgentTurns.revertTurn(${task}, { label: "실확인 턴", ref: ${JSON.stringify(cp)} }); return true; })()`);
      const dlg2 = await waitFor(() => evaluate('byId("confirm-dialog").open ? byId("confirm-details").textContent : null'), 15000, 200);
      if (dlg2) await evaluate('byId("confirm-accept").click(); 0');
      const result2 = await waitFor(async () => { const v = await evaluate('window.__revert'); return v === undefined ? null : { v }; }, 15000, 200);
      const removed = !fs.existsSync(file);
      note('되돌리기: 미리보기에 지울 파일·이 폴더 에이전트 터미널, 바뀌면 멈춤, 그대로면 복원', reopen && !!cp && /live-check-revert\.txt/.test(dlg ?? '') && /터미널/.test(dlg ?? '') && result1?.v === false && kept && result2?.v === true && removed,
        { reopen, cp: !!cp, preview: (dlg ?? '').slice(0, 400), first: result1?.v, kept, second: result2?.v, removed });
      fs.rmSync(file, { force: true });
      await evaluate(`api.checkpointClear(${JSON.stringify(repo)}, ${JSON.stringify(id)}).then(() => true, () => true)`);
    }
  } finally {
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    await sleep(1500);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    fs.writeFileSync(path.join(output, 'live-results.json'), JSON.stringify(results, null, 1));
    console.log('결과: ' + results.filter(r => r.ok).length + '/' + results.length + ' 통과 · ' + path.join(output, 'live-results.json'));
    process.exitCode = results.every(r => r.ok) ? 0 : 1;
  }
}
main().catch(error => { console.error(error); process.exit(1); });
