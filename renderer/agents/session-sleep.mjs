// 쉬는 세션 재우기(기본 꺼짐). 켰을 때만 1분에 한 번 본다. 화면 기록을 저장한 것을 확인한 뒤 프로세스를 끝내고,
// 같은 자리에 자리 표시를 둔다. 탭을 열면 같은 대화로 이어 연다(앱을 다시 켰을 때와 같은 길).
import { sleepBlock, sleepDue, SLEEP_IDLE_MS } from '../core/session-sleep.mjs';

const TICK_MS = 60 * 1000;
const hidden = new WeakMap();
const working = new WeakSet();
let timer = 0;
const isVisible = pane => pane.tab.workArea ? pane.tab.workArea.current === pane.tab : true;

// 이어 열 수 있다고 확인한 대화: 대화 기록에서 읽었거나, 훅이 알려 준 번호로 턴을 한 번 이상 끝낸 것.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function conversationOf(pane) {
  const run = pane.runId ? liveRuns.get(pane.runId) : null;
  return window.verifiedSessionId(pane) || (run?.agent === pane.launcher && run.turns?.length && uuid.test(run.session ?? '') ? run.session : null);
}

export function factsOf(pane) {
  const item = window.paneItem(pane), task = pane.tab?.task ?? null;
  if (!item) return null;
  return {
    item, launched: window.hermitAgents.isAgent(pane.launcher) && item.agent === pane.launcher && Boolean(pane.tab.workArea),
    canResume: window.hermitAgents.canResume(pane.launcher), conversationId: conversationOf(pane),
    visible: isVisible(pane), state: item.state, unseen: Boolean(item.unseen), draft: Boolean(window.hermitModelSwitch?.isInputDirty(pane.id)),
    openTool: Boolean(item.openTool || item.screenBusy), checking: Boolean(item.checking), background: item.backgroundTasks ?? 0,
    queued: task ? window.hermitAgentTurns?.getQueue(task.id)?.length ?? 0 : 0, managed: Boolean(item.step || task?.pendingDelivery || pane.cancelInitialPrompt),
    lastActivityAt: Math.max(item.lastActivityAt ?? 0, item.outputAt ?? 0)
  };
}

/** 지금 재운다. 되면 null, 안 되면 까닭. */
async function sleep(pane) {
  if (working.has(pane)) return '이미 재우는 중입니다';
  const before = factsOf(pane), block = before ? sleepBlock(before) : '터미널이 없습니다';
  if (block) return block;
  working.add(pane);
  try {
    // 저장이 이미 돌고 있었으면 그 저장에는 이 터미널이 없을 수 있어 한 번 더 저장한다.
    for (let round = 0; round < 2 && (pane.historyDirty || !pane.historySavedMeta); round++) await window.saveScrollback();
    if (pane.historyDirty || !pane.historySavedMeta) return '화면 기록을 저장하지 못했습니다';
    const again = panes.has(pane.id) ? factsOf(pane) : null, late = again ? sleepBlock(again) : '터미널이 없습니다';
    if (late) return late;
    return await window.putToSleep(pane, again.conversationId) ? null : '터미널을 닫지 못했습니다';
  } finally { working.delete(pane); }
}

async function tick({ idleMs = SLEEP_IDLE_MS, now = Date.now() } = {}) {
  const slept = [];
  for (const pane of [...panes.values()]) {
    if (!pane.tab || pane.exited) continue;
    if (isVisible(pane)) { hidden.delete(pane); continue; }
    if (!hidden.has(pane)) hidden.set(pane, now);
    const facts = factsOf(pane);
    if (!facts || sleepBlock(facts) || !sleepDue({ lastActivityAt: facts.lastActivityAt, hiddenSince: hidden.get(pane) }, now, idleMs)) continue;
    if (await sleep(pane) === null) slept.push(facts.item.name);
  }
  if (slept.length) toast(`쉬던 세션 ${slept.length}개를 재웠습니다. 탭을 열면 같은 대화로 이어 갑니다.`, { kind: 'info', timeout: 5000, eventKey: 'session-sleep' });
  return slept.length;
}

function sync() {
  const on = window.hermitFeatures?.isOn('sleep') === true;
  if (on && !timer) timer = setInterval(() => tick().catch(window.report), TICK_MS);
  else if (!on && timer) { clearInterval(timer); timer = 0; }
}
// 화면 규칙을 보는 시험은 창 없이 이 파일을 읽는다.
if (typeof document !== 'undefined') {
  document.addEventListener('hermit-features-change', sync);
  sync();

  window.hermitSessionSleep = {
    tick, sleep, isRunning: () => Boolean(timer),
    /** 줄 메뉴 항목. 꺼져 있거나 앱이 띄운 에이전트가 아니면 없다. */
    menu(item) {
      if (!timer || !item.pane) return undefined;
      const facts = factsOf(item.pane);
      if (!facts?.launched) return undefined;
      const block = sleepBlock(facts);
      return ['지금 재우기', () => sleep(item.pane).then(why => why && toast('재우지 않았습니다: ' + why, { kind: 'info', timeout: 4000 })), { disabled: Boolean(block), hint: block ?? '' }];
    }
  };
}
