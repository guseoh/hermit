// 한도 회복 알림(기본 꺼짐). 한도에 걸린 터미널과 채팅을 기억했다가 풀리면 그 자리에 배너를 띄워 묻는다. 타이머는 기다리는 것이 있을 때 하나뿐이다.
// 앱을 껐다 켜도 남게 작업·탭·채팅의 번호로 저장한다. 답할 때까지(ready) 지우지 않는다.
import { limitDecision, limitWaitsKey, readLimitWaits, recoveryAt } from '../core/limit-resume.mjs';
import { providerRemainingPercent } from './quota-watch.mjs';

const TEXT = '이어서 진행해 주세요';
const waits = new Map(readLimitWaits(localStorage.getItem(limitWaitsKey)).map(entry => [entry.key, entry])); // 번호 → { key, provider, hitAt, at, next, ready }
const banners = new Map(); // 번호 → 배너
let timer = 0, restored = false;
const on = () => window.hermitFeatures?.isOn('limitResume') === true;
const usageOf = provider => window.hermitAgentUsage?.state?.data?.[provider] ?? null;
const keyOf = pane => pane.tab.task ? 'task:' + pane.tab.task.id : 'tab:' + historyIdFor(pane.tab);
const pending = () => [...waits.values()].filter(entry => !entry.ready);

function save() {
  if (waits.size) localStorage.setItem(limitWaitsKey, JSON.stringify([...waits.values()]));
  else localStorage.removeItem(limitWaitsKey);
}
function schedule() {
  clearTimeout(timer);
  timer = 0;
  const list = pending();
  if (!restored || !list.length) return; // 탭이 다 돌아오기 전에는 닫힌 탭과 가릴 수 없다
  timer = setTimeout(() => check().catch(window.report), Math.min(2 ** 31 - 1, Math.max(1000, Math.min(...list.map(entry => entry.next)) - Date.now())));
}
function hideBanner(key) {
  const banner = banners.get(key);
  if (!banner) return;
  banners.delete(key);
  banner.remove();
  window.scheduleFit?.();
}
function forget(key) {
  hideBanner(key);
  if (waits.delete(key)) { save(); schedule(); }
}

/** 기다리는 자리. 닫힌 탭이면 null, 아직 켜지 않은 탭이면 pane이 없다. */
function placeOf(key) {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  if (kind === 'chat') {
    const chat = window.hermitAgentChat?.activeChats?.get(id);
    return chat?.tab.workArea ? { chat, target: { chatId: id } } : null;
  }
  const tab = kind === 'task' ? sessionTabs.get(id) : workAreaTabList().find(item => !item.task && item.historyId === id);
  if (!tab?.workArea) return null;
  const pane = tab.panes ? tab.activePane : null;
  if (tab.panes && (!pane || pane.exited)) return null;
  return { tab, pane, target: kind === 'task' ? { taskId: id } : pane ? { paneId: pane.id } : null };
}

function hit(key, { provider, resetText }) {
  if (!on()) return;
  const now = Date.now(), at = recoveryAt(usageOf(provider), resetText, now);
  const entry = { key, provider, hitAt: now, at, next: 0, ready: '' };
  // 시각이 지나도 공급자가 바로 풀지 않을 수 있어 1분을 더 둔다.
  entry.next = (limitDecision({ ...entry, remaining: null }, now).next ?? now) + 60000;
  hideBanner(key);
  waits.set(key, entry);
  save();
  schedule();
}

async function check({ now = Date.now(), refresh = true } = {}) {
  timer = 0;
  const due = pending().filter(entry => { if (placeOf(entry.key)) return entry.next <= now; waits.delete(entry.key); return false; });
  if (due.length && refresh) await window.hermitAgentUsage?.refresh?.({ providers: [...new Set(due.map(entry => entry.provider))] });
  for (const entry of due) {
    if (waits.get(entry.key) !== entry) continue;
    const usage = window.hermitAgentUsage?.state;
    const decision = limitDecision({ ...entry, remaining: providerRemainingPercent(entry.provider, usage?.data, usage?.agyExhausted), checkedAt: usageOf(entry.provider)?.updatedAt ?? 0 }, now);
    if (decision.state === 'wait') { entry.next = decision.next; continue; }
    entry.ready = decision.state;
    const place = placeOf(entry.key);
    if (!place) { waits.delete(entry.key); continue; }
    show(entry, place);
    toast(textOf(entry), { kind: 'info', eventKey: 'limit-back:' + entry.key, ...(place.target ? { target: place.target } : { action: { label: '이동', run: () => activateWorkAreaTab(place.tab) } }) });
  }
  save();
  schedule();
}

