// 후속 요청 대기열(turns-queue.mjs): 에이전트 턴이 끝났을 때 터미널이 닫혀 있으면 요청을 지우지 않고 남기고,
// 살아 있으면 붙여 넣은 뒤에만 대기열에서 뺀다. 예전에는 먼저 꺼낸 뒤 터미널을 확인해 보내지 못한 요청이 사라졌다.
module.exports = async ({ evaluate, waitFor, assert }) => {
  const taskId = 'smoke-queue-task';
  const fire = paneExpr => evaluate(`(() => {
    document.dispatchEvent(new CustomEvent('hermit-agent-hook', { detail: { pane: ${paneExpr}, state: 'done', task: { id: ${JSON.stringify(taskId)}, name: '대기열 시험' } } }));
    return true;
  })()`);
  const queue = () => evaluate(`hermitAgentTurns.getQueue(${JSON.stringify(taskId)})`);

  try {
    await evaluate(`(() => { hermitAgentTurns.enqueuePrompt(${JSON.stringify(taskId)}, '첫 후속 요청'); hermitAgentTurns.enqueuePrompt(${JSON.stringify(taskId)}, '둘째 요청'); return true; })()`);
    assert.deepEqual(await queue(), ['첫 후속 요청', '둘째 요청']);

    // 끝난 터미널: 보내지 않고 남긴다.
    await fire('{ id: "smoke-gone", running: false, exited: true }');
    await new Promise(resolve => setTimeout(resolve, 700));
    assert.deepEqual(await queue(), ['첫 후속 요청', '둘째 요청'], '닫힌 터미널이면 대기열을 지우지 않는다');

    // 살아 있는 터미널(실제 셸 터미널, 붙여넣기는 기록만 하고 PTY로 보내지 않는다): 맨 앞 하나를 보내고 그것만 뺀다.
    // pty-bridge는 열린 터미널 목록에 있는 그 객체에만 보내므로(F04) 가짜 객체가 아니라 실제 터미널을 쓴다.
    await evaluate(`(() => {
      window.__queuePasted = [];
      const pane = [...panes.values()].find(p => p.tab.workArea && !p.tab.task && !isAgentLauncher(p.launcher) && !p.exited && p.running);
      window.__queuePane = pane;
      window.__queuePaste = ptyBridge.pasteToActiveTerminal;
      ptyBridge.pasteToActiveTerminal = async (text, opts) => {
        if (opts.pane !== pane || !opts.submit || !opts.waitForSubmit || !opts.guard()) throw Error('invalid queue submit');
        window.__queuePasted.push(text);
        return new Promise(resolve=>window.__queueAck=resolve);
      };
      return true;
    })()`);
    await fire('window.__queuePane');
    await fire('window.__queuePane');   // 같은 완료 신호가 겹쳐도 한 번만 보낸다
    await waitFor(()=>evaluate('!!window.__queueAck'),'paste pending');
    assert.equal((await queue()).length,2,'제출 확인 전에는 큐를 유지한다');
    await evaluate('window.__queueAck(true);delete window.__queueAck;true');
    await waitFor(async () => (await queue()).length === 1, 'head sent and removed');
    assert.deepEqual(await evaluate('window.__queuePasted'), ['첫 후속 요청']);
    assert.deepEqual(await queue(), ['둘째 요청']);
    await fire('window.__queuePane');
    await waitFor(()=>evaluate('!!window.__queueAck'),'unconfirmed paste');
    await evaluate('window.__queueAck(false);delete window.__queueAck;true');
    await waitFor(()=>evaluate('hermitAgentTurns.isPaused("smoke-queue-task")'),'paused after uncertain paste');
    assert.deepEqual(await queue(), ['둘째 요청']);
  } finally {
    await evaluate(`(() => { hermitAgentTurns.clearQueue(${JSON.stringify(taskId)}); if (window.__queuePaste) ptyBridge.pasteToActiveTerminal = window.__queuePaste; delete window.__queueAck; delete window.__queuePane; delete window.__queuePaste; delete window.__queuePasted; return true; })()`);
  }
};