function textOf({ provider, ready }) {
  const name = window.hermitAgents.name(provider);
  return ready === 'recovered' ? `${name} 한도가 풀렸습니다. 이어서 진행할까요?` : `${name} 한도가 풀릴 시각이 지났습니다. 남은 사용량은 확인하지 못했습니다.`;
}

/** 배너를 그 자리에 띄운다. 아직 켜지 않은 탭은 켜질 때(attach) 띄운다. */
function show(entry, { chat, pane }) {
  if (!chat && !pane) return;
  hideBanner(entry.key);
  const banner = document.createElement('div');
  banner.className = 'pane-quota-banner pane-limit-back';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', '한도 회복');
  const info = document.createElement('span');
  info.className = 'pane-quota-text';
  info.textContent = info.title = textOf(entry);
  const actions = document.createElement('div');
  actions.className = 'pane-quota-actions';
  const make = (label, cls, title, run) => { const node = document.createElement('button'); node.type = 'button'; node.className = cls; node.textContent = label; node.title = title; node.onclick = run; actions.append(node); };
  make('이어 갈 글 넣기', 'primary', `입력칸에 “${TEXT}”를 넣습니다. 보내기는 직접 누릅니다`, () => {
    if (pane && (!pane.running || pane.shellStartPending)) { toast('아직 켜지는 중입니다. 켜진 뒤에 다시 눌러 주세요.', { kind: 'info', target: { paneId: pane.id } }); return; }
    forget(entry.key);
    if (chat) chat.check.take(TEXT);
    else Promise.resolve(window.ptyBridge.pasteToActiveTerminal(TEXT, { pane, label: '이어 가기' })).catch(window.report);
  });
  make('닫기', 'ghost', '배너 닫기', () => forget(entry.key));
  banner.append(info, actions);
  if (chat) chat.tab.host.querySelector('.chat-composer').before(banner);
  else { window.hermitQuotaWatch.clear(pane); pane.host.before(banner); }
  banners.set(entry.key, banner);
  window.scheduleFit?.();
}

/** 새로 뜬 터미널이 답을 기다리던 자리면 배너를 띄운다(renderer.js가 부른다). */
function attach(pane) {
  if (!waits.size || !on()) return;
  const entry = waits.get(keyOf(pane));
  if (entry?.ready) show(entry, { pane });
}

function start() {
  restored = true;
  if (!on()) { if (waits.size) { waits.clear(); save(); } return; }
  for (const entry of [...waits.values()]) {
    const place = placeOf(entry.key);
    if (!place) waits.delete(entry.key);
    else if (entry.ready && !banners.has(entry.key)) show(entry, place);
  }
  save();
  schedule();
}

document.addEventListener('hermit-quota-hit', event => hit(event.detail.chatId ? 'chat:' + event.detail.chatId : keyOf(event.detail.pane), event.detail.hit));
// 사람이 먼저 이어서 시켰으면 기다릴 것이 없다. 채팅은 chat-tab-link.mjs가 forget을 부른다.
document.addEventListener('hermit-agent-hook', event => { const { pane, state } = event.detail ?? {}; if (pane?.tab && state === 'working') forget(keyOf(pane)); });
document.addEventListener('hermit-features-change', () => { if (!on()) for (const key of [...waits.keys()]) forget(key); });
if (window.hermitLayoutRestored) start();
else document.addEventListener('hermit-layout-restored', start, { once: true });

window.hermitLimitResume = { check, forget, attach, waiting: () => pending().map(entry => ({ ...entry })), isRunning: () => Boolean(timer) };
